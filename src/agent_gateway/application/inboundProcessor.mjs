import { errorCodeOf } from "../errors/errorCodes.mjs";

export class DurableInboundProcessor {
  constructor({ inboundEventStore, eventProcessor }) {
    this.inboundEventStore = inboundEventStore;
    this.eventProcessor = eventProcessor;
  }

  receive(event) {
    return this.inboundEventStore.receive(event);
  }

  async process(receipt, event = receipt?.event) {
    if (!receipt?.accepted) {
      return receipt;
    }
    try {
      const result = await this.eventProcessor({
        ...event,
        inboundEventId: receipt.eventId,
      });
      await this.inboundEventStore.markProcessed(receipt.eventId, {
        attempts: receipt.attempts,
      });
      return Object.freeze({ ...receipt, result });
    } catch (error) {
      await this.inboundEventStore.markFailed(
        receipt.eventId,
        errorCodeOf(error, "INBOUND_EVENT_PROCESSING_FAILED"),
        {
          attempts: receipt.attempts,
          retryable: error?.retryable !== false,
        },
      );
      throw error;
    }
  }

  async submit(event) {
    const receipt = await this.receive(event);
    return receipt.accepted ? this.process(receipt, event) : receipt;
  }

  async recover() {
    await this.inboundEventStore.recoverInterrupted();
    let processed = 0;
    let failed = 0;
    while (true) {
      const receipt = await this.inboundEventStore.claimNext();
      if (!receipt) {
        break;
      }
      try {
        await this.process(receipt);
        processed += 1;
      } catch {
        failed += 1;
      }
    }
    return Object.freeze({ processed, failed });
  }
}
