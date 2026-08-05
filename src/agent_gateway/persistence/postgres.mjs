import {
  createHash,
  createHmac,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import net from "node:net";

const PROTOCOL_VERSION = 196608;
const DEFAULT_TIMEOUT_MS = 5000;

export class PostgresError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "PostgresError";
    this.errorCode = errorCode;
  }
}

function int32(value) {
  const buffer = Buffer.allocUnsafe(4);
  buffer.writeInt32BE(value);
  return buffer;
}

function cstring(value) {
  return Buffer.from(`${value}\0`, "utf8");
}

function protocolMessage(type, body = Buffer.alloc(0)) {
  return Buffer.concat([Buffer.from(type), int32(body.length + 4), body]);
}

function parseErrorCode(body) {
  let offset = 0;
  let sqlState = "UNKNOWN";
  while (offset < body.length && body[offset] !== 0) {
    const fieldType = String.fromCharCode(body[offset]);
    offset += 1;
    const end = body.indexOf(0, offset);
    if (end === -1) {
      break;
    }
    if (fieldType === "C") {
      sqlState = body.toString("utf8", offset, end);
    }
    offset = end + 1;
  }
  return `POSTGRES_${sqlState}`;
}

class MessageReader {
  constructor(socket) {
    this.buffer = Buffer.alloc(0);
    this.messages = [];
    this.waiters = [];
    this.failure = null;
    socket.on("data", (chunk) => this.push(chunk));
    socket.on("error", () => this.fail(new PostgresError("POSTGRES_CONNECTION_ERROR")));
    socket.on("close", () => this.fail(new PostgresError("POSTGRES_CONNECTION_CLOSED")));
  }

  push(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 5) {
      const length = this.buffer.readInt32BE(1);
      if (length < 4) {
        this.fail(new PostgresError("POSTGRES_PROTOCOL_ERROR"));
        return;
      }
      const totalLength = length + 1;
      if (this.buffer.length < totalLength) {
        return;
      }
      const message = {
        type: String.fromCharCode(this.buffer[0]),
        body: this.buffer.subarray(5, totalLength),
      };
      this.buffer = this.buffer.subarray(totalLength);
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter.resolve(message);
      } else {
        this.messages.push(message);
      }
    }
  }

  fail(error) {
    if (this.failure) {
      return;
    }
    this.failure = error;
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(error);
    }
  }

  read() {
    if (this.messages.length > 0) {
      return Promise.resolve(this.messages.shift());
    }
    if (this.failure) {
      return Promise.reject(this.failure);
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }
}

function saslName(value) {
  return value.replaceAll("=", "=3D").replaceAll(",", "=2C");
}

function xorBuffers(left, right) {
  const output = Buffer.allocUnsafe(left.length);
  for (let index = 0; index < left.length; index += 1) {
    output[index] = left[index] ^ right[index];
  }
  return output;
}

function parseScramAttributes(value) {
  return Object.fromEntries(
    value.split(",").map((attribute) => [attribute[0], attribute.slice(2)]),
  );
}

export function createScramClient({ username, credential, nonce }) {
  const clientNonce = nonce ?? randomBytes(18).toString("base64");
  const clientFirstBare = `n=${saslName(username)},r=${clientNonce}`;
  let expectedServerSignature;

  return Object.freeze({
    clientFirstMessage: `n,,${clientFirstBare}`,
    continue(serverFirstMessage) {
      const attributes = parseScramAttributes(serverFirstMessage);
      if (!attributes.r?.startsWith(clientNonce) || !attributes.s || !attributes.i) {
        throw new PostgresError("POSTGRES_SCRAM_SERVER_FIRST_INVALID");
      }
      const iterations = Number.parseInt(attributes.i, 10);
      if (!Number.isSafeInteger(iterations) || iterations <= 0) {
        throw new PostgresError("POSTGRES_SCRAM_ITERATION_INVALID");
      }
      const clientFinalWithoutProof = `c=biws,r=${attributes.r}`;
      const authenticationMessage = [
        clientFirstBare,
        serverFirstMessage,
        clientFinalWithoutProof,
      ].join(",");
      const saltedPassword = pbkdf2Sync(
        credential,
        Buffer.from(attributes.s, "base64"),
        iterations,
        32,
        "sha256",
      );
      const clientKey = createHmac("sha256", saltedPassword)
        .update("Client Key")
        .digest();
      const storedKey = createHash("sha256").update(clientKey).digest();
      const clientSignature = createHmac("sha256", storedKey)
        .update(authenticationMessage)
        .digest();
      const clientProof = xorBuffers(clientKey, clientSignature).toString("base64");
      const serverKey = createHmac("sha256", saltedPassword)
        .update("Server Key")
        .digest();
      expectedServerSignature = createHmac("sha256", serverKey)
        .update(authenticationMessage)
        .digest();
      return `${clientFinalWithoutProof},p=${clientProof}`;
    },
    finish(serverFinalMessage) {
      const verifier = parseScramAttributes(serverFinalMessage).v;
      if (!verifier || !expectedServerSignature) {
        throw new PostgresError("POSTGRES_SCRAM_SERVER_FINAL_INVALID");
      }
      const receivedSignature = Buffer.from(verifier, "base64");
      if (
        receivedSignature.length !== expectedServerSignature.length ||
        !timingSafeEqual(receivedSignature, expectedServerSignature)
      ) {
        throw new PostgresError("POSTGRES_SCRAM_SIGNATURE_MISMATCH");
      }
    },
  });
}

export function createStartupPacket({ user, name }) {
  const body = Buffer.concat([
    int32(PROTOCOL_VERSION),
    cstring("user"),
    cstring(user),
    cstring("database"),
    cstring(name),
    cstring("application_name"),
    cstring("agent-gateway"),
    Buffer.from([0]),
  ]);
  return Buffer.concat([int32(body.length + 4), body]);
}

function connectSocket({ host, port }, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new PostgresError("POSTGRES_CONNECTION_TIMEOUT"));
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timeout);
      resolve(socket);
    });
    socket.once("error", () => {
      clearTimeout(timeout);
      reject(new PostgresError("POSTGRES_CONNECTION_ERROR"));
    });
  });
}

function writeMessage(socket, message) {
  return new Promise((resolve, reject) => {
    socket.write(message, (error) => {
      if (error) {
        reject(new PostgresError("POSTGRES_WRITE_ERROR"));
      } else {
        resolve();
      }
    });
  });
}

async function authenticate(socket, reader, config) {
  await writeMessage(socket, createStartupPacket(config));
  let scramClient;
  while (true) {
    const message = await reader.read();
    if (message.type === "E") {
      throw new PostgresError(parseErrorCode(message.body));
    }
    if (message.type === "R") {
      const authenticationType = message.body.readInt32BE(0);
      if (authenticationType === 0) {
        continue;
      }
      if (authenticationType === 10) {
        const mechanisms = message.body.subarray(4).toString("utf8");
        if (!mechanisms.split("\0").includes("SCRAM-SHA-256")) {
          throw new PostgresError("POSTGRES_AUTH_METHOD_UNSUPPORTED");
        }
        scramClient = createScramClient({
          username: config.user,
          credential: config.credential,
        });
        const firstMessage = Buffer.from(scramClient.clientFirstMessage);
        await writeMessage(
          socket,
          protocolMessage(
            "p",
            Buffer.concat([
              cstring("SCRAM-SHA-256"),
              int32(firstMessage.length),
              firstMessage,
            ]),
          ),
        );
        continue;
      }
      if (authenticationType === 11 && scramClient) {
        const response = scramClient.continue(message.body.subarray(4).toString("utf8"));
        await writeMessage(socket, protocolMessage("p", Buffer.from(response)));
        continue;
      }
      if (authenticationType === 12 && scramClient) {
        scramClient.finish(message.body.subarray(4).toString("utf8"));
        continue;
      }
      throw new PostgresError("POSTGRES_AUTH_METHOD_UNSUPPORTED");
    }
    if (message.type === "Z") {
      return;
    }
  }
}

function quoteLiteral(value) {
  if (value === null || value === undefined) {
    return "NULL";
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (typeof value === "number" || typeof value === "bigint") {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new PostgresError("POSTGRES_PARAMETER_INVALID");
    }
    return String(value);
  }
  if (value instanceof Date) {
    return `'${value.toISOString()}'`;
  }
  if (Buffer.isBuffer(value)) {
    return `decode('${value.toString("hex")}', 'hex')`;
  }
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (text.includes("\0")) {
    throw new PostgresError("POSTGRES_PARAMETER_INVALID");
  }
  return `'${text.replaceAll("'", "''")}'`;
}

export function formatSql(sql, parameters = []) {
  return sql.replace(/\$(\d+)/g, (_, rawIndex) => {
    const index = Number.parseInt(rawIndex, 10) - 1;
    if (index < 0 || index >= parameters.length) {
      throw new PostgresError("POSTGRES_PARAMETER_MISSING");
    }
    return quoteLiteral(parameters[index]);
  });
}

function parseRowDescription(body) {
  const fields = [];
  const count = body.readInt16BE(0);
  let offset = 2;
  for (let index = 0; index < count; index += 1) {
    const end = body.indexOf(0, offset);
    fields.push(body.toString("utf8", offset, end));
    offset = end + 19;
  }
  return fields;
}

function parseDataRow(body, fields) {
  const row = {};
  const count = body.readInt16BE(0);
  let offset = 2;
  for (let index = 0; index < count; index += 1) {
    const length = body.readInt32BE(offset);
    offset += 4;
    row[fields[index]] =
      length === -1 ? null : body.toString("utf8", offset, offset + length);
    if (length !== -1) {
      offset += length;
    }
  }
  return row;
}

export class PostgresConnection {
  constructor(socket, reader) {
    this.socket = socket;
    this.reader = reader;
  }

  async query(sql, parameters = []) {
    await writeMessage(
      this.socket,
      protocolMessage("Q", cstring(formatSql(sql, parameters))),
    );
    const rows = [];
    let fields = [];
    let command = null;
    while (true) {
      const message = await this.reader.read();
      if (message.type === "E") {
        throw new PostgresError(parseErrorCode(message.body));
      }
      if (message.type === "T") {
        fields = parseRowDescription(message.body);
      } else if (message.type === "D") {
        rows.push(parseDataRow(message.body, fields));
      } else if (message.type === "C") {
        command = message.body.toString("utf8", 0, message.body.length - 1);
      } else if (message.type === "Z") {
        return { rows, command };
      }
    }
  }

  close() {
    this.socket.end(protocolMessage("X"));
  }
}

export async function connectPostgres(config, options = {}) {
  const socket = await connectSocket(
    config,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const reader = new MessageReader(socket);
  try {
    await authenticate(socket, reader, config);
    return new PostgresConnection(socket, reader);
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export class PostgresDatabase {
  constructor(config, options = {}) {
    this.config = config;
    this.connect = options.connect ?? connectPostgres;
  }

  async withConnection(operation) {
    const connection = await this.connect(this.config);
    try {
      return await operation(connection);
    } finally {
      connection.close();
    }
  }

  query(sql, parameters = []) {
    return this.withConnection((connection) => connection.query(sql, parameters));
  }

  async checkReady() {
    try {
      await this.query("SELECT 1 AS ready");
      return true;
    } catch {
      return false;
    }
  }

  async verifyReadWrite() {
    return this.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        await connection.query(
          "CREATE TEMP TABLE gateway_write_probe (value text NOT NULL) ON COMMIT DROP",
        );
        await connection.query(
          "INSERT INTO gateway_write_probe (value) VALUES ($1)",
          ["ok"],
        );
        const result = await connection.query(
          "SELECT value FROM gateway_write_probe LIMIT 1",
        );
        await connection.query("COMMIT");
        return result.rows[0]?.value === "ok";
      } catch (error) {
        await connection.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    });
  }

  async schemaRevision() {
    const result = await this.query(
      "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1",
    );
    return result.rows[0]?.version ?? "none";
  }
}
