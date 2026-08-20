import assert from "node:assert/strict";
import test from "node:test";

import { PostgresConversationStore } from "../../src/agent_gateway/processes/conversationStore.mjs";
import { ConversationProvisioner } from "../../src/agent_gateway/users/conversationProvisioner.mjs";
import { PostgresUserStore } from "../../src/agent_gateway/users/userStore.mjs";

test("user store atomically creates or refreshes an external identity", async () => {
  const queries = [];
  const store = new PostgresUserStore(
    {
      async query(sql, parameters) {
        queries.push({ sql, parameters });
        return {
          rows: [
            {
              id: "user-one",
              external_identity_hash: parameters[1],
              display_name: parameters[2],
            },
          ],
        };
      },
    },
    () => "user-one",
  );
  const user = await store.findOrCreate({
    externalIdentityHash: "hash-one",
    displayName: "User One",
  });
  assert.equal(user.id, "user-one");
  assert.match(
    queries[0].sql,
    /ON CONFLICT \(external_identity_hash\) DO UPDATE/,
  );
});

test("conversation store creates and finds persisted bindings", async () => {
  const database = {
    async query(sql, parameters) {
      if (sql.includes("INSERT INTO conversations")) {
        return {
          rows: [
            {
              id: parameters[0],
              user_id: parameters[1],
              project_id: parameters[2],
              codex_thread_id: null,
              codex_version: null,
              process_state: "stopped",
            },
          ],
        };
      }
      return {
        rows: [
          {
            id: "conversation-one",
            user_id: "user-one",
            project_id: "project-one",
            codex_thread_id: "thread-one",
            codex_version: "0.146.0",
            process_state: "running",
          },
        ],
      };
    },
  };
  const store = new PostgresConversationStore(
    database,
    () => "conversation-one",
  );
  assert.equal(
    (await store.create({ userId: "user-one", projectId: "project-one" })).id,
    "conversation-one",
  );
  assert.equal(
    (await store.findLatestForUser("user-one")).threadId,
    "thread-one",
  );
});

test("first use creates user, project, conversation and Codex process", async () => {
  const state = { conversation: null, opens: [] };
  const project = {
    id: "project-one",
    userId: "user-one",
    path: "/projects/user-one/project-one",
  };
  const provisioner = new ConversationProvisioner({
    userStore: {
      findOrCreate: async () => ({ id: "user-one" }),
    },
    projectResolver: {
      create: async () => project,
      resolve: async () => project,
      scholarAioEnvironment: () => ({
        SCHOLARAIO_WORKSPACE_DIR: "/projects/user-one",
      }),
    },
    conversationStore: {
      findLatestForUser: async () => state.conversation,
      create: async () => {
        state.conversation = {
          id: "conversation-one",
          projectId: "project-one",
          threadId: null,
        };
        return state.conversation;
      },
    },
    processManager: {
      open: async (options) => state.opens.push(options),
    },
  });

  const first = await provisioner.ensure({ externalIdentityHash: "hash-one" });
  const second = await provisioner.ensure({ externalIdentityHash: "hash-one" });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(state.opens.length, 2);
  assert.equal(state.opens[0].conversationId, "conversation-one");
  assert.equal(state.opens[0].project.path, project.path);
});

test("forced new conversation creates an independent project", async () => {
  let createCount = 0;
  const provisioner = new ConversationProvisioner({
    userStore: { findOrCreate: async () => ({ id: "user-one" }) },
    projectResolver: {
      create: async () => ({
        id: `project-${++createCount}`,
        userId: "user-one",
        path: `/projects/user-one/project-${createCount}`,
      }),
      scholarAioEnvironment: () => ({}),
    },
    conversationStore: {
      findLatestForUser: async () => ({ id: "old", projectId: "old-project" }),
      create: async ({ projectId }) => ({
        id: `conversation-${projectId}`,
        projectId,
        threadId: null,
      }),
    },
    processManager: { open: async () => undefined },
  });
  const result = await provisioner.ensure(
    { externalIdentityHash: "hash-one" },
    { forceNew: true },
  );
  assert.equal(result.project.id, "project-1");
  assert.equal(result.conversation.projectId, "project-1");
});
