import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";

import {
  buildCodexEnvironment,
  ConversationProcessManager,
} from "../../src/agent_gateway/processes/conversationProcessManager.mjs";
import { normalizeCodexNotification } from "../../src/agent_gateway/processes/codexEvents.mjs";
import {
  codexModelArguments,
  loadConfiguredCodexModel,
} from "../../src/agent_gateway/processes/codexConfig.mjs";
import {
  createProviderBridgeHandler,
  loadProviderBridgeConfig,
  providerBridgeCodexArguments,
  ProviderBridgeError,
  startProviderBridge,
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
    queueMicrotask(() =>
      this.emitLine(JSON.stringify({ id: message.id, result })),
    );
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
    model: "gpt-5.6-terra",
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

test("configured model overrides new, resumed and active turns", async () => {
  const { manager, transports } = managerFixture();
  await manager.open({
    conversationId: "conversation-new",
    project,
    projectEnvironment,
  });
  await manager.send("conversation-new", "hello");
  const newMessages = transports[0].lines.map((line) => JSON.parse(line));
  assert.equal(
    newMessages.find(({ method }) => method === "thread/start")?.params.model,
    "gpt-5.6-terra",
  );
  assert.equal(
    newMessages.find(({ method }) => method === "turn/start")?.params.model,
    "gpt-5.6-terra",
  );

  await manager.open({
    conversationId: "conversation-resumed",
    project,
    projectEnvironment,
    threadId: "thread-created-with-placeholder",
  });
  const resumedMessages = transports[1].lines.map((line) => JSON.parse(line));
  assert.equal(
    resumedMessages.find(({ method }) => method === "thread/resume")?.params
      .model,
    "gpt-5.6-terra",
  );
});

test("Codex model configuration rejects placeholders and builds explicit arguments", async (context) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "codex-config-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    path.join(directory, "config.toml"),
    'model = "gpt-5.6-terra"\n',
  );
  assert.equal(await loadConfiguredCodexModel(directory), "gpt-5.6-terra");
  assert.deepEqual(codexModelArguments("gpt-5.6-terra"), [
    "-c",
    'model="gpt-5.6-terra"',
  ]);
  await writeFile(
    path.join(directory, "config.toml"),
    'model = "replace-me"\n',
  );
  await assert.rejects(
    () => loadConfiguredCodexModel(directory),
    /CODEX_MODEL_INVALID/,
  );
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
  const handler = createProviderBridgeHandler(
    config,
    (options, callback) => {
      requests.push(options);
      const transport = new PassThrough();
      queueMicrotask(() => {
        const upstreamResponse = Readable.from(["ok"]);
        upstreamResponse.statusCode = 200;
        upstreamResponse.headers = { "content-type": "text/event-stream" };
        callback(upstreamResponse);
      });
      return transport;
    },
    (event, fields) => diagnostics.push({ event, fields }),
  );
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
  assert.deepEqual(
    diagnostics.filter(({ event }) => event !== "request_shape"),
    [
      { event: "request_forwarded", fields: { method: "POST" } },
      { event: "upstream_response", fields: { status: 200 } },
    ],
  );
  assert.deepEqual(
    diagnostics.find(({ event }) => event === "request_shape")?.fields,
    {
      requestBytes: 2,
      requestParsed: true,
      requestTruncated: false,
      model: "none",
      stream: false,
      toolCount: 0,
      inputItemCount: 1,
      instructionsBytes: 0,
      inputBytes: 0,
      includeCount: 0,
      reasoningEffort: "none",
      reasoningSummary: "none",
      store: false,
      parallelToolCalls: false,
      previousResponseIdPresent: false,
      promptCacheKeyPresent: false,
    },
  );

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

test("Provider bridge reports only sanitized upstream error fields", async () => {
  const diagnostics = [];
  const requestPayload = {
    model: "gpt-5.6-terra",
    instructions: "sensitive instruction text",
    input: [{ role: "user", content: "sensitive user text" }],
    stream: true,
    tools: [{ type: "function" }, { type: "custom" }],
    include: ["reasoning.encrypted_content"],
    reasoning: { effort: "medium", summary: "auto" },
    store: false,
    parallel_tool_calls: true,
  };
  const requestBody = JSON.stringify(requestPayload);
  const responseBody = JSON.stringify({
    error: {
      type: "invalid_request_error",
      code: "unsupported_parameter",
      message: "sensitive upstream detail",
    },
  });
  const handler = createProviderBridgeHandler(
    {
      providerId: "zjutvis",
      upstream: new URL("https://api.zjutvis.cn/v1"),
      port: 18081,
    },
    (_options, callback) => {
      const transport = new PassThrough();
      queueMicrotask(() => {
        const upstreamResponse = Readable.from([responseBody]);
        upstreamResponse.statusCode = 500;
        upstreamResponse.headers = { "content-type": "application/json" };
        callback(upstreamResponse);
      });
      return transport;
    },
    (event, fields) => diagnostics.push({ event, fields }),
  );
  const request = new PassThrough();
  request.method = "POST";
  request.url = "/v1/responses";
  request.headers = { authorization: "Bearer redacted" };
  const response = new PassThrough();
  response.writeHead = (statusCode) => {
    response.statusCode = statusCode;
  };

  handler(request, response);
  request.end(requestBody);
  await once(response, "finish");

  assert.equal(response.statusCode, 500);
  assert.deepEqual(
    diagnostics.filter(({ event }) => event !== "request_shape"),
    [
      { event: "request_forwarded", fields: { method: "POST" } },
      { event: "upstream_response", fields: { status: 500 } },
      {
        event: "upstream_error",
        fields: {
          type: "invalid_request_error",
          code: "unsupported_parameter",
        },
      },
    ],
  );
  const requestShape = diagnostics.find(
    ({ event }) => event === "request_shape",
  )?.fields;
  assert.equal(requestShape.requestBytes, Buffer.byteLength(requestBody));
  assert.equal(requestShape.model, "gpt-5.6-terra");
  assert.equal(requestShape.stream, true);
  assert.equal(requestShape.toolCount, 2);
  assert.equal(requestShape.inputItemCount, 1);
  assert.equal(
    requestShape.instructionsBytes,
    Buffer.byteLength(requestPayload.instructions),
  );
  assert.equal(
    requestShape.inputBytes,
    Buffer.byteLength(JSON.stringify(requestPayload.input)),
  );
  assert.equal(requestShape.reasoningEffort, "medium");
  assert.equal(requestShape.reasoningSummary, "auto");
  assert.equal(requestShape.parallelToolCalls, true);
  assert.doesNotMatch(
    JSON.stringify(diagnostics),
    /sensitive upstream detail|sensitive instruction text|sensitive user text/,
  );
});

test("Provider bridge metrics expose safe last upstream error fields", async (context) => {
  const bridge = await startProviderBridge(
    {
      providerId: "zjutvis",
      upstream: new URL("https://api.zjutvis.cn/v1"),
      port: 0,
      diagnostics: false,
    },
    {
      requestHttps(_options, callback) {
        const transport = new PassThrough();
        queueMicrotask(() => {
          const upstreamResponse = Readable.from([
            JSON.stringify({
              error: {
                type: "server_error",
                code: "request_rejected",
                message: "sensitive upstream detail",
              },
            }),
          ]);
          upstreamResponse.statusCode = 500;
          upstreamResponse.headers = { "content-type": "application/json" };
          callback(upstreamResponse);
        });
        return transport;
      },
    },
  );
  context.after(() => bridge.close());

  const response = await fetch(`${bridge.baseUrl}/responses`, {
    method: "POST",
    headers: { authorization: "Bearer redacted" },
    body: "{}",
  });
  assert.equal(response.status, 500);
  await response.text();
  assert.deepEqual(bridge.metrics(), {
    enabled: true,
    requests: 1,
    responses2xx: 0,
    responses4xx: 0,
    responses5xx: 1,
    requestErrors: 0,
    responseAborts: 0,
    lastResponseStatus: 500,
    lastErrorType: "server_error",
    lastErrorCode: "request_rejected",
    lastRequestBytes: 2,
    lastRequestParsed: true,
    lastRequestTruncated: false,
    lastRequestModel: "none",
    lastRequestStream: false,
    lastRequestToolCount: 0,
    lastRequestInputItemCount: 1,
    lastRequestInstructionsBytes: 0,
    lastRequestInputBytes: 0,
    lastRequestIncludeCount: 0,
    lastRequestReasoningEffort: "none",
    lastRequestReasoningSummary: "none",
    lastRequestStore: false,
    lastRequestParallelToolCalls: false,
    lastRequestPreviousResponseIdPresent: false,
    lastRequestPromptCacheKeyPresent: false,
  });
  assert.doesNotMatch(
    JSON.stringify(bridge.metrics()),
    /sensitive upstream detail/,
  );
});

test("Provider bridge builds a fixed Codex base URL override", () => {
  assert.deepEqual(
    providerBridgeCodexArguments("zjutvis", "http://127.0.0.1:18081/v1"),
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
      params: {
        thread: { id: "thread-one" },
        turn: { id: "turn-one", status: "completed" },
      },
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
