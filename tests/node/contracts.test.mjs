import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { runTurn } from "../../src/agent_gateway/contracts/codexCapabilities.mjs";

class FakeManager extends EventEmitter {
  async send(conversationId) {
    queueMicrotask(() => {
      this.emit("event", {
        conversationId,
        type: "agent_message_delta",
        delta: "CONTRACT_RESULT",
      });
      this.emit("event", {
        conversationId,
        type: "turn_completed",
        turnId: "turn-one",
      });
    });
    return { turnId: "turn-one" };
  }
}

test("contract turn collects only normalized message deltas", async () => {
  const streamed = [];
  const output = await runTurn(
    new FakeManager(),
    "conversation-one",
    "test prompt",
    1000,
    (delta) => streamed.push(delta),
  );

  assert.equal(output, "CONTRACT_RESULT");
  assert.deepEqual(streamed, ["CONTRACT_RESULT"]);
});
