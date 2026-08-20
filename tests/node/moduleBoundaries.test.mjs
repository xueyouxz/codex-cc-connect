import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

import { DurableInboundProcessor } from "../../src/agent_gateway/application/inboundProcessor.mjs";
import { RunManager } from "../../src/agent_gateway/application/jobCoordinator.mjs";
import { createHealthService } from "../../src/agent_gateway/http/healthService.mjs";
import { createGatewayServer } from "../../src/agent_gateway/http/gatewayServer.mjs";
import { createFeishuRuntime } from "../../src/agent_gateway/integrations/lark/feishuRuntime.mjs";
import { normalizePrivateTextEvent } from "../../src/agent_gateway/integrations/lark/feishuEvents.mjs";

const sourceRoot = new URL("../../src/agent_gateway/", import.meta.url);

test("application, HTTP and Lark modules expose the runtime boundaries", async () => {
  const runtime = await readFile(new URL("runtime.mjs", sourceRoot), "utf8");
  const index = await readFile(new URL("index.mjs", sourceRoot), "utf8");
  assert.match(runtime, /\.\/application\/inboundProcessor\.mjs/);
  assert.match(runtime, /\.\/application\/jobCoordinator\.mjs/);
  assert.match(index, /\.\/http\/healthService\.mjs/);
  assert.match(index, /\.\/http\/gatewayServer\.mjs/);
  assert.match(runtime, /\.\/integrations\/lark\/feishuRuntime\.mjs/);
  assert.equal(typeof DurableInboundProcessor, "function");
  assert.equal(typeof RunManager, "function");
  assert.equal(typeof createHealthService, "function");
  assert.equal(typeof createGatewayServer, "function");
  assert.equal(typeof createFeishuRuntime, "function");
  assert.equal(typeof normalizePrivateTextEvent, "function");
});

test("legacy shallow module paths are removed after MOD-6", async () => {
  for (const relativePath of [
    "feishu",
    "health.mjs",
    "server.mjs",
    "ingress",
    "jobs/runManager.mjs",
  ]) {
    await assert.rejects(access(new URL(relativePath, sourceRoot)));
  }
});

test("deep modules remain explicit until a boundary migration is justified", async () => {
  for (const relativePath of [
    "processes/conversationProcessManager.mjs",
    "processes/conversationStore.mjs",
    "persistence/pgDatabase.mjs",
    "persistence/migrator.mjs",
  ]) {
    await access(new URL(relativePath, sourceRoot));
  }
});
