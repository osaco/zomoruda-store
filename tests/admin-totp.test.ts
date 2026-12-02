import { expect, it } from "vitest";
import { matchingTotpStep } from "@/features/auth/totp";

it("validates the six-digit RFC 6238 HMAC-SHA1 vector and clock window", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  expect(matchingTotpStep(secret,"287082",59_000)).toBe(1);
  expect(matchingTotpStep(secret,"287082",89_000)).toBe(1);
  expect(matchingTotpStep(secret,"287082",119_000)).toBeNull();
  expect(matchingTotpStep(secret,"000000",59_000)).toBeNull();
});
