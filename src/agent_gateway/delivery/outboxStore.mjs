import { randomUUID } from "node:crypto";

export class PostgresOutboxStore {
  constructor(database, idFactory = () => `outbox-${randomUUID()}`) {
    this.database = database;
    this.idFactory = idFactory;
  }

  async enqueue({
    jobId = null,
    destinationHash,
    destinationRef,
    body,
    idempotencyKey,
  }) {
    return this.database.withConnection((connection) =>
      this.enqueueWithConnection(connection, {
        jobId,
        destinationHash,
        destinationRef,
        body,
        idempotencyKey,
      }),
    );
  }

  async enqueueWithConnection(
    connection,
    { jobId = null, destinationHash, destinationRef, body, idempotencyKey },
  ) {
    const result = await connection.query(
      `
INSERT INTO outbox (
  id, job_id, destination_hash, destination_ref, body, status, idempotency_key
) VALUES ($1, $2, $3, $4, $5, 'pending', $6)
ON CONFLICT (idempotency_key) DO NOTHING
RETURNING id, job_id, destination_hash, destination_ref, body, status,
          idempotency_key, attempts
`,
      [
        this.idFactory(),
        jobId,
        destinationHash,
        destinationRef,
        body,
        idempotencyKey,
      ],
    );
    if (result.rows[0]) {
      return normalizeOutbox(result.rows[0]);
    }
    const existing = await connection.query(
      `
SELECT id, job_id, destination_hash, destination_ref, body, status,
       idempotency_key, attempts
FROM outbox
WHERE idempotency_key = $1
LIMIT 1
`,
      [idempotencyKey],
    );
    return normalizeOutbox(existing.rows[0]);
  }

  async claimNext() {
    const result = await this.database.query(
      `
WITH candidate AS (
  SELECT id
  FROM outbox
  WHERE status IN ('pending', 'failed') AND available_at <= now()
  ORDER BY created_at, id
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
UPDATE outbox
SET status = 'sending', attempts = attempts + 1, updated_at = now()
WHERE id IN (SELECT id FROM candidate)
RETURNING id, job_id, destination_hash, destination_ref, body, status,
          idempotency_key, attempts
`,
    );
    return result.rows[0] ? normalizeOutbox(result.rows[0]) : null;
  }

  async markSent(outboxId) {
    await this.database.query(
      `
UPDATE outbox
SET status = 'sent', sent_at = now(), updated_at = now(), last_error_code = NULL
WHERE id = $1
`,
      [outboxId],
    );
  }

  async markFailed(outboxId, errorCode, retryDelaySeconds) {
    await this.database.query(
      `
UPDATE outbox
SET status = 'failed', last_error_code = $2,
    available_at = now() + make_interval(secs => $3), updated_at = now()
WHERE id = $1
`,
      [outboxId, errorCode, retryDelaySeconds],
    );
  }

  async recoverInterrupted() {
    await this.database.query(
      `
UPDATE outbox
SET status = CASE
      WHEN status = 'sending' THEN 'failed'
      ELSE status
    END,
    last_error_code = CASE
      WHEN status = 'sending' THEN 'DELIVERY_INTERRUPTED'
      ELSE last_error_code
    END,
    available_at = now(), updated_at = now()
WHERE status IN ('pending', 'failed', 'sending')
`,
    );
  }
}

function normalizeOutbox(row) {
  return Object.freeze({
    id: row.id,
    jobId: row.job_id ?? row.jobId ?? null,
    destinationHash: row.destination_hash ?? row.destinationHash,
    destinationRef: row.destination_ref ?? row.destinationRef,
    body: row.body,
    status: row.status,
    idempotencyKey: row.idempotency_key ?? row.idempotencyKey,
    attempts: Number.parseInt(row.attempts ?? "0", 10),
  });
}
