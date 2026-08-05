import { loadConfig } from "./config.mjs";
import { createHealthService } from "./health.mjs";
import { createGatewayServer } from "./server.mjs";

function logEvent(event, fields = {}) {
  process.stdout.write(`${JSON.stringify({ event, ...fields })}\n`);
}

try {
  const config = loadConfig();
  const healthService = createHealthService(config);
  const server = createGatewayServer({ healthService });

  server.listen(config.healthPort, "0.0.0.0", () => {
    logEvent("gateway_started", {
      healthPort: config.healthPort,
      feishuConnectionEnabled: false,
    });
  });

  const shutdown = (signal) => {
    logEvent("gateway_stopping", { signal });
    server.close(() => {
      logEvent("gateway_stopped");
      process.exit(0);
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (error) {
  const errorCode = error?.errorCode ?? "GATEWAY_START_FAILED";
  process.stderr.write(
    `${JSON.stringify({ event: "gateway_start_failed", errorCode })}\n`,
  );
  process.exit(1);
}
