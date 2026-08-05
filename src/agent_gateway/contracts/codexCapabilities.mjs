import { access, readFile, rm } from "node:fs/promises";
import path from "node:path";

export class ContractError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "ContractError";
    this.errorCode = errorCode;
  }
}

export function runTurn(manager, conversationId, prompt, timeoutMs = 120000) {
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
      } else if (event.type === "turn_completed") {
        cleanup();
        resolve(output);
      } else if (event.type === "error" || event.type === "process_exited") {
        fail("CONTRACT_CODEX_TURN_FAILED");
      }
    };
    manager.on("event", handleEvent);
    timeout = setTimeout(() => fail("CONTRACT_CODEX_TURN_TIMEOUT"), timeoutMs);
    manager.send(conversationId, prompt).catch(() =>
      fail("CONTRACT_CODEX_SEND_FAILED"),
    );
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
}) {
  const createMarker = path.join(project.path, "contract-created.txt");
  const modifyMarker = path.join(project.path, "contract-modified.txt");
  await requireMissing(createMarker, "CONTRACT_PROJECT_NOT_CLEAN");
  await requireMissing(modifyMarker, "CONTRACT_PROJECT_NOT_CLEAN");

  const results = [];
  try {
    await manager.open({ conversationId, project, projectEnvironment });

    const paperOutput = await runTurn(
      manager,
      conversationId,
      `Use the local ScholarAIO paper library to search for: ${paperQuery}. ` +
        "Return a concise result beginning with CONTRACT_PAPER_RESULT.",
    );
    requireMarker(
      paperOutput,
      "CONTRACT_PAPER_RESULT",
      "CONTRACT_PAPER_RESULT_MISSING",
    );
    results.push("paper_search");

    const webOutput = await runTurn(
      manager,
      conversationId,
      `Search the public web for: ${webQuery}. ` +
        "Return at least one source URL and begin with CONTRACT_WEB_RESULT.",
    );
    requireMarker(
      webOutput,
      "CONTRACT_WEB_RESULT",
      "CONTRACT_WEB_RESULT_MISSING",
    );
    results.push("web_search");

    await runTurn(
      manager,
      conversationId,
      "Create contract-created.txt in the current project with exactly: created-by-contract\\n",
    );
    await requireContent(
      createMarker,
      "created-by-contract\n",
      "CONTRACT_FILE_CREATE_FAILED",
    );

    await runTurn(
      manager,
      conversationId,
      "Rename contract-created.txt to contract-modified.txt and replace its content with exactly: modified-by-contract\\n",
    );
    await requireMissing(createMarker, "CONTRACT_FILE_MODIFY_FAILED");
    await requireContent(
      modifyMarker,
      "modified-by-contract\n",
      "CONTRACT_FILE_MODIFY_FAILED",
    );

    await runTurn(
      manager,
      conversationId,
      "Delete contract-modified.txt from the current project.",
    );
    await requireMissing(modifyMarker, "CONTRACT_FILE_DELETE_FAILED");
    results.push("project_file_create_modify_delete");
    return Object.freeze(results);
  } finally {
    await manager.close(conversationId).catch(() => undefined);
    await rm(createMarker, { force: true }).catch(() => undefined);
    await rm(modifyMarker, { force: true }).catch(() => undefined);
  }
}
