import { loadConfig } from "./config.mjs";
import { createHealthService } from "./health.mjs";
import { MigrationRunner } from "./persistence/migrator.mjs";
import { PostgresDatabase } from "./persistence/postgres.mjs";
import { createGatewayRuntime } from "./runtime.mjs";
import { createGatewayServer } from "./server.mjs";

function logEvent(event, fields = {}) {
  process.stdout.write(`${JSON.stringify({ event, ...fields })}\n`);
}

async function main() {
  const config = loadConfig();
  const database = new PostgresDatabase(config.database);
  const migration = await new MigrationRunner(database).migrate();
  if (!(await database.verifyReadWrite())) {
    throw Object.assign(new Error("DATABASE_READ_WRITE_CHECK_FAILED"), {
      errorCode: "DATABASE_READ_WRITE_CHECK_FAILED",
    });
  }
  const healthService = createHealthService(config, {
    checkDatabase: () => database.checkReady(),
  });
  const runtime = await createGatewayRuntime({ config, database });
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
      await runtime.close().catch(() => undefined);
      logEvent("gateway_stopped");
      process.exit(0);
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error) => {
  const errorCode = error?.errorCode ?? "GATEWAY_START_FAILED";
  process.stderr.write(
    `${JSON.stringify({ event: "gateway_start_failed", errorCode })}\n`,
  );
  process.exit(1);
});
