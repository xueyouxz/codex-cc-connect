import { randomUUID } from "node:crypto";

export class PostgresUserStore {
  constructor(database, idFactory = () => `user-${randomUUID()}`) {
    this.database = database;
    this.idFactory = idFactory;
  }

  async findOrCreate({ externalIdentityHash, displayName = null }) {
    const result = await this.database.query(
      `
INSERT INTO users (id, external_identity_hash, display_name)
VALUES ($1, $2, $3)
ON CONFLICT (external_identity_hash) DO UPDATE
SET display_name = COALESCE(EXCLUDED.display_name, users.display_name),
    updated_at = now()
RETURNING id, external_identity_hash, display_name
`,
      [this.idFactory(), externalIdentityHash, displayName],
    );
    return normalizeUser(result.rows[0]);
  }
}

function normalizeUser(row) {
  return Object.freeze({
    id: row.id,
    externalIdentityHash:
      row.external_identity_hash ?? row.externalIdentityHash,
    displayName: row.display_name ?? row.displayName ?? null,
  });
}
