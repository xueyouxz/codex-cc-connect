import { DurableInboundProcessor } from "../ingress/durableInboundProcessor.mjs";
import { normalizePrivateTextEvent } from "./feishuEvents.mjs";

export class FeishuAdapter {
  constructor({
    inboundProcessor = null,
    inboundEventStore,
    eventProcessor,
    routingCodec = null,
    schedule = queueMicrotask,
  }) {
    this.inboundProcessor = inboundProcessor ?? new DurableInboundProcessor({
      inboundEventStore,
      eventProcessor,
    });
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
    const receipt = await this.inboundProcessor.receive(event);
    if (!receipt.accepted) {
      return Object.freeze({ status: "duplicate", eventId: receipt.eventId });
    }

    this.schedule(() => {
      this.inboundProcessor.process(receipt, event).catch(() => undefined);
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
