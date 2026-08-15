import http from "node:http";
import https from "node:https";

const LOOPBACK_HOST = "127.0.0.1";
const HOP_BY_HOP_HEADERS = Object.freeze([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export class ProviderBridgeError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "ProviderBridgeError";
    this.errorCode = errorCode;
  }
}

function parsePort(rawValue) {
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isSafeInteger(value) || value <= 0 || value > 65535) {
    throw new ProviderBridgeError("PROVIDER_BRIDGE_PORT_INVALID");
  }
  return value;
}

function parseUpstream(rawValue) {
  let upstream;
  try {
    upstream = new URL(rawValue);
  } catch {
    throw new ProviderBridgeError("PROVIDER_BRIDGE_UPSTREAM_INVALID");
  }
  if (
    upstream.protocol !== "https:" ||
    upstream.username ||
    upstream.password ||
    upstream.search ||
    upstream.hash
  ) {
    throw new ProviderBridgeError("PROVIDER_BRIDGE_UPSTREAM_INVALID");
  }
  upstream.pathname = upstream.pathname.replace(/\/+$/, "");
  return upstream;
}

export function loadProviderBridgeConfig(environment = process.env) {
  const enabled = environment.CODEX_PROVIDER_BRIDGE_ENABLED ?? "false";
  if (enabled === "false") {
    return null;
  }
  if (enabled !== "true") {
    throw new ProviderBridgeError("PROVIDER_BRIDGE_ENABLED_INVALID");
  }
  const providerId = environment.CODEX_PROVIDER_ID?.trim();
  if (!providerId || !/^[a-z][a-z0-9_-]*$/.test(providerId)) {
    throw new ProviderBridgeError("PROVIDER_BRIDGE_PROVIDER_ID_INVALID");
  }
  const upstreamValue = environment.CODEX_PROVIDER_UPSTREAM_URL?.trim();
  if (!upstreamValue) {
    throw new ProviderBridgeError("PROVIDER_BRIDGE_UPSTREAM_MISSING");
  }
  return Object.freeze({
    providerId,
    upstream: parseUpstream(upstreamValue),
    port: parsePort(environment.CODEX_PROVIDER_BRIDGE_PORT ?? "18081"),
    diagnostics: environment.CODEX_PROVIDER_BRIDGE_DIAGNOSTICS === "true",
  });
}

function sanitizedHeaders(headers) {
  const result = { ...headers };
  for (const name of HOP_BY_HOP_HEADERS) {
    delete result[name];
  }
  return result;
}

function matchesUpstreamPath(pathname, upstreamPath) {
  return pathname === upstreamPath || pathname.startsWith(`${upstreamPath}/`);
}

function diagnosticReporter(enabled, output = process.stderr) {
  if (!enabled) {
    return () => {};
  }
  return (event, fields = {}) => {
    const serialized = Object.entries(fields)
      .map(([key, value]) => `${key}=${value ?? "none"}`)
      .join(" ");
    output.write(
      `DIAGNOSTIC provider_bridge event=${event}${serialized ? ` ${serialized}` : ""}\n`,
    );
  };
}

export function createProviderBridgeHandler(
  config,
  requestHttps = https.request,
  report = diagnosticReporter(config.diagnostics),
) {
  return (request, response) => {
    const target = new URL(request.url ?? "/", config.upstream.origin);
    if (!matchesUpstreamPath(target.pathname, config.upstream.pathname)) {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    const upstreamRequest = requestHttps(
      {
        hostname: config.upstream.hostname,
        port: config.upstream.port || 443,
        servername: config.upstream.hostname,
        method: request.method,
        path: `${target.pathname}${target.search}`,
        headers: {
          ...sanitizedHeaders(request.headers),
          host: config.upstream.host,
        },
      },
      (upstreamResponse) => {
        report("upstream_response", {
          status: upstreamResponse.statusCode ?? 502,
        });
        upstreamResponse.once("aborted", () =>
          report("upstream_response_aborted", {
            status: upstreamResponse.statusCode ?? 502,
          }),
        );
        upstreamResponse.once("error", (error) =>
          report("upstream_response_error", {
            code: error?.code ?? "unknown",
          }),
        );
        response.writeHead(
          upstreamResponse.statusCode ?? 502,
          sanitizedHeaders(upstreamResponse.headers),
        );
        upstreamResponse.pipe(response);
      },
    );
    upstreamRequest.once("error", (error) => {
      report("upstream_request_error", {
        code: error?.code ?? "unknown",
      });
      if (!response.headersSent) {
        response.writeHead(502, { "content-type": "text/plain" });
      }
      response.end("upstream transport failure");
    });
    report("request_forwarded", { method: request.method ?? "unknown" });
    request.pipe(upstreamRequest);
  };
}

export function providerBridgeCodexArguments(providerId, baseUrl) {
  return Object.freeze([
    "--disable",
    "enable_request_compression",
    "-c",
    `model_providers.${providerId}.base_url=${JSON.stringify(baseUrl)}`,
  ]);
}

export async function startProviderBridge(config, options = {}) {
  if (!config) {
    return null;
  }
  const counters = {
    requests: 0,
    responses2xx: 0,
    responses4xx: 0,
    responses5xx: 0,
    requestErrors: 0,
    responseAborts: 0,
  };
  const diagnostics = diagnosticReporter(config.diagnostics);
  const report = (event, fields) => {
    if (event === "request_forwarded") counters.requests += 1;
    if (event === "upstream_request_error") counters.requestErrors += 1;
    if (event === "upstream_response_aborted") counters.responseAborts += 1;
    if (event === "upstream_response") {
      const status = Number(fields.status);
      if (status >= 500) counters.responses5xx += 1;
      else if (status >= 400) counters.responses4xx += 1;
      else if (status >= 200) counters.responses2xx += 1;
    }
    diagnostics(event, fields);
  };
  const server = http.createServer(
    createProviderBridgeHandler(config, options.requestHttps, report),
  );

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, LOOPBACK_HOST, resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  const baseUrl = `http://${LOOPBACK_HOST}:${port}${config.upstream.pathname}`;

  return Object.freeze({
    baseUrl,
    codexArguments: providerBridgeCodexArguments(config.providerId, baseUrl),
    metrics() {
      return Object.freeze({ enabled: true, ...counters });
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  });
}
