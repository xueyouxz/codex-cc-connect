import { access, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { recordCleanupFailure } from "../../src/agent_gateway/errors/errorCodes.mjs";

export class ContractError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "ContractError";
    this.errorCode = errorCode;
  }
}

export function runTurn(
  manager,
  conversationId,
  prompt,
  timeoutMs = 120000,
  onDelta = null,
  reporter = null,
  name = "turn",
) {
  return new Promise((resolve, reject) => {
    let output = "";
    let timeout;
    const cleanup = () => {
      clearTimeout(timeout);
      manager.off("event", handleEvent);
    };
    const fail = (errorCode) => {
      cleanup();
      reject(new ContractError(errorCode));
    };
    const handleEvent = (event) => {
      if (event.conversationId !== conversationId) {
        return;
      }
      if (event.type === "agent_message_delta") {
        output += event.delta;
        onDelta?.(event.delta);
      } else if (event.type === "turn_completed") {
        cleanup();
        resolve(output);
      } else if (event.type === "error" || event.type === "process_exited") {
        reporter?.onFailure?.(
          name,
          event.errorCategory ?? event.errorCode ?? "unknown",
          event.httpStatusCode ?? null,
        );
        fail("CONTRACT_CODEX_TURN_FAILED");
      }
    };
    manager.on("event", handleEvent);
    timeout = setTimeout(() => fail("CONTRACT_CODEX_TURN_TIMEOUT"), timeoutMs);
    manager
      .send(conversationId, prompt)
      .catch(() => fail("CONTRACT_CODEX_SEND_FAILED"));
  });
}

function requireMarker(output, marker, errorCode) {
  if (!output.includes(marker)) {
    throw new ContractError(errorCode);
  }
}

async function requireMissing(filePath, errorCode) {
  try {
    await access(filePath);
    throw new ContractError(errorCode);
  } catch (error) {
    if (error instanceof ContractError) {
      throw error;
    }
    if (error?.code !== "ENOENT") {
      throw new ContractError(errorCode);
    }
  }
}

async function requireContent(filePath, expected, errorCode) {
  try {
    if ((await readFile(filePath, "utf8")) !== expected) {
      throw new ContractError(errorCode);
    }
  } catch (error) {
    throw error instanceof ContractError ? error : new ContractError(errorCode);
  }
}

export async function runCapabilityContracts({
  manager,
  conversationId,
  project,
  projectEnvironment,
  paperQuery,
  webQuery,
  reporter = null,
}) {
  const createMarker = path.join(project.path, "contract-created.txt");
  const modifyMarker = path.join(project.path, "contract-modified.txt");
  await requireMissing(createMarker, "CONTRACT_PROJECT_NOT_CLEAN");
  await requireMissing(modifyMarker, "CONTRACT_PROJECT_NOT_CLEAN");

  const results = [];
  const executeTurn = async (name, prompt) => {
    reporter?.onTurnStart?.(name);
    const output = await runTurn(
      manager,
      conversationId,
      prompt,
      120000,
      (delta) => reporter?.onDelta?.(name, delta),
      reporter,
      name,
    );
    reporter?.onTurnComplete?.(name);
    return output;
  };
  try {
    await manager.open({ conversationId, project, projectEnvironment });
    reporter?.onConversationReady?.();

    const paperOutput = await executeTurn(
      "paper_search",
      `Use the local ScholarAIO paper library to search for: ${paperQuery}. ` +
        "Return a concise result beginning with CONTRACT_PAPER_RESULT.",
    );
    requireMarker(
      paperOutput,
      "CONTRACT_PAPER_RESULT",
      "CONTRACT_PAPER_RESULT_MISSING",
    );
    results.push("paper_search");
    reporter?.onValidation?.("paper_search");

    const webOutput = await executeTurn(
      "web_search",
      `Search the public web for: ${webQuery}. ` +
        "Return at least one source URL and begin with CONTRACT_WEB_RESULT.",
    );
    requireMarker(
      webOutput,
      "CONTRACT_WEB_RESULT",
      "CONTRACT_WEB_RESULT_MISSING",
    );
    results.push("web_search");
    reporter?.onValidation?.("web_search");

    await executeTurn(
      "project_file_create",
      "Create contract-created.txt in the current project with exactly: created-by-contract\\n",
    );
    await requireContent(
      createMarker,
      "created-by-contract\n",
      "CONTRACT_FILE_CREATE_FAILED",
    );
    reporter?.onValidation?.("project_file_create");

    await executeTurn(
      "project_file_modify",
      "Rename contract-created.txt to contract-modified.txt and replace its content with exactly: modified-by-contract\\n",
    );
    await requireMissing(createMarker, "CONTRACT_FILE_MODIFY_FAILED");
    await requireContent(
      modifyMarker,
      "modified-by-contract\n",
      "CONTRACT_FILE_MODIFY_FAILED",
    );
    reporter?.onValidation?.("project_file_modify");

    await executeTurn(
      "project_file_delete",
      "Delete contract-modified.txt from the current project.",
    );
    await requireMissing(modifyMarker, "CONTRACT_FILE_DELETE_FAILED");
    reporter?.onValidation?.("project_file_delete");
    results.push("project_file_create_modify_delete");
    return Object.freeze(results);
  } finally {
    await manager
      .close(conversationId)
      .catch((error) => recordCleanupFailure("contract.codex.close", error));
    await rm(createMarker, { force: true }).catch((error) =>
      recordCleanupFailure("contract.codex.remove_create_marker", error),
    );
    await rm(modifyMarker, { force: true }).catch((error) =>
      recordCleanupFailure("contract.codex.remove_modify_marker", error),
    );
  }
}
