import { createHash } from "node:crypto";

export class FeishuEventError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "FeishuEventError";
    this.errorCode = errorCode;
  }
}

export function hashExternalIdentity(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function textContent(message) {
  try {
    const content = JSON.parse(message.content ?? "{}");
    return typeof content.text === "string" ? content.text.trim() : "";
  } catch {
    throw new FeishuEventError("FEISHU_MESSAGE_CONTENT_INVALID");
  }
}

export function normalizePrivateTextEvent(
  envelope,
  { routingCodec = null } = {},
) {
  const event = envelope?.event ?? envelope;
  const header = envelope?.header ?? envelope;
  const message = event?.message;
  const sender = event?.sender;
  if (!event || !message || !sender) {
    return null;
  }
  if (message.chat_type !== "p2p" || message.message_type !== "text") {
    return null;
  }
  if (sender.sender_type && sender.sender_type !== "user") {
    return null;
  }

  const eventKey = header?.event_id?.trim();
  const externalIdentity =
    sender?.sender_id?.open_id?.trim() ?? sender?.sender_id?.user_id?.trim();
  const messageId = message.message_id?.trim();
  const text = textContent(message);
  if (!eventKey || !externalIdentity || !messageId || !text) {
    throw new FeishuEventError("FEISHU_PRIVATE_TEXT_EVENT_INVALID");
  }

  const externalIdentityHash = hashExternalIdentity(externalIdentity);
  return Object.freeze({
    eventKey,
    eventType: header?.event_type ?? "im.message.receive_v1",
    externalIdentityHash,
    destinationHash: externalIdentityHash,
    destinationRef: routingCodec?.encode(externalIdentity) ?? null,
    messageIdHash: hashExternalIdentity(messageId),
    displayName: sender?.sender_name?.trim() || null,
    text,
  });
}
