import { EventEmitter } from "node:events";

import { JsonRpcClient } from "./jsonRpc.mjs";
import { normalizeCodexNotification } from "./codexEvents.mjs";
import { validateCodexModel } from "./codexConfig.mjs";
import { spawnCodexTransport } from "./spawnCodex.mjs";
import { recordCleanupFailure } from "../errors/errorCodes.mjs";

const RUNTIME_ENVIRONMENT_KEYS = Object.freeze([
  "PATH",
  "HOME",
  "LANG",
  "LC_ALL",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "CODEX_HOME",
  "SCHOLARAIO_CONFIG",
  "ZJUTVIS_API_KEY",
]);

export class ConversationProcessError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "ConversationProcessError";
    this.errorCode = errorCode;
  }
}

export function buildCodexEnvironment(sourceEnvironment, projectEnvironment) {
  const environment = {};
  for (const key of RUNTIME_ENVIRONMENT_KEYS) {
    if (sourceEnvironment[key]) {
      environment[key] = sourceEnvironment[key];
    }
  }
  for (const [key, value] of Object.entries(projectEnvironment)) {
    if (key === "SCHOLARAIO_WORKSPACE_DIR" || key === "SCHOLARAIO_CONFIG") {
      environment[key] = value;
    }
  }
  if (!environment.ZJUTVIS_API_KEY) {
    throw new ConversationProcessError("CODEX_PROVIDER_ENV_MISSING");
  }
  if (!environment.CODEX_HOME || !environment.SCHOLARAIO_CONFIG) {
    throw new ConversationProcessError("CODEX_RUNTIME_ENV_MISSING");
  }
  return Object.freeze(environment);
}

export class ConversationProcessManager extends EventEmitter {
  constructor({
    codexBin,
    codexVersion,
    sourceEnvironment = process.env,
    transportFactory = spawnCodexTransport,
    conversationStore = null,
    codexArguments = [],
    model,
  }) {
    super();
    this.codexBin = codexBin;
    this.codexVersion = codexVersion;
    this.sourceEnvironment = sourceEnvironment;
    this.transportFactory = transportFactory;
    this.conversationStore = conversationStore;
    this.codexArguments = Object.freeze([...codexArguments]);
    this.model = validateCodexModel(model);
    this.sessions = new Map();
  }

  async open({
    conversationId,
    project,
    projectEnvironment,
    threadId = null,
    persistThread = true,
  }) {
    const existing = this.sessions.get(conversationId);
    if (existing) {
      if (existing.project.path !== project.path) {
        throw new ConversationProcessError("CONVERSATION_PROJECT_MISMATCH");
      }
      return this.inspect(conversationId);
    }

    const environment = buildCodexEnvironment(
      this.sourceEnvironment,
      projectEnvironment,
    );
    const transport = this.transportFactory({
      codexBin: this.codexBin,
      cwd: project.path,
      environment,
      codexArguments: this.codexArguments,
    });
    const client = new JsonRpcClient(transport);
    const session = {
      conversationId,
      project,
      client,
      state: "starting",
      threadId,
      activeTurnId: null,
    };
    this.sessions.set(conversationId, session);
    client.on("notification", (notification) =>
      this.handleNotification(session, notification),
    );
    client.on("server_request", (request) => {
      client.respond(request.id, { decision: "decline" });
      this.emit("event", {
        conversationId,
        type: "approval_declined",
        method: request.method,
      });
    });
    client.on("protocol_error", (event) =>
      this.emit("event", { conversationId, ...event }),
    );
    client.on("exit", () => this.handleExit(session));

    try {
      await client.request("initialize", {
        clientInfo: { name: "agent-gateway", version: "0.1.0" },
      });
      client.notify("initialized", {});
      const threadResult = threadId
        ? await client.request("thread/resume", {
            threadId,
            cwd: project.path,
            approvalPolicy: "never",
            sandbox: "workspace-write",
            model: this.model,
          })
        : await client.request("thread/start", {
            cwd: project.path,
            approvalPolicy: "never",
            sandbox: "workspace-write",
            experimentalRawEvents: false,
            model: this.model,
          });
      session.threadId = threadResult?.thread?.id ?? threadId;
      if (!session.threadId) {
        throw new ConversationProcessError("CODEX_THREAD_ID_MISSING");
      }
      session.state = "running";
      if (persistThread) {
        await this.conversationStore?.markRunning(conversationId, {
          threadId: session.threadId,
          codexVersion: this.codexVersion,
        });
      }
      return this.inspect(conversationId);
    } catch (error) {
      this.sessions.delete(conversationId);
      await client
        .close()
        .catch((cleanupError) =>
          recordCleanupFailure("conversation.open.close_client", cleanupError),
        );
      await this.conversationStore
        ?.markFailed(conversationId)
        .catch((cleanupError) =>
          recordCleanupFailure("conversation.open.mark_failed", cleanupError),
        );
      throw error;
    }
  }

  async send(conversationId, prompt) {
    const session = this.requireSession(conversationId);
    if (typeof prompt !== "string" || !prompt.trim()) {
      throw new ConversationProcessError("CONVERSATION_PROMPT_INVALID");
    }
    if (session.activeTurnId) {
      throw new ConversationProcessError("CONVERSATION_TURN_ACTIVE");
    }
    const result = await session.client.request("turn/start", {
      threadId: session.threadId,
      cwd: session.project.path,
      input: [{ type: "text", text: prompt }],
      model: this.model,
    });
    session.activeTurnId = result?.turn?.id ?? null;
    if (!session.activeTurnId) {
      throw new ConversationProcessError("CODEX_TURN_ID_MISSING");
    }
    return Object.freeze({
      conversationId,
      threadId: session.threadId,
      turnId: session.activeTurnId,
    });
  }

  async cancel(conversationId) {
    const session = this.requireSession(conversationId);
    if (!session.activeTurnId) {
      return false;
    }
    await session.client.request("turn/interrupt", {
      threadId: session.threadId,
      turnId: session.activeTurnId,
    });
    return true;
  }

  async close(conversationId) {
    const session = this.sessions.get(conversationId);
    if (!session) {
      return false;
    }
    this.sessions.delete(conversationId);
    session.state = "stopping";
    await session.client.close();
    await this.conversationStore?.markStopped(conversationId);
    return true;
  }

  inspect(conversationId) {
    const session = this.requireSession(conversationId);
    return Object.freeze({
      conversationId,
      projectId: session.project.id,
      cwd: session.project.path,
      state: session.state,
      threadId: session.threadId,
      activeTurnId: session.activeTurnId,
      codexVersion: this.codexVersion,
    });
  }

  activeCount() {
    return this.sessions.size;
  }

  async closeAll() {
    for (const conversationId of [...this.sessions.keys()]) {
      await this.close(conversationId).catch((cleanupError) =>
        recordCleanupFailure("conversation.close_all", cleanupError),
      );
    }
  }

  requireSession(conversationId) {
    const session = this.sessions.get(conversationId);
    if (!session) {
      throw new ConversationProcessError("CONVERSATION_PROCESS_NOT_FOUND");
    }
    return session;
  }

  handleNotification(session, notification) {
    const event = normalizeCodexNotification(notification);
    if (event.type === "turn_started" && event.turnId) {
      session.activeTurnId = event.turnId;
    }
    if (event.type === "turn_completed") {
      session.activeTurnId = null;
    }
    this.emit("event", { conversationId: session.conversationId, ...event });
  }

  async handleExit(session) {
    if (!this.sessions.has(session.conversationId)) {
      return;
    }
    session.state = "failed";
    session.activeTurnId = null;
    await this.conversationStore
      ?.markFailed(session.conversationId)
      .catch((cleanupError) =>
        recordCleanupFailure(
          "conversation.process_exit.mark_failed",
          cleanupError,
        ),
      );
    this.emit("event", {
      conversationId: session.conversationId,
      type: "process_exited",
      errorCode: "CODEX_PROCESS_EXITED",
    });
  }
}
