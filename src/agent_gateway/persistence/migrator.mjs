import { MIGRATIONS } from "./migrations.mjs";
import { recordCleanupFailure } from "../errors/errorCodes.mjs";

const MIGRATION_LOCK_ID = 1172001;

export class MigrationRunner {
  constructor(database, migrations = MIGRATIONS) {
    this.database = database;
    this.migrations = migrations;
  }

  async migrate() {
    return this.database.withConnection(async (connection) => {
      await connection.query("SELECT pg_advisory_lock($1)", [
        MIGRATION_LOCK_ID,
      ]);
      try {
        await connection.query(`
CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  name text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)
`);
        const appliedResult = await connection.query(
          "SELECT version FROM schema_migrations ORDER BY version",
        );
        const applied = new Set(appliedResult.rows.map((row) => row.version));
        const newlyApplied = [];
        for (const migration of this.migrations) {
          if (applied.has(migration.version)) {
            continue;
          }
          await connection.query("BEGIN");
          try {
            await connection.query(migration.sql);
            await connection.query(
              "INSERT INTO schema_migrations (version, name) VALUES ($1, $2)",
              [migration.version, migration.name],
            );
            await connection.query("COMMIT");
            newlyApplied.push(migration.version);
          } catch (error) {
            await connection
              .query("ROLLBACK")
              .catch((cleanupError) =>
                recordCleanupFailure("migrator.rollback", cleanupError),
              );
            throw error;
          }
        }
        return Object.freeze({
          applied: Object.freeze(newlyApplied),
          revision:
            this.migrations.at(-1)?.version ??
            appliedResult.rows.at(-1)?.version ??
            "none",
        });
      } finally {
        await connection
          .query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID])
          .catch((cleanupError) =>
            recordCleanupFailure("migrator.advisory_unlock", cleanupError),
          );
      }
    });
  }
}
