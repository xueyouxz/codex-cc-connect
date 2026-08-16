import { FeishuAdapter, FeishuLongConnection } from "./feishuAdapter.mjs";
import { createFeishuSender } from "./feishuSender.mjs";
import { createRoutingCodec } from "./routingCodec.mjs";
import {
  createFeishuSdkClient,
  createFeishuSdkConnector,
} from "./sdkConnector.mjs";

export async function createFeishuRuntime({
  config,
  inboundEventStore,
  eventProcessor,
  loadSdk,
}) {
  const routingCodec = createRoutingCodec(config.routingKey);
  const client = await createFeishuSdkClient({
    appId: config.appId,
    appSecret: config.appSecret,
    loadSdk,
  });
  const adapter = new FeishuAdapter({
    inboundEventStore,
    eventProcessor,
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
    start: () => connection.start(),
    stop: () => connection.stop(),
  });
}
