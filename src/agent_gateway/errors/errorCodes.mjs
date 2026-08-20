const GROUPS = Object.freeze({
  database: Object.freeze([
    "DATABASE_CLOSED",
    "DATABASE_CONNECTION_FAILED",
    "DATABASE_CONNECTION_TIMEOUT",
    "DATABASE_CONSTRAINT_CHECK",
    "DATABASE_CONSTRAINT_FOREIGN_KEY",
    "DATABASE_CONSTRAINT_UNIQUE",
    "DATABASE_DEADLOCK",
    "DATABASE_QUERY_CANCELED",
    "DATABASE_QUERY_FAILED",
    "DATABASE_READ_WRITE_CHECK_FAILED",
    "DATABASE_SERIALIZATION_FAILURE",
    "DATABASE_UNREACHABLE",
  ]),
  file: Object.freeze([
    "CONTRACT_FILE_CREATE_FAILED",
    "CONTRACT_FILE_DELETE_FAILED",
    "CONTRACT_FILE_MODIFY_FAILED",
    "METRICS_DISK_UNAVAILABLE",
    "FILE_ALREADY_EXISTS",
    "FILE_NOT_FOUND",
    "FILE_NO_SPACE",
    "FILE_OPERATION_FAILED",
    "FILE_PERMISSION_DENIED",
    "PROJECT_INITIALIZATION_FAILED",
    "PROJECT_MIGRATION_FAILED",
    "PROJECT_NOT_FOUND",
    "PROJECT_RESOLVER_CONFIGURATION_INVALID",
    "PROJECT_USER_NOT_FOUND",
    "PROJECT_NOT_READY",
    "PROJECT_PAPER_REFS_INVALID",
    "PROJECT_PATH_ESCAPE",
    "PROJECT_STORED_PATH_INVALID",
    "PROJECT_USER_ID_INVALID",
    "PROJECT_PROJECT_ID_INVALID",
    "RUNTIME_PATHS_UNAVAILABLE",
    "WORKSPACE_MIGRATION_CHECKSUM_MISMATCH",
  ]),
  codex: Object.freeze([
    "CODEX_ACTIVE_TURN_NOT_STEERABLE",
    "CODEX_CONFIG_UNAVAILABLE",
    "CODEX_JSON_INVALID",
    "CODEX_MODEL_INVALID",
    "CODEX_OPEN_FAILED",
    "CODEX_PROCESS_EXITED",
    "CODEX_PROCESS_NOT_FOUND",
    "CODEX_PROVIDER_ENV_MISSING",
    "CODEX_REQUEST_FAILED",
    "CODEX_RESPONSE_STREAM_CONNECTION_FAILED",
    "CODEX_RESPONSE_STREAM_DISCONNECTED",
    "CODEX_RESPONSE_TOO_MANY_FAILED_ATTEMPTS",
    "CODEX_RUNTIME_ENV_MISSING",
    "CODEX_SPAWN_FAILED",
    "CODEX_THREAD_ID_MISSING",
    "CODEX_TURN_FAILED",
    "CODEX_TURN_ID_MISSING",
    "CODEX_VERSION_INVALID",
    "CODEX_VERSION_UNAVAILABLE",
    "CONVERSATION_PROCESS_NOT_FOUND",
    "CONVERSATION_PROJECT_MISMATCH",
    "CONVERSATION_PROMPT_INVALID",
    "CONVERSATION_TURN_ACTIVE",
  ]),
  config: Object.freeze([
    "CODEX_HOME_INVALID",
    "CONFIG_CODEX_BIN_MISSING",
    "CONFIG_CODEX_HOME_MISSING",
    "CONFIG_DATABASE_CONNECTION_TIMEOUT_MS_INVALID",
    "CONFIG_DATABASE_HOST_MISSING",
    "CONFIG_DATABASE_NAME_MISSING",
    "CONFIG_DATABASE_PASSWORD_MISSING",
    "CONFIG_DATABASE_POOL_MAX_INVALID",
    "CONFIG_DATABASE_PORT_INVALID",
    "CONFIG_DATABASE_USER_MISSING",
    "CONFIG_FEISHU_ROUTING_KEY_INVALID",
    "CONFIG_FEISHU_APP_ID_MISSING",
    "CONFIG_FEISHU_APP_SECRET_MISSING",
    "CONFIG_FEISHU_CONNECTION_ENABLED_INVALID",
    "CONFIG_INGRESS_MODES_CONFLICT",
    "CONFIG_GATEWAY_HTTP_PORT_INVALID",
    "CONFIG_JOB_TIMEOUT_SECONDS_INVALID",
    "CONFIG_MAX_CONCURRENT_CODEX_PROCESSES_INVALID",
    "CONFIG_MAX_MESSAGE_CHARACTERS_INVALID",
    "CONFIG_MAX_QUEUED_JOBS_INVALID",
    "CONFIG_SCHOLARAIO_CONFIG_MISSING",
    "CONFIG_SCHOLARAIO_ROOT_MISSING",
    "CONFIG_TEST_INGRESS_ENABLED_INVALID",
    "CONFIG_TEST_COMPONENTS_MISSING",
    "PROVIDER_BRIDGE_ENABLED_INVALID",
    "PROVIDER_BRIDGE_PORT_INVALID",
    "PROVIDER_BRIDGE_PROVIDER_ID_INVALID",
    "PROVIDER_BRIDGE_UPSTREAM_INVALID",
    "PROVIDER_BRIDGE_UPSTREAM_MISSING",
    "TEST_DELIVERY_RETRY_SECONDS_INVALID",
  ]),
  lark: Object.freeze([
    "DELIVERY_SEND_FAILED",
    "DELIVERY_TRANSPORT_DISABLED",
    "FEISHU_API_REJECTED",
    "FEISHU_CONNECTION_START_FAILED",
    "FEISHU_MESSAGE_CONTENT_INVALID",
    "FEISHU_PRIVATE_TEXT_EVENT_INVALID",
    "FEISHU_ROUTING_KEY_INVALID",
    "FEISHU_ROUTING_REF_INVALID",
    "FEISHU_SDK_INVALID",
    "FEISHU_SDK_UNAVAILABLE",
    "FEISHU_SEND_FAILED",
  ]),
  job: Object.freeze([
    "JOB_CANCELED",
    "JOB_INTERRUPTED",
    "JOB_NOT_FOUND",
    "JOB_OUTBOX_STORE_UNAVAILABLE",
    "JOB_START_FAILED",
    "JOB_STATE_CONFLICT",
    "JOB_TIMEOUT",
    "MAX_QUEUED_JOBS_REACHED",
  ]),
  system: Object.freeze([
    "CLEANUP_FAILED",
    "GATEWAY_START_FAILED",
    "HEALTH_CHECK_FAILED",
    "INBOUND_EVENT_PROCESSING_FAILED",
    "REQUEST_BODY_TOO_LARGE",
    "REQUEST_JSON_INVALID",
    "ROUTE_NOT_FOUND",
    "RUN_MANAGER_EVENT_FAILED",
  ]),
});

export const ERROR_CODES = GROUPS;

const CATEGORY_BY_CODE = new Map(
  Object.entries(GROUPS).flatMap(([category, codes]) =>
    codes.map((code) => [code, category]),
  ),
);

export function isKnownErrorCode(value) {
  return typeof value === "string" && CATEGORY_BY_CODE.has(value);
}

export function errorCodeOf(error, fallback = "INTERNAL_ERROR") {
  const candidate = error?.errorCode;
  return typeof candidate === "string" && candidate.trim()
    ? candidate
    : fallback;
}

export function classifyError(error, fallback = "INTERNAL_ERROR") {
  const errorCode = errorCodeOf(error, fallback);
  const category =
    CATEGORY_BY_CODE.get(errorCode) ?? categoryFromPrefix(errorCode);
  return Object.freeze({
    errorCode,
    category,
    retryable: error?.retryable !== false,
  });
}

export function mapFileError(error, fallback = "FILE_OPERATION_FAILED") {
  if (error?.errorCode) {
    return error;
  }
  const codes = {
    EACCES: "FILE_PERMISSION_DENIED",
    EEXIST: "FILE_ALREADY_EXISTS",
    ENOENT: "FILE_NOT_FOUND",
    ENOSPC: "FILE_NO_SPACE",
    EPERM: "FILE_PERMISSION_DENIED",
  };
  const mapped = new Error(codes[error?.code] ?? fallback, { cause: error });
  mapped.name = "FileOperationError";
  mapped.errorCode = mapped.message;
  return mapped;
}

export function safeUserMessage(
  error,
  fallback = "暂时无法完成请求，请稍后再试。",
) {
  const { errorCode, category } = classifyError(error);
  if (errorCode === "PROJECT_NOT_FOUND" || errorCode === "PROJECT_NOT_READY") {
    return "项目不可用。请使用 /projects 查看可用项目。";
  }
  if (errorCode === "MAX_QUEUED_JOBS_REACHED") {
    return "当前任务较多，请稍后再试。";
  }
  if (errorCode === "JOB_TIMEOUT") {
    return "任务超时失败。请检查项目状态后决定是否使用 /retry。";
  }
  if (category === "file" && errorCode.startsWith("PROJECT_")) {
    return "项目暂时无法使用，请稍后再试。";
  }
  return fallback;
}

export function recordCleanupFailure(
  operation,
  error,
  output = process.stderr,
) {
  const payload = {
    event: "cleanup_failed",
    operation,
    errorCode: errorCodeOf(error, "CLEANUP_FAILED"),
  };
  output?.write?.(`${JSON.stringify(payload)}\n`);
}

function categoryFromPrefix(errorCode) {
  if (errorCode.startsWith("DATABASE_")) return "database";
  if (errorCode.startsWith("PROJECT_") || errorCode.startsWith("WORKSPACE_"))
    return "file";
  if (errorCode.startsWith("CODEX_") || errorCode.startsWith("CONVERSATION_"))
    return "codex";
  if (
    errorCode.startsWith("CONFIG_") ||
    errorCode.startsWith("PROVIDER_BRIDGE_")
  )
    return "config";
  if (errorCode.startsWith("FEISHU_") || errorCode.startsWith("DELIVERY_"))
    return "lark";
  if (errorCode.startsWith("JOB_") || errorCode.startsWith("MAX_QUEUED_"))
    return "job";
  return "system";
}
