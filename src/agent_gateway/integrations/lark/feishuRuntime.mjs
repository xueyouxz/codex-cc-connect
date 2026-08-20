import { FeishuAdapter, FeishuLongConnection } from "./feishuAdapter.mjs";
import { DurableInboundProcessor } from "../../application/inboundProcessor.mjs";
import { createFeishuSender } from "./feishuSender.mjs";
import { createRoutingCodec } from "./routingCodec.mjs";
import {
  createFeishuSdkClient,
  createFeishuSdkConnector,
} from "./sdkConnector.mjs";

export async function createFeishuRuntime({
  config,
  inboundProcessor = null,
  inboundEventStore,
  eventProcessor,
  loadSdk,
}) {
  const processor =
    inboundProcessor ??
    new DurableInboundProcessor({
      inboundEventStore,
      eventProcessor,
    });
  const routingCodec = createRoutingCodec(config.routingKey);
  const client = await createFeishuSdkClient({
    appId: config.appId,
    appSecret: config.appSecret,
    loadSdk,
  });
  const adapter = new FeishuAdapter({
    inboundProcessor: processor,
    routingCodec,
  });
  const connection = new FeishuLongConnection({
    adapter,
    connector: createFeishuSdkConnector({
      appId: config.appId,
      appSecret: config.appSecret,
      loadSdk,
    }),
  });

  return Object.freeze({
    sender: createFeishuSender({ client, routingCodec }),
    recover: () => processor.recover(),
    start: () => connection.start(),
    stop: () => connection.stop(),
  });
}
