import { normalizePrivateTextEvent } from "./feishuEvents.mjs";

export class FeishuAdapter {
  constructor({ inboundEventStore, eventProcessor, routingCodec = null, schedule = queueMicrotask }) {
    this.inboundEventStore = inboundEventStore;
    this.eventProcessor = eventProcessor;
    this.routingCodec = routingCodec;
    this.schedule = schedule;
  }

  async handleEnvelope(envelope) {
    const event = normalizePrivateTextEvent(envelope, {
      routingCodec: this.routingCodec,
    });
    if (!event) {
      return Object.freeze({ status: "ignored" });
    }
    const receipt = await this.inboundEventStore.receive(event);
    if (!receipt.accepted) {
      return Object.freeze({ status: "duplicate", eventId: receipt.eventId });
    }

    this.schedule(() => {
      Promise.resolve(
        this.eventProcessor({ ...event, inboundEventId: receipt.eventId }),
      )
        .then(() => this.inboundEventStore.markProcessed(receipt.eventId))
        .catch((error) =>
          this.inboundEventStore.markFailed(
            receipt.eventId,
            error?.errorCode ?? "INBOUND_EVENT_PROCESSING_FAILED",
          ),
        )
        .catch(() => undefined);
    });
    return Object.freeze({ status: "accepted", eventId: receipt.eventId });
  }
}

export class FeishuLongConnection {
  constructor({ connector, adapter }) {
    this.connector = connector;
    this.adapter = adapter;
    this.connection = null;
  }

  async start() {
    if (this.connection) {
      return;
    }
    this.connection = await this.connector.start((envelope) =>
      this.adapter.handleEnvelope(envelope),
    );
  }

  async stop() {
    const connection = this.connection;
    this.connection = null;
    await connection?.close?.();
  }
}
