export class DeliveryService {
  constructor({ outboxStore, sender, progressIntervalMs = 1000, retryDelaySeconds = 5 }) {
    this.outboxStore = outboxStore;
    this.sender = sender;
    this.progressIntervalMs = progressIntervalMs;
    this.retryDelaySeconds = retryDelaySeconds;
    this.progress = new Map();
    this.retryTimer = null;
  }

  attach(runManager) {
    runManager.on("progress", (event) => this.publishProgress(event));
    runManager.on("finished", (event) => {
      this.queueFinal({
        jobId: event.job.id,
        destinationHash: event.job.destinationHash,
        destinationRef: event.job.destinationRef,
        body: finalBody(event),
        idempotencyKey: `job:${event.job.id}:final`,
      }).catch(() => undefined);
    });
    runManager.on("accepted", (event) => {
      if (event.type === "command_result") {
        this.queueFinal({
          destinationHash: event.destinationHash,
          destinationRef: event.destinationRef,
          body: event.body,
          idempotencyKey: `event:${event.inboundEventId}:command-result`,
        }).catch(() => undefined);
        return;
      }
      if (event.type !== "conversation_created") return;
      this.queueFinal({
        destinationHash: event.destinationHash,
        destinationRef: event.destinationRef,
        body: `已创建项目 ${event.project.id} 和会话 ${event.conversation.id}`,
        idempotencyKey: `event:${event.inboundEventId}:conversation-created`,
      }).catch(() => undefined);
    });
  }

  publishProgress(event) {
    if (!event.destinationRef) return;
    const existing = this.progress.get(event.jobId);
    if (existing) {
      existing.text = event.text;
      return;
    }
    const entry = { ...event, timer: null };
    entry.timer = setTimeout(() => {
      this.progress.delete(event.jobId);
      this.sender
        .updateProgress?.({
          destinationRef: entry.destinationRef,
          body: entry.text,
          idempotencyKey: `job:${entry.jobId}:progress`,
        })
        .catch(() => undefined);
    }, this.progressIntervalMs);
    entry.timer.unref?.();
    this.progress.set(event.jobId, entry);
  }

  async queueFinal(message) {
    if (!message.destinationRef) {
      return null;
    }
    if (message.jobId) {
      this.clearProgress(message.jobId);
    }
    const outbox = await this.outboxStore.enqueue(message);
    await this.flush();
    return outbox;
  }

  async flush() {
    while (true) {
      const message = await this.outboxStore.claimNext();
      if (!message) return;
      try {
        await this.sender.send({
          destinationRef: message.destinationRef,
          body: message.body,
          idempotencyKey: message.idempotencyKey,
        });
        await this.outboxStore.markSent(message.id);
      } catch (error) {
        await this.outboxStore.markFailed(
          message.id,
          error?.errorCode ?? "DELIVERY_SEND_FAILED",
          this.retryDelaySeconds,
        );
        this.scheduleRetry();
        return;
      }
    }
  }

  async recover() {
    await this.outboxStore.recoverInterrupted?.();
    await this.flush();
  }

  clearProgress(jobId) {
    const entry = this.progress.get(jobId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.progress.delete(jobId);
  }

  scheduleRetry() {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.flush().catch(() => this.scheduleRetry());
    }, this.retryDelaySeconds * 1000);
    this.retryTimer.unref?.();
  }
}

function finalBody(event) {
  if (event.status === "completed") {
    return event.result?.trim() || "任务已完成。";
  }
  if (event.status === "canceled") {
    return "任务已取消。";
  }
  if (event.status === "uncertain") {
    return "任务因服务中断而处于不确定状态。任务可能已经修改项目文件，请检查项目后使用 /retry。";
  }
  if (event.errorCode === "JOB_TIMEOUT") {
    return "任务超时失败。请检查项目状态后决定是否使用 /retry。";
  }
  return "任务执行失败。请使用 /status 查看状态，并在检查项目文件后决定是否使用 /retry。";
}
