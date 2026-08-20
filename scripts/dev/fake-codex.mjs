#!/usr/bin/env node

import readline from "node:readline";

if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.0.0\n");
  process.exit(0);
}

const input = readline.createInterface({ input: process.stdin });
let threadCounter = 0;
let turnCounter = 0;
let threadId = null;

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function scheduleTurn(turnIdValue, prompt) {
  setTimeout(() => {
    send({ method: "turn/started", params: { threadId, turnId: turnIdValue } });
    send({
      method: "item/agentMessage/delta",
      params: {
        threadId,
        turnId: turnIdValue,
        delta: `fake codex response: ${prompt.slice(0, 120)}`,
      },
    });
    send({
      method: "item/completed",
      params: { threadId, turnId: turnIdValue, item: { type: "agentMessage" } },
    });
    send({
      method: "turn/completed",
      params: {
        threadId,
        turn: { id: turnIdValue, status: "completed" },
      },
    });
  }, 5);
}

input.on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (!message.id) {
    return;
  }
  if (message.method === "initialize") {
    send({ id: message.id, result: { capabilities: {} } });
    return;
  }
  if (message.method === "thread/start" || message.method === "thread/resume") {
    threadId = message.params?.threadId ?? `fake-thread-${++threadCounter}`;
    send({ id: message.id, result: { thread: { id: threadId } } });
    return;
  }
  if (message.method === "turn/start") {
    const turnIdValue = `fake-turn-${++turnCounter}`;
    const prompt = message.params?.input?.[0]?.text ?? "";
    send({ id: message.id, result: { turn: { id: turnIdValue } } });
    scheduleTurn(turnIdValue, prompt);
    return;
  }
  if (message.method === "turn/interrupt") {
    send({ id: message.id, result: {} });
    send({
      method: "turn/completed",
      params: {
        threadId,
        turn: {
          id: message.params?.turnId ?? "fake-turn",
          status: "interrupted",
        },
      },
    });
    return;
  }
  send({ id: message.id, result: {} });
});
