import { errorCodeOf } from "../../errors/errorCodes.mjs";

export function createFeishuSender({ client, routingCodec }) {
  async function send({ destinationRef, body, idempotencyKey }) {
    const openId = routingCodec.decode(destinationRef);
    try {
      const response = await client.im.message.create({
        params: { receive_id_type: "open_id" },
        data: {
          receive_id: openId,
          msg_type: "text",
          content: JSON.stringify({ text: body }),
          uuid: idempotencyKey,
        },
      });
      if (response?.code && response.code !== 0) {
        throw Object.assign(new Error("FEISHU_API_REJECTED"), {
          errorCode: "FEISHU_API_REJECTED",
        });
      }
    } catch (error) {
      const errorCode = errorCodeOf(error, "FEISHU_SEND_FAILED");
      throw Object.assign(new Error(errorCode, { cause: error }), {
        errorCode,
      });
    }
  }
  return Object.freeze({ send, updateProgress: send });
}
