import { recordCleanupFailure } from "../errors/errorCodes.mjs";

export class PostgresInboundEventStore {
  constructor(
    database,
    {
      maxAttempts = 5,
      initialRetryDelaySeconds = 5,
      maxRetryDelaySeconds = 300,
      leaseSeconds = 300,
    } = {},
  ) {
    this.database = database;
    this.maxAttempts = positiveInteger(
      maxAttempts,
      "INBOUND_MAX_ATTEMPTS_INVALID",
    );
    this.initialRetryDelaySeconds = positiveInteger(
      initialRetryDelaySeconds,
      "INBOUND_INITIAL_RETRY_DELAY_INVALID",
    );
    this.maxRetryDelaySeconds = positiveInteger(
      maxRetryDelaySeconds,
      "INBOUND_MAX_RETRY_DELAY_INVALID",
    );
    this.leaseSeconds = positiveInteger(leaseSeconds, "INBOUND_LEASE_INVALID");
  }

  async receive(event) {
    return this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const persisted = await connection.query(
          `
INSERT INTO inbound_events (event_key, event_type, status, payload)
VALUES ($1, $2, 'received', $3::jsonb)
ON CONFLICT (event_key) DO UPDATE
SET duplicate_count = inbound_events.duplicate_count + 1,
    last_seen_at = now(),
    updated_at = now()
RETURNING id
`,
          [event.eventKey, event.eventType, event],
        );
        const eventId = persisted.rows[0].id;
        await this.markExhausted(connection, eventId);
        const claimed = await this.claimById(connection, eventId);
        const current = claimed ?? (await this.findById(connection, eventId));
        await connection.query("COMMIT");
        return receipt(current, Boolean(claimed));
      } catch (error) {
        await connection
          .query("ROLLBACK")
          .catch((cleanupError) =>
            recordCleanupFailure(
              "inbound_event_store.receive.rollback",
              cleanupError,
            ),
          );
        throw error;
      }
    });
  }

  async claimNext() {
    const result = await this.database.query(
      `
WITH exhausted AS (
  UPDATE inbound_events
  SET status = 'dead_letter',
      processed_at = now(),
      claimed_at = NULL,
      updated_at = now()
  WHERE attempts >= $1
    AND (
      status IN ('received', 'failed')
      OR (
        status = 'processing'
        AND claimed_at <= now() - make_interval(secs => $2)
      )
    )
  RETURNING id
),
candidate AS (
  SELECT id
  FROM inbound_events
  WHERE attempts < $1
    AND (
      status = 'received'
      OR (status = 'failed' AND available_at <= now())
      OR (
        status = 'processing'
        AND claimed_at <= now() - make_interval(secs => $2)
      )
    )
  ORDER BY available_at, received_at, id
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
UPDATE inbound_events AS event
SET status = 'processing',
    attempts = event.attempts + 1,
    claimed_at = now(),
    updated_at = now(),
    error_code = NULL
FROM candidate
WHERE event.id = candidate.id
RETURNING event.id, event.status, event.attempts, event.payload
`,
      [this.maxAttempts, this.leaseSeconds],
    );
    return result.rows[0] ? receipt(result.rows[0], true) : null;
  }

  async recoverInterrupted() {
    const result = await this.database.query(
      `
UPDATE inbound_events
SET status = CASE
      WHEN attempts >= $1 THEN 'dead_letter'
      ELSE 'failed'
    END,
    error_code = COALESCE(error_code, 'INBOUND_PROCESS_INTERRUPTED'),
    available_at = now(),
    claimed_at = NULL,
    updated_at = now()
WHERE status = 'processing'
RETURNING id, status
`,
      [this.maxAttempts],
    );
    return Object.freeze({ recovered: result.rows.length });
  }

  async markProcessed(eventId, { attempts = null } = {}) {
    const result = await this.database.query(
      `
UPDATE inbound_events
SET status = 'processed',
    processed_at = now(),
    claimed_at = NULL,
    updated_at = now(),
    error_code = NULL
WHERE id = $1
  AND status = 'processing'
  AND ($2::integer IS NULL OR attempts = $2)
RETURNING id, status
`,
      [eventId, attempts],
    );
    return result.rows[0] ?? null;
  }

  async markFailed(
    eventId,
    errorCode,
    { attempts = null, retryable = true } = {},
  ) {
    const result = await this.database.query(
      `
UPDATE inbound_events
SET status = CASE
      WHEN $3 = FALSE OR inbound_events.attempts >= $4 THEN 'dead_letter'
      ELSE 'failed'
    END,
    processed_at = CASE
      WHEN $3 = FALSE OR inbound_events.attempts >= $4 THEN now()
      ELSE NULL
    END,
    available_at = CASE
      WHEN $3 = FALSE OR inbound_events.attempts >= $4 THEN now()
      ELSE now() + make_interval(
        secs => LEAST(
          $6,
          ($5 * power(2, GREATEST(inbound_events.attempts - 1, 0)))::integer
        )
      )
    END,
    claimed_at = NULL,
    updated_at = now(),
    error_code = $2
WHERE id = $1
  AND status = 'processing'
  AND ($7::integer IS NULL OR inbound_events.attempts = $7)
RETURNING id, status, attempts, available_at
`,
      [
        eventId,
        errorCode,
        retryable,
        this.maxAttempts,
        this.initialRetryDelaySeconds,
        this.maxRetryDelaySeconds,
        attempts,
      ],
    );
    return result.rows[0] ?? null;
  }

  async claimById(connection, eventId) {
    const result = await connection.query(
      `
UPDATE inbound_events
SET status = 'processing',
    attempts = attempts + 1,
    claimed_at = now(),
    updated_at = now(),
    error_code = NULL
WHERE id = $1
  AND attempts < $2
  AND (
    status = 'received'
    OR (status = 'failed' AND available_at <= now())
    OR (
      status = 'processing'
      AND claimed_at <= now() - make_interval(secs => $3)
    )
  )
RETURNING id, status, attempts, payload
`,
      [eventId, this.maxAttempts, this.leaseSeconds],
    );
    return result.rows[0] ?? null;
  }

  async markExhausted(connection, eventId) {
    await connection.query(
      `
UPDATE inbound_events
SET status = 'dead_letter',
    processed_at = now(),
    claimed_at = NULL,
    updated_at = now()
WHERE id = $1
  AND attempts >= $2
  AND (
    status IN ('received', 'failed')
    OR (
      status = 'processing'
      AND claimed_at <= now() - make_interval(secs => $3)
    )
  )
`,
      [eventId, this.maxAttempts, this.leaseSeconds],
    );
  }

  async findById(connection, eventId) {
    const result = await connection.query(
      `
SELECT id, status, attempts, payload
FROM inbound_events
WHERE id = $1
`,
      [eventId],
    );
    return (
      result.rows[0] ?? {
        id: eventId,
        status: "received",
        attempts: 0,
        payload: null,
      }
    );
  }
}

function receipt(row, accepted) {
  const value = {
    accepted,
    eventId: row.id,
    status: row.status,
    attempts: Number.parseInt(row.attempts ?? "0", 10),
  };
  const event = parsePayload(row.payload);
  if (event) {
    value.event = event;
  }
  return Object.freeze(value);
}

function parsePayload(payload) {
  if (!payload) {
    return null;
  }
  return typeof payload === "string" ? JSON.parse(payload) : payload;
}

function positiveInteger(value, errorCode) {
  if (!Number.isInteger(value) || value < 1) {
    throw Object.assign(new Error(errorCode), { errorCode });
  }
  return value;
}
