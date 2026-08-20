import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyError,
  ERROR_CODES,
  errorCodeOf,
  isKnownErrorCode,
  mapFileError,
  recordCleanupFailure,
  safeUserMessage,
} from "../../src/agent_gateway/errors/errorCodes.mjs";

test("central error groups cover database, file, Codex, config and Lark codes", () => {
  for (const category of ["database", "file", "codex", "config", "lark"]) {
    assert.ok(ERROR_CODES[category].length > 0);
  }
  assert.equal(isKnownErrorCode("DATABASE_CONNECTION_TIMEOUT"), true);
  assert.equal(isKnownErrorCode("CODEX_PROCESS_EXITED"), true);
  assert.equal(isKnownErrorCode("FEISHU_SEND_FAILED"), true);
  assert.equal(isKnownErrorCode("PRIVATE_DETAIL"), false);
});

test("classification keeps stable codes without exposing error details", () => {
  const error = Object.assign(new Error("password=secret"), {
    errorCode: "DATABASE_CONNECTION_FAILED",
  });
  assert.deepEqual(classifyError(error), {
    errorCode: "DATABASE_CONNECTION_FAILED",
    category: "database",
    retryable: true,
  });
  assert.equal(safeUserMessage(error), "暂时无法完成请求，请稍后再试。");
  assert.equal(
    safeUserMessage(
      Object.assign(new Error(), {
        errorCode: "PROJECT_NOT_FOUND",
      }),
    ),
    "项目不可用。请使用 /projects 查看可用项目。",
  );
  assert.equal(
    safeUserMessage(new Error("private")),
    "暂时无法完成请求，请稍后再试。",
  );
  assert.equal(errorCodeOf({ errorCode: "INTERNAL_TEST" }), "INTERNAL_TEST");
});

test("file errors are mapped to a bounded internal classification", () => {
  const mapped = mapFileError(
    Object.assign(new Error("private path"), {
      code: "EACCES",
    }),
  );
  assert.equal(mapped.errorCode, "FILE_PERMISSION_DENIED");
  assert.equal(classifyError(mapped).category, "file");
});

test("ignored cleanup failures record operation and stable code only", () => {
  let output = "";
  recordCleanupFailure(
    "test.cleanup",
    Object.assign(new Error("private detail"), {
      errorCode: "CODEX_PROCESS_EXITED",
    }),
    {
      write(value) {
        output += value;
      },
    },
  );
  assert.deepEqual(JSON.parse(output), {
    event: "cleanup_failed",
    operation: "test.cleanup",
    errorCode: "CODEX_PROCESS_EXITED",
  });
  assert.equal(output.includes("private detail"), false);
});
