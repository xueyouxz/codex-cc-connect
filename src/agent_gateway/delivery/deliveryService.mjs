import { errorCodeOf, recordCleanupFailure } from "../errors/errorCodes.mjs";

export class DeliveryService {
  constructor({
    outboxStore,
    sender,
    progressIntervalMs = 1000,
    retryDelaySeconds = 5,
  }) {
    this.outboxStore = outboxStore;
    this.sender = sender;
    this.progressIntervalMs = progressIntervalMs;
    this.retryDelaySeconds = retryDelaySeconds;
    this.progress = new Map();
    this.retryTimer = null;
  }

  attach(runManager) {
    runManager.on("progress", (event) => this.publishProgress(event));
    runManager.on("outbox_ready", (event) => {
      if (event.jobId) {
        this.clearProgress(event.jobId);
      }
      this.flush().catch(() => this.scheduleRetry());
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
        .catch((error) =>
          recordCleanupFailure("delivery.progress_update", error),
        );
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
          errorCodeOf(error, "DELIVERY_SEND_FAILED"),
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
