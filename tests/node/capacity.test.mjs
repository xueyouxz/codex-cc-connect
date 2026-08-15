import assert from "node:assert/strict";
import test from "node:test";

import { runCapacityScenario } from "../../src/agent_gateway/contracts/stage4Capacity.mjs";

test("capacity runner is importable without executing network work", () => {
  assert.equal(typeof runCapacityScenario, "function");
});
