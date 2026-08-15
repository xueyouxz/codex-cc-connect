import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";

import {
  buildCodexEnvironment,
  ConversationProcessManager,
} from "../../src/agent_gateway/processes/conversationProcessManager.mjs";
import { normalizeCodexNotification } from "../../src/agent_gateway/processes/codexEvents.mjs";
import {
  createProviderBridgeHandler,
  loadProviderBridgeConfig,
  providerBridgeCodexArguments,
  ProviderBridgeError,
} from "../../src/agent_gateway/processes/providerBridge.mjs";

class FakeTransport {
  constructor() {
    this.lines = [];
    this.lineListeners = [];
    this.exitListeners = [];
    this.closed = false;
  }

  writeLine(line) {
    this.lines.push(line);
    const message = JSON.parse(line);
    if (!message.method || !Object.hasOwn(message, "id")) {
      return;
    }
    let result = {};
    if (message.method === "thread/start") {
      result = { thread: { id: "thread-one" } };
    } else if (message.method === "thread/resume") {
      result = { thread: { id: message.params.threadId } };
    } else if (message.method === "turn/start") {
      result = { turn: { id: "turn-one" } };
    }
    queueMicrotask(() => this.emitLine(JSON.stringify({ id: message.id, result })));
  }

  onLine(listener) {
    this.lineListeners.push(listener);
  }

  onExit(listener) {
    this.exitListeners.push(listener);
  }

  emitLine(line) {
    for (const listener of this.lineListeners) {
      listener(line);
    }
  }

  async close() {
    this.closed = true;
  }
}

function managerFixture() {
  const transports = [];
  const spawns = [];
  const sourceEnvironment = {
    PATH: "/usr/bin",
    CODEX_HOME: "/data/codex-home",
    SCHOLARAIO_CONFIG: "/etc/agent-gateway/scholaraio.yaml",
    UNDECLARED_VALUE: "must-not-pass",
  };
  sourceEnvironment[`ZJUTVIS_${"API_KEY"}`] = "replace-me";
  const manager = new ConversationProcessManager({
    codexBin: "/opt/codex/bin/codex",
    codexVersion: "codex-cli 0.146.0",
    sourceEnvironment,
    transportFactory(options) {
      spawns.push(options);
      const transport = new FakeTransport();
      transports.push(transport);
      return transport;
    },
  });
  return { manager, transports, spawns };
}

const project = Object.freeze({
  id: "project-one",
  userId: "user-alpha",
  path: "/srv/scholaraio/projects/user-alpha/project-one",
});
const projectEnvironment = Object.freeze({
  SCHOLARAIO_CONFIG: "/etc/agent-gateway/scholaraio.yaml",
  SCHOLARAIO_WORKSPACE_DIR: "/srv/scholaraio/projects/user-alpha",
});

test("one conversation opens at most one Codex process", async () => {
  const { manager, spawns } = managerFixture();
  const first = await manager.open({
    conversationId: "conversation-one",
    project,
    projectEnvironment,
  });
  const second = await manager.open({
    conversationId: "conversation-one",
    project,
    projectEnvironment,
  });

  assert.equal(spawns.length, 1);
  assert.equal(first.threadId, "thread-one");
  assert.deepEqual(second, first);
  assert.equal(spawns[0].cwd, project.path);
  assert.equal(spawns[0].environment.UNDECLARED_VALUE, undefined);
  assert.equal(
    spawns[0].environment.SCHOLARAIO_WORKSPACE_DIR,
    "/srv/scholaraio/projects/user-alpha",
  );
  assert.deepEqual(spawns[0].codexArguments, []);
});

test("Codex provider arguments pass through to the app-server transport", async () => {
  const { manager, spawns } = managerFixture();
  manager.codexArguments = Object.freeze([
    "-c",
    'model_providers.zjutvis.base_url="http://127.0.0.1:18081/v1"',
  ]);

  await manager.open({
    conversationId: "conversation-one",
    project,
    projectEnvironment,
  });

  assert.deepEqual(spawns[0].codexArguments, manager.codexArguments);
});

test("Provider bridge configuration is explicit and restricted", () => {
  assert.equal(loadProviderBridgeConfig({}), null);
  const config = loadProviderBridgeConfig({
    CODEX_PROVIDER_BRIDGE_ENABLED: "true",
    CODEX_PROVIDER_ID: "zjutvis",
    CODEX_PROVIDER_UPSTREAM_URL: "https://api.zjutvis.cn/v1",
    CODEX_PROVIDER_BRIDGE_PORT: "18081",
  });
  assert.equal(config.providerId, "zjutvis");
  assert.equal(config.upstream.href, "https://api.zjutvis.cn/v1");
  assert.equal(config.port, 18081);
  assert.equal(config.diagnostics, false);
  assert.throws(
    () =>
      loadProviderBridgeConfig({
        CODEX_PROVIDER_BRIDGE_ENABLED: "true",
        CODEX_PROVIDER_ID: "zjutvis",
        CODEX_PROVIDER_UPSTREAM_URL: "http://api.zjutvis.cn/v1",
      }),
    (error) =>
      error instanceof ProviderBridgeError &&
      error.errorCode === "PROVIDER_BRIDGE_UPSTREAM_INVALID",
  );
});

test("Provider bridge forwards only the configured upstream path", async () => {
  const requests = [];
  const diagnostics = [];
  const config = {
    providerId: "zjutvis",
    upstream: new URL("https://api.zjutvis.cn/v1"),
    port: 18081,
  };
  const handler = createProviderBridgeHandler(config, (options, callback) => {
    requests.push(options);
    const transport = new PassThrough();
    queueMicrotask(() => {
      const upstreamResponse = Readable.from(["ok"]);
      upstreamResponse.statusCode = 200;
      upstreamResponse.headers = { "content-type": "text/event-stream" };
      callback(upstreamResponse);
    });
    return transport;
  }, (event, fields) => diagnostics.push({ event, fields }));
  const request = new PassThrough();
  request.method = "POST";
  request.url = "/v1/responses";
  request.headers = { authorization: "Bearer redacted" };
  const response = new PassThrough();
  const output = [];
  response.writeHead = (statusCode, headers) => {
    response.statusCode = statusCode;
    response.headers = headers;
  };
  response.on("data", (chunk) => output.push(chunk));

  handler(request, response);
  request.end("{}");
  await once(response, "finish");

  assert.equal(response.statusCode, 200);
  assert.equal(Buffer.concat(output).toString("utf8"), "ok");
  assert.equal(requests[0].hostname, "api.zjutvis.cn");
  assert.equal(requests[0].path, "/v1/responses");
  assert.equal(requests[0].headers.authorization, "Bearer redacted");
  assert.deepEqual(diagnostics, [
    { event: "request_forwarded", fields: { method: "POST" } },
    { event: "upstream_response", fields: { status: 200 } },
  ]);

  const missingRequest = new PassThrough();
  missingRequest.method = "GET";
  missingRequest.url = "/other";
  missingRequest.headers = {};
  const missingResponse = new PassThrough();
  missingResponse.writeHead = (statusCode) => {
    missingResponse.statusCode = statusCode;
  };
  handler(missingRequest, missingResponse);
  missingRequest.end();
  await once(missingResponse, "finish");
  assert.equal(missingResponse.statusCode, 404);
});

test("Provider bridge builds a fixed Codex base URL override", () => {
  assert.deepEqual(
    providerBridgeCodexArguments(
      "zjutvis",
      "http://127.0.0.1:18081/v1",
    ),
    [
      "--disable",
      "enable_request_compression",
      "-c",
      'model_providers.zjutvis.base_url="http://127.0.0.1:18081/v1"',
    ],
  );
});

test("send, cancel, inspect and close follow process lifecycle", async () => {
  const { manager, transports } = managerFixture();
  await manager.open({
    conversationId: "conversation-one",
    project,
    projectEnvironment,
  });

  const turn = await manager.send("conversation-one", "test prompt");
  assert.equal(turn.turnId, "turn-one");
  assert.equal(manager.inspect("conversation-one").activeTurnId, "turn-one");
  assert.equal(await manager.cancel("conversation-one"), true);
  assert.equal(await manager.close("conversation-one"), true);
  assert.equal(transports[0].closed, true);
});

test("resume uses the stored thread and fixed cwd", async () => {
  const { manager, transports } = managerFixture();
  const result = await manager.open({
    conversationId: "conversation-one",
    project,
    projectEnvironment,
    threadId: "thread-existing",
  });

  const request = transports[0].lines
    .map((line) => JSON.parse(line))
    .find((message) => message.method === "thread/resume");
  assert.equal(result.threadId, "thread-existing");
  assert.equal(request.params.cwd, project.path);
});

test("Codex error notifications expose only stable diagnostic fields", () => {
  assert.deepEqual(
    normalizeCodexNotification({
      method: "error",
      params: {
        threadId: "thread-one",
        turnId: "turn-one",
        error: {
          message: "must-not-be-exposed",
          codexErrorInfo: {
            httpConnectionFailed: { httpStatusCode: 502 },
          },
        },
      },
    }),
    {
      type: "error",
      threadId: "thread-one",
      turnId: "turn-one",
      errorCode: "CODEX_NOTIFICATION_ERROR",
      errorCategory: "httpConnectionFailed",
      httpStatusCode: 502,
    },
  );
});

test("startup probe does not persist an empty thread", async () => {
  const persisted = [];
  const { manager } = managerFixture();
  manager.conversationStore = {
    async markRunning(...args) {
      persisted.push(args);
    },
    async markStopped() {},
  };

  const result = await manager.open({
    conversationId: "conversation-probe",
    project,
    projectEnvironment,
    persistThread: false,
  });

  assert.equal(result.threadId, "thread-one");
  assert.deepEqual(persisted, []);
  await manager.close("conversation-probe");
});

test("Provider environment is explicit and required", () => {
  assert.throws(() =>
    buildCodexEnvironment(
      {
        CODEX_HOME: "/data/codex-home",
        SCHOLARAIO_CONFIG: "/etc/agent-gateway/scholaraio.yaml",
      },
      projectEnvironment,
    ),
  );
});

test("Codex notifications normalize without raw payloads", () => {
  assert.deepEqual(
    normalizeCodexNotification({
      method: "item/agentMessage/delta",
      params: { threadId: "thread-one", turnId: "turn-one", delta: "hello" },
    }),
    {
      type: "agent_message_delta",
      threadId: "thread-one",
      turnId: "turn-one",
      delta: "hello",
    },
  );
  assert.deepEqual(
    normalizeCodexNotification({
      method: "turn/completed",
      params: { thread: { id: "thread-one" }, turn: { id: "turn-one", status: "completed" } },
    }),
    {
      type: "turn_completed",
      threadId: "thread-one",
      turnId: "turn-one",
      status: "completed",
    },
  );
  assert.deepEqual(
    normalizeCodexNotification({
      method: "turn/completed",
      params: {
        thread: { id: "thread-one" },
        turn: {
          id: "turn-two",
          status: "failed",
          error: {
            message: "must-not-be-exposed",
            codexErrorInfo: {
              responseStreamDisconnected: { httpStatusCode: 502 },
            },
          },
        },
      },
    }),
    {
      type: "turn_completed",
      threadId: "thread-one",
      turnId: "turn-two",
      status: "failed",
      errorCategory: "responseStreamDisconnected",
      httpStatusCode: 502,
    },
  );
});
