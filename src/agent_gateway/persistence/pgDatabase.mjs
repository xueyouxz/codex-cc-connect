import pg from "pg";
import { recordCleanupFailure } from "../errors/errorCodes.mjs";

const { Pool } = pg;
const DEFAULT_POOL_MAX = 10;
const DEFAULT_CONNECTION_TIMEOUT_MS = 5000;

export class PgDatabaseError extends Error {
  constructor(errorCode, cause = null) {
    super(errorCode);
    this.name = "PgDatabaseError";
    this.errorCode = errorCode;
    if (cause) {
      Object.defineProperty(this, "cause", {
        configurable: true,
        enumerable: false,
        value: cause,
      });
    }
  }
}

export class PgDatabase {
  constructor(config, options = {}) {
    this.closed = false;
    this.closePromise = null;
    this.onPoolError = options.onPoolError ?? null;
    this.pool =
      options.pool ?? new (options.PoolClass ?? Pool)(poolConfig(config));
    this.pool.on?.("error", (error) => {
      const mapped = mapDatabaseError(error);
      this.onPoolError?.(mapped);
    });
  }

  async query(sql, parameters = []) {
    this.ensureOpen();
    try {
      return await this.pool.query(sql, parameters);
    } catch (error) {
      throw mapDatabaseError(error);
    }
  }

  async withConnection(operation) {
    this.ensureOpen();
    let client;
    try {
      client = await this.pool.connect();
      return await operation(new PgConnection(client));
    } catch (error) {
      throw mapDatabaseError(error);
    } finally {
      client?.release();
    }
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
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure(
              "database.verify_read_write.rollback",
              cleanupError,
            ),
          );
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

  async close() {
    if (this.closePromise) {
      return this.closePromise;
    }
    this.closed = true;
    this.closePromise = Promise.resolve()
      .then(() => this.pool.end())
      .catch((error) => {
        throw mapDatabaseError(error);
      });
    return this.closePromise;
  }

  ensureOpen() {
    if (this.closed) {
      throw new PgDatabaseError("DATABASE_CLOSED");
    }
  }
}

class PgConnection {
  constructor(client) {
    this.client = client;
  }

  async query(sql, parameters = []) {
    try {
      return await this.client.query(sql, parameters);
    } catch (error) {
      throw mapDatabaseError(error);
    }
  }
}

function poolConfig(config) {
  const credential = config.credential ?? config.password;
  return {
    host: config.host,
    port: config.port,
    database: config.name ?? config.database,
    user: config.user,
    ...{ password: credential },
    max: config.poolMax ?? DEFAULT_POOL_MAX,
    connectionTimeoutMillis:
      config.connectionTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUT_MS,
  };
}

export function mapDatabaseError(error) {
  if (error instanceof PgDatabaseError) {
    return error;
  }
  if (error?.errorCode) {
    return error;
  }

  const sqlState =
    typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
      ? error.code
      : null;
  let errorCode = "DATABASE_QUERY_FAILED";
  if (error?.code === "ETIMEDOUT") {
    errorCode = "DATABASE_CONNECTION_TIMEOUT";
  } else if (
    error?.code === "ECONNREFUSED" ||
    error?.code === "ECONNRESET" ||
    error?.code === "EPIPE" ||
    error?.code === "ENOTFOUND" ||
    sqlState?.startsWith("08")
  ) {
    errorCode = "DATABASE_CONNECTION_FAILED";
  } else if (sqlState === "23505") {
    errorCode = "DATABASE_CONSTRAINT_UNIQUE";
  } else if (sqlState === "23503") {
    errorCode = "DATABASE_CONSTRAINT_FOREIGN_KEY";
  } else if (sqlState === "23514") {
    errorCode = "DATABASE_CONSTRAINT_CHECK";
  } else if (sqlState === "40001") {
    errorCode = "DATABASE_SERIALIZATION_FAILURE";
  } else if (sqlState === "40P01") {
    errorCode = "DATABASE_DEADLOCK";
  } else if (sqlState === "57014") {
    errorCode = "DATABASE_QUERY_CANCELED";
  }
  const mapped = new PgDatabaseError(errorCode, error);
  if (sqlState) {
    Object.defineProperty(mapped, "sqlState", {
      configurable: true,
      enumerable: false,
      value: sqlState,
    });
  }
  return mapped;
}
