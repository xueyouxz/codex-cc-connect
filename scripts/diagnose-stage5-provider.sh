#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

mode=${1:-}
if [[ $mode != --check && $mode != --plan && $mode != --run ]]; then
  printf 'usage: %s --check|--plan|--run\n' "$0" >&2
  exit 2
fi

CONFIG_ROOT=/etc/agent-gateway
STACK_ENV=$CONFIG_ROOT/stack.env
COMPOSE_FILE=$CONFIG_ROOT/compose.yaml
GATEWAY_ENV=$CONFIG_ROOT/gateway.env
CODEX_CONFIG=$CONFIG_ROOT/codex.toml
HEALTH_URL=http://127.0.0.1:18080

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

stack_value() {
  sudo sed -n "s/^$1=//p" "$STACK_ENV" | tail -n 1
}

[[ $(id -un) == zhangxueyou ]] || fail MAINTAINER_IDENTITY_REQUIRED
for command_name in sudo curl; do
  command -v "$command_name" >/dev/null || fail REQUIRED_COMMAND_UNAVAILABLE
done
for file in "$STACK_ENV" "$COMPOSE_FILE" "$GATEWAY_ENV" "$CODEX_CONFIG"; do
  sudo test -r "$file" || fail PRODUCTION_PROVIDER_DIAGNOSTIC_CONFIG_UNAVAILABLE
done
[[ $(stack_value COMPOSE_PROJECT_NAME) == codex-cc-connect ]] || fail PRODUCTION_COMPOSE_PROJECT_MISMATCH
[[ $(sudo sed -n 's/^FEISHU_CONNECTION_ENABLED=//p' "$GATEWAY_ENV" | tail -n 1) == true ]] || fail PRODUCTION_FEISHU_NOT_ENABLED
[[ $(sudo sed -n 's/^CODEX_PROVIDER_BRIDGE_ENABLED=//p' "$GATEWAY_ENV" | tail -n 1) == true ]] || fail PRODUCTION_PROVIDER_BRIDGE_NOT_ENABLED

if sudo grep -Eq '^model = "replace-me"$' "$CODEX_CONFIG"; then
  model_state=placeholder
elif sudo grep -Eq '^model = "[A-Za-z0-9._-]+"$' "$CODEX_CONFIG"; then
  model_state=configured
else
  model_state=invalid
fi

if [[ $mode == --check ]]; then
  [[ $model_state == configured ]] || fail PRODUCTION_CODEX_MODEL_NOT_CONFIGURED
  [[ $(systemctl is-active ai-agent.service 2>/dev/null || true) != active ]] || fail OLD_CONSUMER_STILL_ACTIVE
  [[ $(systemctl is-active agent-gateway-compose.service 2>/dev/null || true) == active ]] || fail NEW_GATEWAY_NOT_ACTIVE
  curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null || fail NEW_GATEWAY_NOT_READY
  printf 'PASS stage5_provider_diagnostic_check model_state=%s\n' "$model_state"
  exit 0
fi

if [[ $mode == --plan ]]; then
  cat <<EOF
target=running production Gateway container
action=send fixed authenticated capability-matrix requests through direct Node HTTPS and loopback Provider bridge
output=configured model, credential presence, HTTP statuses, configured-model listing result, and sanitized error type/code only
credential_action=none
configuration_action=none
database_action=none
scholaraio_action=none
gateway_action=none
provider_cost=at most six minimal responses requests
acceptance=non-stream, stream, reasoning, tools, Codex-like, and bridge-stream profiles return 2xx
rollback=none; diagnostic is read-only and does not restart services
EOF
  exit 0
fi

[[ $model_state == configured ]] || fail PRODUCTION_CODEX_MODEL_NOT_CONFIGURED
[[ $(systemctl is-active ai-agent.service 2>/dev/null || true) != active ]] || fail OLD_CONSUMER_STILL_ACTIVE
[[ $(systemctl is-active agent-gateway-compose.service 2>/dev/null || true) == active ]] || fail NEW_GATEWAY_NOT_ACTIVE
curl --fail --silent --show-error "$HEALTH_URL/health/ready" >/dev/null || fail NEW_GATEWAY_NOT_READY

gateway_id=$(
  cd /tmp
  sudo -u aiagent env \
    HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 \
    DOCKER_HOST=unix:///run/user/1036/podman/podman.sock \
    /usr/bin/docker compose --env-file "$STACK_ENV" -f "$COMPOSE_FILE" ps -q agent-gateway
)
[[ -n $gateway_id ]] || fail PRODUCTION_GATEWAY_CONTAINER_NOT_FOUND

(
  cd /tmp
  sudo -u aiagent env \
    HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 \
    DOCKER_HOST=unix:///run/user/1036/podman/podman.sock \
    podman exec -i "$gateway_id" node --input-type=module -
) <<'NODE'
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const codexHome = process.env.CODEX_HOME;
const configPath = codexHome ? path.join(codexHome, "config.toml") : null;
const configText = configPath && fs.existsSync(configPath)
  ? fs.readFileSync(configPath, "utf8")
  : "";
const model = configText.match(/^model = "([A-Za-z0-9._-]+)"$/m)?.[1];
const upstreamText = process.env.CODEX_PROVIDER_UPSTREAM_URL;
const credential = process.env.ZJUTVIS_API_KEY;
const bridgePort = Number.parseInt(process.env.CODEX_PROVIDER_BRIDGE_PORT ?? "18081", 10);

function safeToken(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]+$/.test(value)
    ? value
    : "none";
}

function errorFields(body) {
  try {
    const parsed = JSON.parse(body);
    const error = parsed?.error ?? parsed;
    return {
      type: safeToken(error?.type),
      code: safeToken(error?.code),
    };
  } catch {
    return { type: "none", code: "none" };
  }
}

function request(client, options, body) {
  return new Promise((resolve) => {
    const requestHandle = client.request(options, (response) => {
      const chunks = [];
      let length = 0;
      response.on("data", (chunk) => {
        if (length < 4 * 1024 * 1024) {
          chunks.push(chunk);
          length += chunk.length;
        }
      });
      response.on("end", () => resolve({
        status: response.statusCode ?? 0,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    requestHandle.setTimeout(30000, () => requestHandle.destroy(new Error("timeout")));
    requestHandle.once("error", (error) => resolve({
      status: 0,
      body: "",
      transport: safeToken(error?.code ?? error?.name),
    }));
    if (body) requestHandle.write(body);
    requestHandle.end();
  });
}

if (!model || !upstreamText || !credential || !Number.isSafeInteger(bridgePort)) {
  console.log(`configured_model_state=${model ? "configured" : "invalid"}`);
  console.log(`credential_present=${credential ? "true" : "false"}`);
  console.log("diagnostic_result=configuration_invalid");
  process.exitCode = 1;
} else {
  const upstream = new URL(upstreamText);
  const authorization = `Bearer ${credential}`;
  const commonHeaders = { authorization, "user-agent": "agent-gateway-provider-diagnostic/1" };
  const modelsResult = await request(https, {
    hostname: upstream.hostname,
    port: upstream.port || 443,
    servername: upstream.hostname,
    method: "GET",
    path: `${upstream.pathname.replace(/\/$/, "")}/models`,
    headers: commonHeaders,
  });
  let configuredModelListed = "unknown";
  if (modelsResult.status >= 200 && modelsResult.status < 300) {
    try {
      const parsed = JSON.parse(modelsResult.body);
      configuredModelListed = Array.isArray(parsed?.data)
        ? String(parsed.data.some((entry) => entry?.id === model))
        : "unknown";
    } catch {
      configuredModelListed = "unknown";
    }
  }
  const responsesPath = `${upstream.pathname.replace(/\/$/, "")}/responses`;
  const diagnosticTool = {
    type: "function",
    name: "diagnostic_noop",
    description: "A diagnostic tool that must not be called.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    strict: true,
  };
  const profiles = {
    nonstream: {
      model,
      input: "Reply with OK only.",
      max_output_tokens: 16,
      stream: false,
    },
    stream: {
      model,
      input: "Reply with OK only.",
      max_output_tokens: 16,
      stream: true,
    },
    reasoning: {
      model,
      input: "Reply with OK only.",
      max_output_tokens: 16,
      stream: true,
      reasoning: { effort: "medium", summary: "auto" },
      include: ["reasoning.encrypted_content"],
    },
    tools: {
      model,
      input: "Reply with OK only and do not call tools.",
      max_output_tokens: 16,
      stream: true,
      tools: [diagnosticTool],
      tool_choice: "auto",
      parallel_tool_calls: true,
    },
    codex_like: {
      model,
      instructions: "Follow the user request and do not call tools.",
      input: [{
        role: "user",
        content: [{ type: "input_text", text: "Reply with OK only." }],
      }],
      max_output_tokens: 16,
      stream: true,
      store: false,
      reasoning: { effort: "medium", summary: "auto" },
      include: ["reasoning.encrypted_content"],
      tools: [diagnosticTool],
      tool_choice: "auto",
      parallel_tool_calls: true,
    },
  };
  async function runProfile(profile, throughBridge = false) {
    const requestBody = JSON.stringify(profile);
    const responseHeaders = {
      ...commonHeaders,
      "content-type": "application/json",
      "content-length": Buffer.byteLength(requestBody),
    };
    return throughBridge
      ? request(http, {
          hostname: "127.0.0.1",
          port: bridgePort,
          method: "POST",
          path: responsesPath,
          headers: responseHeaders,
        }, requestBody)
      : request(https, {
          hostname: upstream.hostname,
          port: upstream.port || 443,
          servername: upstream.hostname,
          method: "POST",
          path: responsesPath,
          headers: responseHeaders,
        }, requestBody);
  }
  const profileResults = {};
  for (const [profileName, profile] of Object.entries(profiles)) {
    profileResults[profileName] = await runProfile(profile);
  }
  profileResults.bridge_stream = await runProfile(profiles.stream, true);
  const modelsError = errorFields(modelsResult.body);

  console.log("configured_model_state=configured");
  console.log(`configured_model=${model}`);
  console.log("credential_present=true");
  console.log(`models_http_status=${modelsResult.status}`);
  console.log(`configured_model_listed=${configuredModelListed}`);
  console.log(`models_error_type=${modelsError.type}`);
  console.log(`models_error_code=${modelsError.code}`);
  for (const [profileName, result] of Object.entries(profileResults)) {
    const error = errorFields(result.body);
    console.log(`${profileName}_http_status=${result.status}`);
    console.log(`${profileName}_error_type=${error.type}`);
    console.log(`${profileName}_error_code=${error.code}`);
    console.log(`${profileName}_transport=${result.transport ?? "none"}`);
  }
  const accepted = Object.values(profileResults).every(
    (result) => result.status >= 200 && result.status < 300,
  );
  console.log(`diagnostic_result=${accepted ? "pass" : "provider_or_request_failure"}`);
  if (!accepted) process.exitCode = 1;
}
NODE
