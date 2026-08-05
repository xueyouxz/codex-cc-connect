import http from "node:http";

const JSON_HEADERS = {
  "cache-control": "no-store",
  "content-type": "application/json; charset=utf-8",
};

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, JSON_HEADERS);
  response.end(`${JSON.stringify(body)}\n`);
}

export function createRequestHandler({ healthService, versionService }) {
  return async (request, response) => {
    if (request.method === "GET" && request.url === "/health/live") {
      sendJson(response, 200, healthService.liveness());
      return;
    }

    if (request.method === "GET" && request.url === "/health/ready") {
      try {
        const readiness = await healthService.readiness();
        sendJson(response, readiness.status === "ready" ? 200 : 503, readiness);
      } catch {
        sendJson(response, 503, {
          status: "not_ready",
          checks: {
            configuration: "ok",
            database: "unknown",
            runtimePaths: "unknown",
          },
          errorCodes: ["HEALTH_CHECK_FAILED"],
        });
      }
      return;
    }

    if (request.method === "GET" && request.url === "/version") {
      const databaseRevision = versionService
        ? await versionService.databaseRevision()
        : "unavailable";
      sendJson(response, 200, {
        service: "agent-gateway",
        version: "0.1.0",
        node: process.version,
        databaseRevision,
      });
      return;
    }

    sendJson(response, 404, {
      status: "not_found",
      errorCode: "ROUTE_NOT_FOUND",
    });
  };
}

export function createGatewayServer(options) {
  return http.createServer(createRequestHandler(options));
}
