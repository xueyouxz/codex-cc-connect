export class FeishuSdkConnectorError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "FeishuSdkConnectorError";
    this.errorCode = errorCode;
  }
}

async function loadFeishuSdk(loadSdk) {
  try {
    return await (loadSdk ?? (() => import("@larksuiteoapi/node-sdk")))();
  } catch {
    throw new FeishuSdkConnectorError("FEISHU_SDK_UNAVAILABLE");
  }
}

export async function createFeishuSdkClient({
  appId,
  appSecret,
  loadSdk,
} = {}) {
  const sdk = await loadFeishuSdk(loadSdk);
  if (typeof sdk.Client !== "function") {
    throw new FeishuSdkConnectorError("FEISHU_SDK_INVALID");
  }
  return new sdk.Client({ appId, appSecret });
}

export function createFeishuSdkConnector({ appId, appSecret, loadSdk } = {}) {
  return Object.freeze({
    async start(handler) {
      const sdk = await loadFeishuSdk(loadSdk);
      if (
        typeof sdk.EventDispatcher !== "function" ||
        typeof sdk.WSClient !== "function"
      ) {
        throw new FeishuSdkConnectorError("FEISHU_SDK_INVALID");
      }
      const dispatcher = new sdk.EventDispatcher({}).register({
        "im.message.receive_v1": handler,
      });
      const client = new sdk.WSClient({ appId, appSecret });
      try {
        await client.start({ eventDispatcher: dispatcher });
      } catch {
        throw new FeishuSdkConnectorError("FEISHU_CONNECTION_START_FAILED");
      }
      return Object.freeze({
        close: async () => client.close?.(),
      });
    },
  });
}
