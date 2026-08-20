import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import readline from "node:readline";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export class CodexSpawnError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "CodexSpawnError";
    this.errorCode = errorCode;
  }
}

export function spawnCodexTransport({
  codexBin,
  cwd,
  environment,
  codexArguments = [],
}) {
  const child = spawn(codexBin, [...codexArguments, "app-server"], {
    cwd,
    env: environment,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const events = new EventEmitter();
  const output = readline.createInterface({ input: child.stdout });
  output.on("line", (line) => events.emit("line", line));
  child.stderr.resume();
  child.once("error", () =>
    events.emit("exit", { errorCode: "CODEX_SPAWN_FAILED" }),
  );
  child.once("exit", (code, signal) =>
    events.emit("exit", {
      errorCode: code === 0 ? null : "CODEX_PROCESS_EXITED",
      exitCode: Number.isInteger(code) ? code : null,
      signal: signal ?? null,
    }),
  );

  return Object.freeze({
    writeLine(line) {
      child.stdin.write(`${line}\n`);
    },
    onLine(listener) {
      events.on("line", listener);
    },
    onExit(listener) {
      events.on("exit", listener);
    },
    close() {
      return new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve();
          return;
        }
        const forceTimer = setTimeout(() => child.kill("SIGKILL"), 3000);
        child.once("exit", () => {
          clearTimeout(forceTimer);
          resolve();
        });
        child.kill("SIGTERM");
      });
    },
  });
}

export async function resolveCodexVersion(codexBin) {
  try {
    const { stdout } = await execFileAsync(codexBin, ["--version"], {
      timeout: 5000,
      encoding: "utf8",
    });
    const version = stdout.trim();
    if (!/^codex-cli \d+\.\d+\.\d+$/.test(version)) {
      throw new CodexSpawnError("CODEX_VERSION_INVALID");
    }
    return version;
  } catch (error) {
    throw error instanceof CodexSpawnError
      ? error
      : new CodexSpawnError("CODEX_VERSION_UNAVAILABLE");
  }
}
