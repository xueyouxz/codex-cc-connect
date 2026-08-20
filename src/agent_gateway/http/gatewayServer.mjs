import http from "node:http";
import { errorCodeOf } from "../errors/errorCodes.mjs";

const JSON_HEADERS = {
  "cache-control": "no-store",
  "content-type": "application/json; charset=utf-8",
};

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, JSON_HEADERS);
  response.end(`${JSON.stringify(body)}\n`);
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 65536) {
      throw Object.assign(new Error("REQUEST_BODY_TOO_LARGE"), {
        errorCode: "REQUEST_BODY_TOO_LARGE",
      });
    }
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("REQUEST_JSON_INVALID"), {
      errorCode: "REQUEST_JSON_INVALID",
    });
  }
}

export function createRequestHandler({
  healthService,
  versionService,
  metricsService = null,
  testIngress = null,
}) {
  return async (request, response) => {
    const url = new URL(request.url, "http://gateway.local");
    if (request.method === "GET" && url.pathname === "/health/live") {
      sendJson(response, 200, healthService.liveness());
      return;
    }

    if (request.method === "GET" && url.pathname === "/health/ready") {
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

    if (request.method === "GET" && url.pathname === "/version") {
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

    if (
      metricsService &&
      request.method === "GET" &&
      url.pathname === "/metrics"
    ) {
      try {
        sendJson(response, 200, await metricsService.snapshot());
      } catch {
        sendJson(response, 503, {
          status: "unavailable",
          errorCode: "METRICS_SNAPSHOT_FAILED",
        });
      }
      return;
    }

    if (
      testIngress &&
      request.method === "POST" &&
      url.pathname === "/test/inbound"
    ) {
      try {
        const result = await testIngress.submit(await readJson(request));
        sendJson(response, 202, result);
      } catch (error) {
        sendJson(response, 400, {
          status: "rejected",
          errorCode: errorCodeOf(error, "TEST_INBOUND_FAILED"),
        });
      }
      return;
    }

    if (
      testIngress &&
      request.method === "POST" &&
      url.pathname === "/test/cancel"
    ) {
      try {
        const canceled = await testIngress.cancel(await readJson(request));
        sendJson(response, canceled ? 200 : 404, { canceled });
      } catch (error) {
        sendJson(response, 400, {
          canceled: false,
          errorCode: errorCodeOf(error, "TEST_CANCEL_FAILED"),
        });
      }
      return;
    }

    if (
      testIngress &&
      request.method === "GET" &&
      url.pathname === "/test/deliveries"
    ) {
      try {
        sendJson(response, 200, {
          messages: testIngress.deliveries(url.searchParams.get("userKey")),
        });
      } catch (error) {
        sendJson(response, 400, {
          messages: [],
          errorCode: errorCodeOf(error, "TEST_DELIVERIES_FAILED"),
        });
      }
      return;
    }

    if (
      testIngress &&
      request.method === "GET" &&
      url.pathname === "/test/state"
    ) {
      try {
        sendJson(
          response,
          200,
          await testIngress.state(url.searchParams.get("userKey")),
        );
      } catch (error) {
        sendJson(response, 400, {
          errorCode: errorCodeOf(error, "TEST_STATE_FAILED"),
        });
      }
      return;
    }

    if (
      testIngress &&
      request.method === "POST" &&
      url.pathname === "/test/project-access"
    ) {
      try {
        sendJson(
          response,
          200,
          await testIngress.projectAccess(await readJson(request)),
        );
      } catch (error) {
        sendJson(response, 400, {
          available: false,
          errorCode: errorCodeOf(error, "TEST_PROJECT_ACCESS_FAILED"),
        });
      }
      return;
    }

    if (
      testIngress &&
      request.method === "POST" &&
      url.pathname === "/test/fail-deliveries"
    ) {
      try {
        sendJson(
          response,
          200,
          testIngress.failDeliveries(await readJson(request)),
        );
      } catch (error) {
        sendJson(response, 400, {
          configured: false,
          errorCode: errorCodeOf(error, "TEST_FAIL_DELIVERIES_FAILED"),
        });
      }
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
