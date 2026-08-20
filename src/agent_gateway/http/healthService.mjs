import { access } from "node:fs/promises";
import { constants } from "node:fs";
import net from "node:net";
import path from "node:path";

const DATABASE_TIMEOUT_MS = 2000;

function databaseReachable({ host, port }, timeoutMs = DATABASE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (reachable) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(reachable);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function runtimePathsReady(paths) {
  const scholarAioData = path.join(paths.scholarAioRoot, "data");
  const scholarAioPapers = path.join(scholarAioData, "libraries", "papers");
  const scholarAioProjects = path.join(paths.scholarAioRoot, "projects");

  try {
    await Promise.all([
      access(paths.codexBin, constants.R_OK | constants.X_OK),
      access(paths.codexHome, constants.R_OK | constants.W_OK | constants.X_OK),
      access(paths.scholarAioRoot, constants.R_OK | constants.X_OK),
      access(scholarAioData, constants.R_OK | constants.W_OK | constants.X_OK),
      access(scholarAioPapers, constants.R_OK | constants.X_OK),
      access(
        scholarAioProjects,
        constants.R_OK | constants.W_OK | constants.X_OK,
      ),
      access(paths.scholarAioConfig, constants.R_OK),
    ]);
    return true;
  } catch {
    return false;
  }
}

export function createHealthService(config, options = {}) {
  const checkDatabase = options.checkDatabase ?? databaseReachable;
  const checkRuntimePaths = options.checkRuntimePaths ?? runtimePathsReady;

  return Object.freeze({
    liveness() {
      return Object.freeze({ status: "ok" });
    },
    async readiness() {
      const [databaseReady, runtimeReady] = await Promise.all([
        checkDatabase(config.database),
        checkRuntimePaths(config.paths),
      ]);
      const errorCodes = [];
      if (!databaseReady) {
        errorCodes.push("DATABASE_UNREACHABLE");
      }
      if (!runtimeReady) {
        errorCodes.push("RUNTIME_PATHS_UNAVAILABLE");
      }
      return Object.freeze({
        status: errorCodes.length === 0 ? "ready" : "not_ready",
        checks: Object.freeze({
          configuration: "ok",
          database: databaseReady ? "ok" : "failed",
          runtimePaths: runtimeReady ? "ok" : "failed",
        }),
        errorCodes: Object.freeze(errorCodes),
      });
    },
  });
}
