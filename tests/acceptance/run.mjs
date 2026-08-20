import path from "node:path";

import { ConversationProcessManager } from "../../src/agent_gateway/processes/conversationProcessManager.mjs";
import {
  codexModelArguments,
  loadConfiguredCodexModel,
} from "../../src/agent_gateway/processes/codexConfig.mjs";
import {
  loadProviderBridgeConfig,
  startProviderBridge,
} from "../../src/agent_gateway/processes/providerBridge.mjs";
import { resolveCodexVersion } from "../../src/agent_gateway/processes/spawnCodex.mjs";
import { runCapabilityContracts, ContractError } from "./codexCapabilities.mjs";

const REQUIRED_ENVIRONMENT = [
  "CONTRACT_PROJECT_ROOT",
  "CONTRACT_PAPER_QUERY",
  "CONTRACT_WEB_QUERY",
  "CODEX_BIN",
  "CODEX_HOME",
  "SCHOLARAIO_CONFIG",
  "SCHOLARAIO_WORKSPACE_DIR",
  "ZJUTVIS_API_KEY",
];

function requiredEnvironment(environment, name) {
  const value = environment[name]?.trim();
  if (!value) {
    throw new ContractError(`CONTRACT_${name}_MISSING`);
  }
  return value;
}

function contractConfiguration(environment) {
  for (const name of REQUIRED_ENVIRONMENT) {
    requiredEnvironment(environment, name);
  }
  const projectRoot = path.resolve(environment.CONTRACT_PROJECT_ROOT);
  const workspaceRoot = path.resolve(environment.SCHOLARAIO_WORKSPACE_DIR);
  if (path.dirname(projectRoot) !== workspaceRoot) {
    throw new ContractError("CONTRACT_PROJECT_WORKSPACE_MISMATCH");
  }
  return Object.freeze({
    project: Object.freeze({
      id: path.basename(projectRoot),
      userId: path.basename(workspaceRoot),
      path: projectRoot,
    }),
    projectEnvironment: Object.freeze({
      SCHOLARAIO_CONFIG: environment.SCHOLARAIO_CONFIG,
      SCHOLARAIO_WORKSPACE_DIR: workspaceRoot,
    }),
    paperQuery: environment.CONTRACT_PAPER_QUERY,
    webQuery: environment.CONTRACT_WEB_QUERY,
    codexBin: environment.CODEX_BIN,
  });
}

async function main() {
  if (process.argv.includes("--dry-run")) {
    process.stdout.write(
      "CONTRACTS=paper_search,web_search,project_file_create_modify_delete\n" +
        "ENTRY=non-feishu\nSECRETS=values-not-printed\n",
    );
    return;
  }
  const configuration = contractConfiguration(process.env);
  const codexVersion = await resolveCodexVersion(configuration.codexBin);
  const codexModel = await loadConfiguredCodexModel(process.env.CODEX_HOME);
  const providerBridge = await startProviderBridge(
    loadProviderBridgeConfig(process.env),
  );
  const manager = new ConversationProcessManager({
    codexBin: configuration.codexBin,
    codexVersion,
    sourceEnvironment: process.env,
    codexArguments: Object.freeze([
      ...(providerBridge?.codexArguments ?? []),
      ...codexModelArguments(codexModel),
    ]),
    model: codexModel,
  });
  const streamOutput = process.env.CONTRACT_STREAM_OUTPUT === "true";
  const diagnostics = process.env.CONTRACT_DIAGNOSTICS === "true";
  const reporter =
    streamOutput || diagnostics
      ? Object.freeze({
          onConversationReady() {
            if (streamOutput) {
              process.stdout.write("\n=== conversation ready ===\n");
            }
          },
          onTurnStart(name) {
            if (streamOutput) {
              process.stdout.write(`\n=== ${name} start ===\n`);
            }
          },
          onDelta(_name, delta) {
            if (streamOutput) {
              process.stdout.write(delta);
            }
          },
          onTurnComplete(name) {
            if (streamOutput) {
              process.stdout.write(`\n=== ${name} response complete ===\n`);
            }
          },
          onValidation(name) {
            if (streamOutput) {
              process.stdout.write(`=== ${name} validation pass ===\n`);
            }
          },
          onFailure(name, category, httpStatusCode) {
            if (diagnostics) {
              process.stderr.write(
                `DIAGNOSTIC contract_failure name=${name} category=${category} http_status=${httpStatusCode ?? "none"}\n`,
              );
            }
          },
        })
      : null;
  try {
    const results = await runCapabilityContracts({
      manager,
      conversationId: "contract-conversation",
      project: configuration.project,
      projectEnvironment: configuration.projectEnvironment,
      paperQuery: configuration.paperQuery,
      webQuery: configuration.webQuery,
      reporter,
    });
    for (const result of results) {
      process.stdout.write(`PASS ${result}\n`);
    }
  } finally {
    await providerBridge?.close();
  }
}

main().catch((error) => {
  const errorCode = error?.errorCode ?? "CONTRACT_FAILED";
  process.stderr.write(`FAIL ${errorCode}\n`);
  process.exit(1);
});
