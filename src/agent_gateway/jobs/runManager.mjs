import { EventEmitter } from "node:events";

export class RunManagerError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "RunManagerError";
    this.errorCode = errorCode;
  }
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
    timeoutSeconds = 300,
  }) {
    super();
    this.provisioner = provisioner;
    this.conversationStore = conversationStore;
    this.projectResolver = projectResolver;
    this.jobStore = jobStore;
    this.processManager = processManager;
    this.maxConcurrentProcesses = maxConcurrentProcesses;
    this.maxQueuedJobs = maxQueuedJobs;
    this.timeoutSeconds = timeoutSeconds;
    this.activeJobs = new Map();
    this.timers = new Map();
    this.processManager.on("event", (event) => {
      this.handleProcessEvent(event).catch((error) =>
        this.emit("manager_error", {
          errorCode: error?.errorCode ?? "RUN_MANAGER_EVENT_FAILED",
        }),
      );
    });
  }

  async submit(event) {
    const command = event.text.trim();
    const forceNew = command === "/new" || command.startsWith("/new ");
    const binding = await this.provisioner.ensure(event, {
      forceNew,
      openProcess: false,
    });

    if (forceNew) {
      if (this.processManager.activeCount() < this.maxConcurrentProcesses) {
        await this.openConversation(binding);
        await this.processManager.close(binding.conversation.id);
      }
      this.emit("accepted", {
        type: "conversation_created",
        inboundEventId: event.inboundEventId,
        destinationHash: event.destinationHash,
        destinationRef: event.destinationRef,
        ...binding,
      });
      return Object.freeze({ status: "conversation_created", ...binding });
    }

    const created = await this.jobStore.create({
      inboundEventId: event.inboundEventId,
      conversationId: binding.conversation.id,
      projectId: binding.project.id,
      prompt: event.text,
      destinationHash: event.destinationHash,
      destinationRef: event.destinationRef,
      timeoutSeconds: this.timeoutSeconds,
      maxQueuedJobs: this.maxQueuedJobs,
    });
    await this.dispatch();
    return Object.freeze({ status: created.created ? "queued" : "duplicate", job: created.job });
  }

  async dispatch() {
    while (this.processManager.activeCount() < this.maxConcurrentProcesses) {
      const job = await this.jobStore.claimNext();
      if (!job) {
        return;
      }
      try {
        const conversation = await this.conversationStore.findById(job.conversationId);
        const project = await this.projectResolver.resolve(
          conversation.userId,
          conversation.projectId,
        );
        await this.openConversation({ conversation, project });
        this.activeJobs.set(conversation.id, { job, output: "" });
        await this.jobStore.markRunning(job.id);
        await this.processManager.send(conversation.id, job.prompt);
        this.timers.set(
          job.id,
          setTimeout(() => this.timeout(job.id), job.timeoutSeconds * 1000),
        );
        this.timers.get(job.id).unref?.();
      } catch (error) {
        this.activeJobs.delete(job.conversationId);
        await this.processManager.close(job.conversationId).catch(() => undefined);
        await this.jobStore.finish(job.id, "failed", {
          errorCode: error?.errorCode ?? "JOB_START_FAILED",
        });
        this.emit("finished", {
          job,
          status: "failed",
          errorCode: error?.errorCode ?? "JOB_START_FAILED",
        });
      }
    }
  }

  async openConversation(binding) {
    return this.processManager.open({
      conversationId: binding.conversation.id,
      project: binding.project,
      projectEnvironment: this.projectResolver.scholarAioEnvironment(binding.project),
      threadId: binding.conversation.threadId,
    });
  }

  async cancel(conversationId) {
    const active = this.activeJobs.get(conversationId);
    if (!active) {
      return false;
    }
    await this.processManager.cancel(conversationId);
    await this.finishActive(conversationId, "canceled", {
      errorCode: "JOB_CANCELED",
    });
    return true;
  }

  async timeout(jobId) {
    const activeEntry = [...this.activeJobs.entries()].find(([, value]) => value.job.id === jobId);
    if (!activeEntry) {
      return;
    }
    const [conversationId] = activeEntry;
    await this.processManager.cancel(conversationId).catch(() => undefined);
    await this.finishActive(conversationId, "failed", {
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
    if (event.type === "turn_completed") {
      const status = event.status === "completed" ? "completed" : "failed";
      await this.finishActive(event.conversationId, status, {
        result: active.output,
        errorCode: status === "failed" ? "CODEX_TURN_FAILED" : null,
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
    await this.jobStore.recoverInterrupted?.();
    return this.dispatch();
  }

  async finishActive(conversationId, status, details = {}) {
    const active = this.activeJobs.get(conversationId);
    if (!active) {
      return;
    }
    this.activeJobs.delete(conversationId);
    const timer = this.timers.get(active.job.id);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(active.job.id);
    }
    await this.jobStore.finish(active.job.id, status, details);
    await this.processManager.close(conversationId).catch(() => undefined);
    this.emit("finished", { job: active.job, status, ...details });
    await this.dispatch();
  }
}
