export class PostgresConversationStore {
  constructor(database) {
    this.database = database;
  }

  async markRunning(conversationId, { threadId, codexVersion }) {
    await this.database.query(
      `
UPDATE conversations
SET codex_thread_id = $2,
    codex_version = $3,
    process_state = 'running',
    updated_at = now()
WHERE id = $1
`,
      [conversationId, threadId, codexVersion],
    );
  }

  async markStopped(conversationId) {
    await this.database.query(
      `
UPDATE conversations
SET process_state = 'stopped', updated_at = now()
WHERE id = $1
`,
      [conversationId],
    );
  }

  async markFailed(conversationId) {
    await this.database.query(
      `
UPDATE conversations
SET process_state = 'failed', updated_at = now()
WHERE id = $1
`,
      [conversationId],
    );
  }
}
