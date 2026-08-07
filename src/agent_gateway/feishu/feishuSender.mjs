export function createFeishuSender({ client, routingCodec }) {
  async function send({ destinationRef, body, idempotencyKey }) {
    const openId = routingCodec.decode(destinationRef);
    await client.im.message.create({
      params: { receive_id_type: "open_id" },
      data: {
        receive_id: openId,
        msg_type: "text",
        content: JSON.stringify({ text: body }),
        uuid: idempotencyKey,
      },
    });
  }
  return Object.freeze({ send, updateProgress: send });
}
