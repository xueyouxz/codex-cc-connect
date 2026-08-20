import { loadConfig } from "./config.mjs";
import { createHealthService } from "./http/healthService.mjs";
import { MigrationRunner } from "./persistence/migrator.mjs";
import { PgDatabase } from "./persistence/pgDatabase.mjs";
import { createGatewayRuntime } from "./runtime.mjs";
import { createGatewayServer } from "./http/gatewayServer.mjs";
import { errorCodeOf, recordCleanupFailure } from "./errors/errorCodes.mjs";
import { pathToFileURL } from "node:url";

function logEvent(event, fields = {}) {
  process.stdout.write(`${JSON.stringify({ event, ...fields })}\n`);
}

async function main() {
  const config = loadConfig();
  let database = null;
  let runtime = null;
  try {
    database = new PgDatabase(config.database);
    const migration = await new MigrationRunner(database).migrate();
    if (!(await database.verifyReadWrite())) {
      throw Object.assign(new Error("DATABASE_READ_WRITE_CHECK_FAILED"), {
        errorCode: "DATABASE_READ_WRITE_CHECK_FAILED",
      });
    }
    const healthService = createHealthService(config, {
      checkDatabase: () => database.checkReady(),
    });
    runtime = await createGatewayRuntime({
      config,
      database,
      testComponents: await loadTestComponents(config),
    });
    await runtime.start();
    const server = createGatewayServer({
      healthService,
      versionService: {
        databaseRevision: () => database.schemaRevision(),
      },
      metricsService: runtime.metrics,
      testIngress: runtime.testIngress,
    });

    server.listen(config.healthPort, "0.0.0.0", () => {
      logEvent("gateway_started", {
        healthPort: config.healthPort,
        feishuConnectionEnabled: config.feishu.connectionEnabled,
        databaseRevision: migration.revision,
      });
    });

    const shutdown = (signal) => {
      logEvent("gateway_stopping", { signal });
      server.close(async () => {
        await runtime
          .close()
          .catch((error) =>
            recordCleanupFailure("gateway.shutdown.runtime", error),
          );
        await database
          .close()
          .catch((error) =>
            recordCleanupFailure("gateway.shutdown.database", error),
          );
        logEvent("gateway_stopped");
        process.exit(0);
      });
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch (error) {
    await runtime
      ?.close()
      .catch((cleanupError) =>
        recordCleanupFailure("gateway.start_failure.runtime", cleanupError),
      );
    await database
      ?.close()
      .catch((cleanupError) =>
        recordCleanupFailure("gateway.start_failure.database", cleanupError),
      );
    throw error;
  }
}

async function loadTestComponents(config) {
  if (!config.testIngressEnabled) {
    return null;
  }
  const modulePath = process.env.TEST_COMPONENTS_MODULE;
  if (!modulePath) {
    throw Object.assign(new Error("CONFIG_TEST_COMPONENTS_MISSING"), {
      errorCode: "CONFIG_TEST_COMPONENTS_MISSING",
    });
  }
  return import(pathToFileURL(modulePath).href);
}

main().catch((error) => {
  const errorCode = errorCodeOf(error, "GATEWAY_START_FAILED");
  process.stderr.write(
    `${JSON.stringify({ event: "gateway_start_failed", errorCode })}\n`,
  );
  process.exit(1);
});
