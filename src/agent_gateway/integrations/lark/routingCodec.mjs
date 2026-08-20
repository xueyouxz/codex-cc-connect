import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export class RoutingCodecError extends Error {
  constructor(errorCode) {
    super(errorCode);
    this.name = "RoutingCodecError";
    this.errorCode = errorCode;
  }
}

export function createRoutingCodec(base64Key) {
  const key = Buffer.from(base64Key ?? "", "base64");
  if (key.length !== 32) {
    throw new RoutingCodecError("FEISHU_ROUTING_KEY_INVALID");
  }
  return Object.freeze({
    encode(value) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      const ciphertext = Buffer.concat([
        cipher.update(value, "utf8"),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString(
        "base64url",
      );
    },
    decode(reference) {
      try {
        const payload = Buffer.from(reference, "base64url");
        const decipher = createDecipheriv(
          "aes-256-gcm",
          key,
          payload.subarray(0, 12),
        );
        decipher.setAuthTag(payload.subarray(12, 28));
        return Buffer.concat([
          decipher.update(payload.subarray(28)),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new RoutingCodecError("FEISHU_ROUTING_REF_INVALID");
      }
    },
  });
}
