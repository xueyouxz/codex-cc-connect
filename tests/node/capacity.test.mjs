import assert from "node:assert/strict";
import test from "node:test";

import { runCapacityScenario } from "../acceptance/stage4Capacity.mjs";

test("capacity runner is importable without executing network work", () => {
  assert.equal(typeof runCapacityScenario, "function");
});
