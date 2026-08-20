const REQUIRED_ENVIRONMENT = [
  "DATABASE_HOST",
  "DATABASE_NAME",
  "DATABASE_USER",
  "DATABASE_PASSWORD",
  "CODEX_BIN",
  "CODEX_HOME",
  "SCHOLARAIO_ROOT",
  "SCHOLARAIO_CONFIG",
];

export class ConfigurationError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "ConfigurationError";
    this.errorCode = errorCode;
  }
}

function requiredValue(environment, name) {
  const value = environment[name]?.trim();
  if (!value) {
    throw new ConfigurationError(`CONFIG_${name}_MISSING`);
  }
  return value;
}

function positiveInteger(environment, name, defaultValue) {
  const rawValue = environment[name] ?? String(defaultValue);
  const value = Number.parseInt(rawValue, 10);
  if (
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    String(value) !== rawValue
  ) {
    throw new ConfigurationError(`CONFIG_${name}_INVALID`);
  }
  return value;
}

function booleanValue(environment, name, defaultValue = false) {
  const rawValue = environment[name] ?? String(defaultValue);
  if (rawValue !== "true" && rawValue !== "false") {
    throw new ConfigurationError(`CONFIG_${name}_INVALID`);
  }
  return rawValue === "true";
}

export function loadConfig(environment = process.env) {
  for (const name of REQUIRED_ENVIRONMENT) {
    requiredValue(environment, name);
  }

  const feishuConnectionEnabled = booleanValue(
    environment,
    "FEISHU_CONNECTION_ENABLED",
    false,
  );
  const testIngressEnabled = booleanValue(
    environment,
    "TEST_INGRESS_ENABLED",
    false,
  );
  if (feishuConnectionEnabled && testIngressEnabled) {
    throw new ConfigurationError("CONFIG_INGRESS_MODES_CONFLICT");
  }

  return Object.freeze({
    database: Object.freeze({
      host: requiredValue(environment, "DATABASE_HOST"),
      port: positiveInteger(environment, "DATABASE_PORT", 5432),
      name: requiredValue(environment, "DATABASE_NAME"),
      user: requiredValue(environment, "DATABASE_USER"),
      credential: requiredValue(environment, "DATABASE_PASSWORD"),
      poolMax: positiveInteger(environment, "DATABASE_POOL_MAX", 10),
      connectionTimeoutMs: positiveInteger(
        environment,
        "DATABASE_CONNECTION_TIMEOUT_MS",
        5000,
      ),
    }),
    healthPort: positiveInteger(environment, "GATEWAY_HTTP_PORT", 8080),
    testIngressEnabled,
    feishu: Object.freeze({
      connectionEnabled: feishuConnectionEnabled,
      appId: feishuConnectionEnabled
        ? requiredValue(environment, "FEISHU_APP_ID")
        : null,
      appSecret: feishuConnectionEnabled
        ? requiredValue(environment, "FEISHU_APP_SECRET")
        : null,
      routingKey: feishuConnectionEnabled
        ? routingKey(environment.FEISHU_ROUTING_KEY)
        : null,
    }),
    limits: Object.freeze({
      maxConcurrentCodexProcesses: positiveInteger(
        environment,
        "MAX_CONCURRENT_CODEX_PROCESSES",
        2,
      ),
      maxQueuedJobs: positiveInteger(environment, "MAX_QUEUED_JOBS", 20),
      jobTimeoutSeconds: positiveInteger(
        environment,
        "JOB_TIMEOUT_SECONDS",
        300,
      ),
      maxMessageCharacters: positiveInteger(
        environment,
        "MAX_MESSAGE_CHARACTERS",
        4000,
      ),
    }),
    paths: Object.freeze({
      codexBin: requiredValue(environment, "CODEX_BIN"),
      codexHome: requiredValue(environment, "CODEX_HOME"),
      scholarAioRoot: requiredValue(environment, "SCHOLARAIO_ROOT"),
      scholarAioConfig: requiredValue(environment, "SCHOLARAIO_CONFIG"),
    }),
  });
}

function routingKey(value) {
  const normalized = value?.trim();
  if (!normalized || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw new ConfigurationError("CONFIG_FEISHU_ROUTING_KEY_INVALID");
  }
  const decoded = Buffer.from(normalized, "base64");
  if (
    decoded.length !== 32 ||
    decoded.toString("base64").replace(/=+$/, "") !==
      normalized.replace(/=+$/, "")
  ) {
    throw new ConfigurationError("CONFIG_FEISHU_ROUTING_KEY_INVALID");
  }
  return normalized;
}
