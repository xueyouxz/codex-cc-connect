import { EventEmitter } from "node:events";

import { commandUsage, parseCommand } from "../commands/commandRouter.mjs";
import { formatJobResult } from "../delivery/resultFormatter.mjs";
import {
  classifyError,
  errorCodeOf,
  recordCleanupFailure,
  safeUserMessage,
} from "../errors/errorCodes.mjs";

export class RunManagerError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "RunManagerError";
    this.errorCode = errorCode;
  }
}

function codexFailureCode(event) {
  const codes = {
    httpConnectionFailed: "CODEX_HTTP_CONNECTION_FAILED",
    responseStreamConnectionFailed: "CODEX_RESPONSE_STREAM_CONNECTION_FAILED",
    responseStreamDisconnected: "CODEX_RESPONSE_STREAM_DISCONNECTED",
    responseTooManyFailedAttempts: "CODEX_RESPONSE_TOO_MANY_FAILED_ATTEMPTS",
    activeTurnNotSteerable: "CODEX_ACTIVE_TURN_NOT_STEERABLE",
  };
  return codes[event.errorCategory] ?? "CODEX_TURN_FAILED";
}

export class RunManager extends EventEmitter {
  constructor({
    provisioner,
    conversationStore,
    projectResolver,
    jobStore,
    processManager,
    maxConcurrentProcesses,
    maxQueuedJobs,
    outboxStore = null,
    timeoutSeconds = 300,
    maxMessageCharacters = 4000,
  }) {
    super();
    this.provisioner = provisioner;
    this.conversationStore = conversationStore;
    this.projectResolver = projectResolver;
    this.jobStore = jobStore;
    this.processManager = processManager;
    this.maxConcurrentProcesses = maxConcurrentProcesses;
    this.maxQueuedJobs = maxQueuedJobs;
    this.outboxStore = outboxStore;
    this.timeoutSeconds = timeoutSeconds;
    this.maxMessageCharacters = maxMessageCharacters;
    this.activeJobs = new Map();
    this.timers = new Map();
    this.dispatchTail = Promise.resolve();
    this.processManager.on("event", (event) => {
      this.handleProcessEvent(event).catch((error) =>
        this.emit("manager_error", {
          ...classifyError(error, "RUN_MANAGER_EVENT_FAILED"),
        }),
      );
    });
  }

  async submit(event) {
    const command = parseCommand(event.text);
    if (command) {
      return this.handleCommand(event, command);
    }
    const binding = await this.provisioner.ensure(event, {
      openProcess: false,
    });
    return this.queueJob(event, binding);
  }

  async queueJob(
    event,
    binding,
    { parentJobId = null, prompt = event.text } = {},
  ) {
    const created = await this.jobStore.create({
      inboundEventId: event.inboundEventId,
      conversationId: binding.conversation.id,
      projectId: binding.project.id,
      parentJobId,
      prompt,
      destinationHash: event.destinationHash,
      destinationRef: event.destinationRef,
      timeoutSeconds: this.timeoutSeconds,
      maxQueuedJobs: this.maxQueuedJobs,
    });
    await this.dispatch();
    return Object.freeze({
      status: created.created ? "queued" : "duplicate",
      job: created.job,
    });
  }

  async handleCommand(event, command) {
    if (command.name === "unknown") {
      return this.commandResult(
        event,
        "未知命令。可用命令：/new、/projects、/status、/cancel、/retry。",
        "command_rejected",
      );
    }
    const maximumArguments = command.name === "new" ? 1 : 0;
    if (command.arguments.length > maximumArguments) {
      return this.commandResult(
        event,
        `命令格式错误。用法：${commandUsage(command.name)}`,
        "command_rejected",
      );
    }

    const user = await this.provisioner.findOrCreateUser(event);
    if (command.name === "new") {
      return this.createConversation(event, user, command.arguments[0] ?? null);
    }
    if (command.name === "projects") {
      const projects = await this.projectResolver.list(user.id);
      const availableProjects = [];
      for (const project of projects) {
        try {
          availableProjects.push(
            await this.projectResolver.resolve(user.id, project.id),
          );
        } catch {
          continue;
        }
      }
      const body =
        availableProjects.length === 0
          ? "当前没有项目。使用 /new 创建项目。"
          : `可用项目：\n${availableProjects.map((project) => `- ${project.id}`).join("\n")}`;
      return this.commandResult(event, body);
    }
    if (command.name === "status") {
      const conversation = await this.conversationStore.findLatestForUser(
        user.id,
      );
      const job = await this.jobStore.findLatestForUser(user.id);
      const body = conversation
        ? [
            `当前会话：${conversation.id}`,
            `当前项目：${conversation.projectId}`,
            job ? `最近任务：${job.id}（${job.status}）` : "最近任务：无",
          ].join("\n")
        : "当前没有会话。使用 /new 创建项目和会话。";
      return this.commandResult(event, body);
    }
    if (command.name === "cancel") {
      return this.cancelLatest(event, user.id);
    }
    return this.retryLatest(event, user.id);
  }

  async createConversation(event, user, projectId) {
    try {
      const binding = await this.provisioner.start(event, { projectId });
      const body = projectId
        ? `已在项目 ${binding.project.id} 创建会话 ${binding.conversation.id}。`
        : `已创建项目 ${binding.project.id} 和会话 ${binding.conversation.id}。`;
      return this.commandResult(event, body, "conversation_created", binding);
    } catch (error) {
      const classification = classifyError(error, "PROJECT_UNAVAILABLE");
      this.emit("manager_error", classification);
      return this.commandResult(
        event,
        safeUserMessage(error, "项目不可用。请使用 /projects 查看可用项目。"),
        "command_rejected",
      );
    }
  }

  async cancelLatest(event, userId) {
    const job = await this.jobStore.findLatestForUser(userId);
    if (!job || !["queued", "starting", "running"].includes(job.status)) {
      return this.commandResult(
        event,
        "当前没有可取消的任务。",
        "command_rejected",
      );
    }
    let canceled = false;
    if (job.status === "queued") {
      canceled = await this.jobStore.cancelQueued(job.id, {
        outbox: finalOutbox(job, "canceled", { errorCode: "JOB_CANCELED" }),
      });
      if (canceled) {
        this.emit("outbox_ready", { jobId: job.id });
      }
      if (!canceled) {
        canceled = await this.cancel(job.conversationId);
      }
    } else {
      canceled = await this.cancel(job.conversationId);
    }
    return this.commandResult(
      event,
      canceled ? `已取消任务 ${job.id}。` : "当前没有可取消的任务。",
      canceled ? "command_completed" : "command_rejected",
    );
  }

  async retryLatest(event, userId) {
    const job = await this.jobStore.findLatestForUser(userId, {
      retryable: true,
    });
    if (!job) {
      return this.commandResult(
        event,
        "当前没有可重试的任务。",
        "command_rejected",
      );
    }
    const conversation = await this.conversationStore.findById(
      job.conversationId,
    );
    let project;
    try {
      project = await this.projectResolver.resolve(userId, job.projectId);
    } catch (error) {
      this.emit("manager_error", classifyError(error, "PROJECT_UNAVAILABLE"));
      return this.commandResult(
        event,
        safeUserMessage(
          error,
          "项目不可用，无法重试。请使用 /projects 查看可用项目。",
        ),
        "command_rejected",
      );
    }
    try {
      const result = await this.queueJob(
        event,
        { user: { id: userId }, conversation, project },
        { parentJobId: job.id, prompt: job.prompt },
      );
      return this.commandResult(
        event,
        `已创建重试任务 ${result.job.id}，关联原任务 ${job.id}。重试前请确认项目文件状态。`,
        "retry_queued",
        { job: result.job },
      );
    } catch (error) {
      this.emit("manager_error", classifyError(error, "JOB_RETRY_FAILED"));
      return this.commandResult(
        event,
        "暂时无法创建重试任务，请稍后再试。",
        "command_rejected",
      );
    }
  }

  async commandResult(event, body, status = "command_completed", details = {}) {
    if (event.destinationRef && this.outboxStore) {
      await this.outboxStore.enqueue({
        destinationHash: event.destinationHash,
        destinationRef: event.destinationRef,
        body,
        idempotencyKey: `event:${event.inboundEventId}:command-result`,
      });
      this.emit("outbox_ready", { inboundEventId: event.inboundEventId });
    }
    this.emit("accepted", {
      type: "command_result",
      inboundEventId: event.inboundEventId,
      destinationHash: event.destinationHash,
      destinationRef: event.destinationRef,
      body,
    });
    return Object.freeze({ status, body, ...details });
  }

  async dispatch() {
    const previous = this.dispatchTail;
    let release;
    this.dispatchTail = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await this.drainDispatch();
    } finally {
      release();
    }
  }

  async drainDispatch() {
    while (this.processManager.activeCount() < this.maxConcurrentProcesses) {
      const job = await this.jobStore.claimNext();
      if (!job) {
        return;
      }
      try {
        const conversation = await this.conversationStore.findById(
          job.conversationId,
        );
        const project = await this.projectResolver.resolve(
          conversation.userId,
          conversation.projectId,
        );
        await this.openConversation({ conversation, project });
        this.activeJobs.set(conversation.id, { job, project, output: "" });
        await this.jobStore.markRunning(job.id);
        await this.processManager.send(conversation.id, job.prompt);
        this.timers.set(
          job.id,
          setTimeout(() => this.timeout(job.id), job.timeoutSeconds * 1000),
        );
        this.timers.get(job.id).unref?.();
      } catch (error) {
        this.activeJobs.delete(job.conversationId);
        await this.processManager
          .close(job.conversationId)
          .catch((cleanupError) =>
            recordCleanupFailure(
              "run_manager.close_after_start_failure",
              cleanupError,
            ),
          );
        const errorCode = errorCodeOf(error, "JOB_START_FAILED");
        await this.jobStore.finish(job.id, "failed", {
          errorCode,
          outbox: finalOutbox(job, "failed", {
            errorCode,
          }),
        });
        this.emit("outbox_ready", { jobId: job.id });
        this.emit("finished", {
          job,
          status: "failed",
          errorCode,
        });
      }
    }
  }

  async openConversation(binding, { persistThread = true } = {}) {
    return this.processManager.open({
      conversationId: binding.conversation.id,
      project: binding.project,
      projectEnvironment: this.projectResolver.scholarAioEnvironment(
        binding.project,
      ),
      threadId: binding.conversation.threadId,
      persistThread,
    });
  }

  async cancel(conversationId) {
    const active = this.claimActive(conversationId);
    if (!active) {
      return false;
    }
    await this.processManager.cancel(conversationId).catch((error) => {
      recordCleanupFailure("run_manager.cancel", error);
      return false;
    });
    await this.finishClaimed(conversationId, active, "canceled", {
      errorCode: "JOB_CANCELED",
    });
    return true;
  }

  async timeout(jobId) {
    const activeEntry = [...this.activeJobs.entries()].find(
      ([, value]) => value.job.id === jobId,
    );
    if (!activeEntry) {
      return;
    }
    const [conversationId] = activeEntry;
    const active = this.claimActive(conversationId);
    if (!active) {
      return;
    }
    await this.processManager
      .cancel(conversationId)
      .catch((error) =>
        recordCleanupFailure("run_manager.timeout_cancel", error),
      );
    await this.finishClaimed(conversationId, active, "failed", {
      errorCode: "JOB_TIMEOUT",
    });
  }

  async handleProcessEvent(event) {
    const active = this.activeJobs.get(event.conversationId);
    if (!active) {
      return;
    }
    if (event.type === "agent_message_delta") {
      active.output += event.delta;
      this.emit("progress", {
        ...event,
        jobId: active.job.id,
        destinationHash: active.job.destinationHash,
        destinationRef: active.job.destinationRef,
        text: active.output,
      });
      return;
    }
    if (event.type === "error") {
      await this.finishActive(event.conversationId, "failed", {
        errorCode: codexFailureCode(event),
      });
      return;
    }
    if (event.type === "turn_completed") {
      const status = event.status === "completed" ? "completed" : "failed";
      const result =
        status === "completed"
          ? await formatJobResult({
              jobId: active.job.id,
              output: active.output,
              projectPath: active.project.path,
              maxMessageCharacters: this.maxMessageCharacters,
            })
          : null;
      await this.finishActive(event.conversationId, status, {
        result: result?.storedResult ?? null,
        deliveryResult: result?.deliveryResult ?? null,
        errorCode: status === "failed" ? codexFailureCode(event) : null,
      });
      return;
    }
    if (event.type === "process_exited") {
      await this.finishActive(event.conversationId, "failed", {
        errorCode: event.errorCode,
      });
    }
  }

  async recover() {
    const interrupted =
      (await this.jobStore.recoverInterrupted?.({
        outboxForJob: (job) =>
          finalOutbox(job, "uncertain", {
            errorCode: "JOB_INTERRUPTED",
          }),
      })) ?? [];
    for (const job of interrupted) {
      this.emit("finished", {
        job,
        status: "uncertain",
        errorCode: "JOB_INTERRUPTED",
      });
      this.emit("outbox_ready", { jobId: job.id });
    }
    return this.dispatch();
  }

  inspectState() {
    return Object.freeze({
      activeProcessCount: this.processManager.activeCount(),
      activeJobCount: this.activeJobs.size,
    });
  }

  async finishActive(conversationId, status, details = {}) {
    const active = this.claimActive(conversationId);
    if (!active) {
      return;
    }
    await this.finishClaimed(conversationId, active, status, details);
  }

  claimActive(conversationId) {
    const active = this.activeJobs.get(conversationId);
    if (!active) {
      return null;
    }
    this.activeJobs.delete(conversationId);
    const timer = this.timers.get(active.job.id);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(active.job.id);
    }
    return active;
  }

  async finishClaimed(conversationId, active, status, details = {}) {
    await this.jobStore.finish(active.job.id, status, {
      ...details,
      outbox: finalOutbox(active.job, status, details),
    });
    await this.processManager
      .close(conversationId)
      .catch((error) =>
        recordCleanupFailure("run_manager.close_after_terminal", error),
      );
    this.emit("outbox_ready", { jobId: active.job.id });
    this.emit("finished", {
      job: active.job,
      status,
      ...details,
      result: details.deliveryResult ?? details.result,
    });
    await this.dispatch();
  }
}

function finalOutbox(job, status, details = {}) {
  if (!job.destinationRef) {
    return null;
  }
  return Object.freeze({
    jobId: job.id,
    destinationHash: job.destinationHash,
    destinationRef: job.destinationRef,
    body: finalBody(status, details),
    idempotencyKey: `job:${job.id}:final`,
  });
}

function finalBody(status, details) {
  if (status === "completed") {
    return (
      details.deliveryResult?.trim() || details.result?.trim() || "任务已完成。"
    );
  }
  if (status === "canceled") {
    return "任务已取消。";
  }
  if (status === "uncertain") {
    return "任务因服务中断而处于不确定状态。任务可能已经修改项目文件，请检查项目后使用 /retry。";
  }
  if (details.errorCode === "JOB_TIMEOUT") {
    return "任务超时失败。请检查项目状态后决定是否使用 /retry。";
  }
  return "任务执行失败。请使用 /status 查看状态，并在检查项目文件后决定是否使用 /retry。";
}
