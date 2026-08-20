import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/agent_gateway/config.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const required = [
  "DATABASE_HOST",
  "DATABASE_NAME",
  "DATABASE_USER",
  "DATABASE_PASSWORD",
  "CODEX_BIN",
  "CODEX_HOME",
  "SCHOLARAIO_ROOT",
  "SCHOLARAIO_CONFIG",
];

const environment = Object.fromEntries(
  required.map((name) => [name, `config-check-${name.toLowerCase()}`]),
);
Object.assign(environment, {
  FEISHU_CONNECTION_ENABLED: "false",
  TEST_INGRESS_ENABLED: "false",
});

const schemaPath = new URL(
  "../config/environment.schema.json",
  import.meta.url,
);
const schema = JSON.parse(await readFile(schemaPath, "utf8"));
if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
  throw new Error("CONFIG_SCHEMA_INVALID");
}
const config = loadConfig(environment);
if (config.feishu.connectionEnabled || config.testIngressEnabled) {
  throw new Error("CONFIG_CHECK_UNEXPECTED_INGRESS");
}
process.stdout.write(
  `${JSON.stringify({ event: "config_check_passed", schema: "environment.schema.json", root })}\n`,
);
