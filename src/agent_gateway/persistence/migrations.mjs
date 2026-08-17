export const MIGRATIONS = Object.freeze([
  Object.freeze({
    version: "001",
    name: "initial_gateway_schema",
    sql: `
CREATE TABLE inbound_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key text NOT NULL UNIQUE,
  event_type text NOT NULL,
  status text NOT NULL CHECK (status IN ('received', 'processed', 'failed')),
  error_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE TABLE users (
  id text PRIMARY KEY,
  external_identity_hash text NOT NULL UNIQUE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id),
  display_name text,
  relative_path text NOT NULL UNIQUE,
  initialization_status text NOT NULL CHECK (
    initialization_status IN ('creating', 'ready', 'failed')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id)
);

CREATE TABLE conversations (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id),
  project_id text NOT NULL REFERENCES projects(id),
  codex_thread_id text,
  codex_version text,
  process_state text NOT NULL DEFAULT 'stopped' CHECK (
    process_state IN ('stopped', 'starting', 'running', 'failed')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jobs (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES conversations(id),
  parent_job_id text REFERENCES jobs(id),
  prompt text NOT NULL,
  status text NOT NULL CHECK (
    status IN ('queued', 'starting', 'running', 'completed', 'failed', 'canceled', 'uncertain')
  ),
  project_id text NOT NULL REFERENCES projects(id),
  codex_version text,
  timeout_seconds integer NOT NULL CHECK (timeout_seconds > 0),
  run_options jsonb NOT NULL DEFAULT '{}'::jsonb,
  result text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);

CREATE TABLE job_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id text NOT NULL REFERENCES jobs(id),
  from_status text,
  to_status text NOT NULL,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE outbox (
  id text PRIMARY KEY,
  job_id text REFERENCES jobs(id),
  destination_hash text NOT NULL,
  body text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX projects_user_id_idx ON projects(user_id);
CREATE INDEX conversations_user_project_idx ON conversations(user_id, project_id);
CREATE INDEX jobs_conversation_status_idx ON jobs(conversation_id, status);
CREATE INDEX job_history_job_id_idx ON job_history(job_id, id);
CREATE INDEX outbox_status_created_idx ON outbox(status, created_at);
`,
  }),
  Object.freeze({
    version: "002",
    name: "stage2_inbound_event_payload",
    sql: `
ALTER TABLE inbound_events
  ADD COLUMN payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN duplicate_count integer NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
  ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();
    `,
  }),
  Object.freeze({
    version: "003",
    name: "stage2_job_inbound_idempotency",
    sql: `
ALTER TABLE jobs
  ADD COLUMN inbound_event_id bigint REFERENCES inbound_events(id),
  ADD CONSTRAINT jobs_inbound_event_unique UNIQUE (inbound_event_id);
    `,
  }),
  Object.freeze({
    version: "004",
    name: "stage2_durable_delivery",
    sql: `
ALTER TABLE jobs
  ADD COLUMN destination_hash text,
  ADD COLUMN destination_ref text;

ALTER TABLE outbox
  ADD COLUMN destination_ref text,
  ADD COLUMN idempotency_key text,
  ADD COLUMN available_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT outbox_idempotency_key_unique UNIQUE (idempotency_key);
`,
  }),
  Object.freeze({
    version: "005",
    name: "durable_inbound_claims",
    sql: `
ALTER TABLE inbound_events
  DROP CONSTRAINT inbound_events_status_check,
  ADD CONSTRAINT inbound_events_status_check CHECK (
    status IN ('received', 'processing', 'processed', 'failed', 'dead_letter')
  ),
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN available_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX inbound_events_claimable_idx
  ON inbound_events(status, available_at, received_at, id)
  WHERE status IN ('received', 'failed', 'processing');
`,
  }),
]);
