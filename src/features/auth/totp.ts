import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function adminTotpSecret() {
  return process.env.ADMIN_TOTP_SECRET?.replace(/[\s=]/g, "").toUpperCase() ?? "";
}

export function matchingTotpStep(secret: string, code: unknown, now = Date.now()) {
  if (!/^[A-Z2-7]{32,128}$/.test(secret) || typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  let bits = 0;
  let value = 0;
  const key: number[] = [];
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { key.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const step = Math.floor(now / 30_000);
  for (const candidate of [step, step - 1, step + 1]) {
    if (candidate < 0) continue;
    const message = Buffer.alloc(8);
    message.writeBigUInt64BE(BigInt(candidate));
    const mac = createHmac("sha1", Buffer.from(key)).update(message).digest();
    const value = mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff;
    if (timingSafeEqual(Buffer.from(String(value % 1_000_000).padStart(6, "0")), Buffer.from(code))) return candidate;
  }
  return null;
}
