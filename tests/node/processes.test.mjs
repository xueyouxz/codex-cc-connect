import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCodexEnvironment,
  ConversationProcessManager,
} from "../../src/agent_gateway/processes/conversationProcessManager.mjs";
import { normalizeCodexNotification } from "../../src/agent_gateway/processes/codexEvents.mjs";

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
});
