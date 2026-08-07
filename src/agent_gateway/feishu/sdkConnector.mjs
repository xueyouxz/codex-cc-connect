export class FeishuSdkConnectorError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "FeishuSdkConnectorError";
    this.errorCode = errorCode;
  }
}

export function createFeishuSdkConnector({ appId, appSecret, loadSdk } = {}) {
  const sdkLoader = loadSdk ?? (() => import("@larksuiteoapi/node-sdk"));
  return Object.freeze({
    async start(handler) {
      let sdk;
      try {
        sdk = await sdkLoader();
      } catch {
        throw new FeishuSdkConnectorError("FEISHU_SDK_UNAVAILABLE");
      }
      const dispatcher = new sdk.EventDispatcher({}).register({
        "im.message.receive_v1": handler,
      });
      const client = new sdk.WSClient({ appId, appSecret });
      await client.start({ eventDispatcher: dispatcher });
      return Object.freeze({
        close: async () => client.close?.(),
      });
    },
  });
}
