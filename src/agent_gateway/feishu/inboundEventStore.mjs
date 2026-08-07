export class PostgresInboundEventStore {
  constructor(database) {
    this.database = database;
  }

  async receive(event) {
    return this.database.withConnection(async (connection) => {
      await connection.query("BEGIN");
      try {
        const inserted = await connection.query(
          `
INSERT INTO inbound_events (event_key, event_type, status, payload)
VALUES ($1, $2, 'received', $3::jsonb)
ON CONFLICT (event_key) DO NOTHING
RETURNING id, status
`,
          [event.eventKey, event.eventType, event],
        );
        if (inserted.rows.length === 1) {
          await connection.query("COMMIT");
          return Object.freeze({
            accepted: true,
            eventId: inserted.rows[0].id,
            status: inserted.rows[0].status,
          });
        }

        const duplicate = await connection.query(
          `
UPDATE inbound_events
SET duplicate_count = duplicate_count + 1, last_seen_at = now()
WHERE event_key = $1
RETURNING id, status
`,
          [event.eventKey],
        );
        await connection.query("COMMIT");
        return Object.freeze({
          accepted: false,
          eventId: duplicate.rows[0]?.id ?? null,
          status: duplicate.rows[0]?.status ?? "received",
        });
      } catch (error) {
        await connection.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    });
  }

  async markProcessed(eventId) {
    await this.database.query(
      `
UPDATE inbound_events
SET status = 'processed', processed_at = now(), error_code = NULL
WHERE id = $1
`,
      [eventId],
    );
  }

  async markFailed(eventId, errorCode) {
    await this.database.query(
      `
UPDATE inbound_events
SET status = 'failed', processed_at = now(), error_code = $2
WHERE id = $1
`,
      [eventId, errorCode],
    );
  }
}
