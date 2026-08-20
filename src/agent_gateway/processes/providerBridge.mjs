import http from "node:http";
import https from "node:https";

const LOOPBACK_HOST = "127.0.0.1";
const MAX_ERROR_BODY_BYTES = 64 * 1024;
const MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024;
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

function safeDiagnosticToken(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]+$/.test(value)
    ? value
    : "none";
}

function providerErrorFields(chunks) {
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const error = parsed?.error ?? parsed;
    return Object.freeze({
      type: safeDiagnosticToken(error?.type),
      code: safeDiagnosticToken(error?.code),
    });
  } catch {
    return Object.freeze({ type: "none", code: "none" });
  }
}

function serializedBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value));
  } catch {
    return 0;
  }
}

function providerRequestShape(chunks, totalBytes, truncated) {
  const fallback = Object.freeze({
    requestBytes: totalBytes,
    requestParsed: false,
    requestTruncated: truncated,
  });
  if (truncated) return fallback;
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return Object.freeze({
      requestBytes: totalBytes,
      requestParsed: true,
      requestTruncated: false,
      model: safeDiagnosticToken(parsed?.model),
      stream: parsed?.stream === true,
      toolCount: Array.isArray(parsed?.tools) ? parsed.tools.length : 0,
      inputItemCount: Array.isArray(parsed?.input) ? parsed.input.length : 1,
      instructionsBytes:
        typeof parsed?.instructions === "string"
          ? Buffer.byteLength(parsed.instructions)
          : 0,
      inputBytes: serializedBytes(parsed?.input),
      includeCount: Array.isArray(parsed?.include) ? parsed.include.length : 0,
      reasoningEffort: safeDiagnosticToken(parsed?.reasoning?.effort),
      reasoningSummary: safeDiagnosticToken(parsed?.reasoning?.summary),
      store: parsed?.store === true,
      parallelToolCalls: parsed?.parallel_tool_calls === true,
      previousResponseIdPresent:
        typeof parsed?.previous_response_id === "string",
      promptCacheKeyPresent: typeof parsed?.prompt_cache_key === "string",
    });
  } catch {
    return fallback;
  }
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
    const requestChunks = [];
    let requestBytes = 0;
    let requestCapturedBytes = 0;
    let requestTruncated = false;
    request.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      requestBytes += buffer.length;
      if (requestTruncated) return;
      const remainingBytes = MAX_REQUEST_BODY_BYTES - requestCapturedBytes;
      if (buffer.length > remainingBytes) {
        if (remainingBytes > 0) {
          requestChunks.push(buffer.subarray(0, remainingBytes));
          requestCapturedBytes += remainingBytes;
        }
        requestTruncated = true;
        return;
      }
      requestChunks.push(buffer);
      requestCapturedBytes += buffer.length;
    });
    request.once("end", () =>
      report(
        "request_shape",
        providerRequestShape(requestChunks, requestBytes, requestTruncated),
      ),
    );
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
        const status = upstreamResponse.statusCode ?? 502;
        report("upstream_response", {
          status,
        });
        upstreamResponse.once("aborted", () =>
          report("upstream_response_aborted", {
            status,
          }),
        );
        upstreamResponse.once("error", (error) =>
          report("upstream_response_error", {
            code: error?.code ?? "unknown",
          }),
        );
        if (status >= 400) {
          const errorChunks = [];
          let capturedBytes = 0;
          upstreamResponse.on("data", (chunk) => {
            if (capturedBytes >= MAX_ERROR_BODY_BYTES) return;
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const remainingBytes = MAX_ERROR_BODY_BYTES - capturedBytes;
            const captured = buffer.subarray(0, remainingBytes);
            errorChunks.push(captured);
            capturedBytes += captured.length;
          });
          upstreamResponse.once("end", () =>
            report("upstream_error", providerErrorFields(errorChunks)),
          );
        }
        response.writeHead(status, sanitizedHeaders(upstreamResponse.headers));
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
    lastResponseStatus: 0,
    lastErrorType: "none",
    lastErrorCode: "none",
    lastRequestBytes: 0,
    lastRequestParsed: false,
    lastRequestTruncated: false,
    lastRequestModel: "none",
    lastRequestStream: false,
    lastRequestToolCount: 0,
    lastRequestInputItemCount: 0,
    lastRequestInstructionsBytes: 0,
    lastRequestInputBytes: 0,
    lastRequestIncludeCount: 0,
    lastRequestReasoningEffort: "none",
    lastRequestReasoningSummary: "none",
    lastRequestStore: false,
    lastRequestParallelToolCalls: false,
    lastRequestPreviousResponseIdPresent: false,
    lastRequestPromptCacheKeyPresent: false,
  };
  const diagnostics = diagnosticReporter(config.diagnostics);
  const report = (event, fields) => {
    if (event === "request_forwarded") counters.requests += 1;
    if (event === "upstream_request_error") counters.requestErrors += 1;
    if (event === "upstream_response_aborted") counters.responseAborts += 1;
    if (event === "upstream_response") {
      const status = Number(fields.status);
      counters.lastResponseStatus = status;
      if (status < 400) {
        counters.lastErrorType = "none";
        counters.lastErrorCode = "none";
      }
      if (status >= 500) counters.responses5xx += 1;
      else if (status >= 400) counters.responses4xx += 1;
      else if (status >= 200) counters.responses2xx += 1;
    }
    if (event === "upstream_error") {
      counters.lastErrorType = safeDiagnosticToken(fields.type);
      counters.lastErrorCode = safeDiagnosticToken(fields.code);
    }
    if (event === "request_shape") {
      counters.lastRequestBytes = Number(fields.requestBytes) || 0;
      counters.lastRequestParsed = fields.requestParsed === true;
      counters.lastRequestTruncated = fields.requestTruncated === true;
      counters.lastRequestModel = safeDiagnosticToken(fields.model);
      counters.lastRequestStream = fields.stream === true;
      counters.lastRequestToolCount = Number(fields.toolCount) || 0;
      counters.lastRequestInputItemCount = Number(fields.inputItemCount) || 0;
      counters.lastRequestInstructionsBytes =
        Number(fields.instructionsBytes) || 0;
      counters.lastRequestInputBytes = Number(fields.inputBytes) || 0;
      counters.lastRequestIncludeCount = Number(fields.includeCount) || 0;
      counters.lastRequestReasoningEffort = safeDiagnosticToken(
        fields.reasoningEffort,
      );
      counters.lastRequestReasoningSummary = safeDiagnosticToken(
        fields.reasoningSummary,
      );
      counters.lastRequestStore = fields.store === true;
      counters.lastRequestParallelToolCalls = fields.parallelToolCalls === true;
      counters.lastRequestPreviousResponseIdPresent =
        fields.previousResponseIdPresent === true;
      counters.lastRequestPromptCacheKeyPresent =
        fields.promptCacheKeyPresent === true;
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
  const port =
    typeof address === "object" && address ? address.port : config.port;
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
