import { readFile } from "node:fs/promises";
import path from "node:path";

export class CodexConfigError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "CodexConfigError";
    this.errorCode = errorCode;
  }
}

export function validateCodexModel(value) {
  const model = value?.trim();
  if (!model || model === "replace-me" || !/^[A-Za-z0-9._-]+$/.test(model)) {
    throw new CodexConfigError("CODEX_MODEL_INVALID");
  }
  return model;
}

export async function loadConfiguredCodexModel(codexHome) {
  if (!codexHome || !path.isAbsolute(codexHome)) {
    throw new CodexConfigError("CODEX_HOME_INVALID");
  }
  let content;
  try {
    content = await readFile(path.join(codexHome, "config.toml"), "utf8");
  } catch {
    throw new CodexConfigError("CODEX_CONFIG_UNAVAILABLE");
  }
  const matches = [...content.matchAll(/^model\s*=\s*"([^"]+)"\s*$/gm)];
  if (matches.length !== 1) {
    throw new CodexConfigError("CODEX_MODEL_INVALID");
  }
  return validateCodexModel(matches[0][1]);
}

export function codexModelArguments(model) {
  return Object.freeze([
    "-c",
    `model=${JSON.stringify(validateCodexModel(model))}`,
  ]);
}
