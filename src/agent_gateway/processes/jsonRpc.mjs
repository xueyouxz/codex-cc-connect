import { EventEmitter } from "node:events";

export class JsonRpcError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "JsonRpcError";
    this.errorCode = errorCode;
  }
}

export class JsonRpcClient extends EventEmitter {
  constructor(transport) {
    super();
    this.transport = transport;
    this.nextRequestId = 1;
    this.pending = new Map();
    transport.onLine((line) => this.handleLine(line));
    transport.onExit((exit) => this.handleExit(exit));
  }

  request(method, params = {}) {
    const id = this.nextRequestId;
    this.nextRequestId += 1;
    this.transport.writeLine(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  notify(method, params = {}) {
    this.transport.writeLine(JSON.stringify({ method, params }));
  }

  handleLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.emit("protocol_error", {
        type: "protocol_error",
        errorCode: "CODEX_JSON_INVALID",
      });
      return;
    }

    if (
      Object.hasOwn(message, "id") &&
      (Object.hasOwn(message, "result") || Object.hasOwn(message, "error"))
    ) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        return;
      }
      this.pending.delete(message.id);
      if (message.error) {
        pending.reject(new JsonRpcError("CODEX_REQUEST_FAILED"));
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (Object.hasOwn(message, "id") && message.method) {
      this.emit("server_request", message);
      return;
    }

    if (message.method) {
      this.emit("notification", message);
    }
  }

  respond(id, result) {
    this.transport.writeLine(JSON.stringify({ id, result }));
  }

  handleExit(exit) {
    for (const pending of this.pending.values()) {
      pending.reject(new JsonRpcError("CODEX_PROCESS_EXITED"));
    }
    this.pending.clear();
    this.emit("exit", exit);
  }

  close() {
    return this.transport.close();
  }
}
