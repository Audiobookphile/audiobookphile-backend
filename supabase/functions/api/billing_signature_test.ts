// Stripe webhook signature verification (the paywall's source of truth).
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  hmacSha256Hex,
  parseStripeSignature,
  timingSafeEqualHex,
  verifyStripeSignature,
} from "../_shared/billing.ts";

const SECRET = "whsec_test_secret";

Deno.test("parseStripeSignature extracts timestamp and v1 signatures", () => {
  const p = parseStripeSignature("t=1700000000,v1=abc,v1=def");
  assertEquals(p?.timestamp, 1700000000);
  assertEquals(p?.signatures, ["abc", "def"]);
  assertEquals(parseStripeSignature(""), null);
  assertEquals(parseStripeSignature("v1=abc"), null);
});

Deno.test("timingSafeEqualHex compares equal-length hex strings", () => {
  assertEquals(timingSafeEqualHex("abcd", "abcd"), true);
  assertEquals(timingSafeEqualHex("abcd", "abce"), false);
  assertEquals(timingSafeEqualHex("ab", "abc"), false);
});

Deno.test("verifyStripeSignature accepts a freshly signed payload", async () => {
  const now = 1700000000;
  const payload = JSON.stringify({
    id: "evt_1",
    type: "checkout.session.completed",
  });
  const sig = await hmacSha256Hex(SECRET, `${now}.${payload}`);
  const header = `t=${now},v1=${sig}`;
  assertEquals(
    await verifyStripeSignature(payload, header, SECRET, 300, now),
    true,
  );
});

Deno.test("verifyStripeSignature rejects a tampered payload", async () => {
  const now = 1700000000;
  const payload = JSON.stringify({ id: "evt_1" });
  const sig = await hmacSha256Hex(SECRET, `${now}.${payload}`);
  const header = `t=${now},v1=${sig}`;
  assertEquals(
    await verifyStripeSignature(payload + " ", header, SECRET, 300, now),
    false,
  );
});

Deno.test("verifyStripeSignature rejects an old timestamp (replay)", async () => {
  const then = 1700000000;
  const payload = "{}";
  const sig = await hmacSha256Hex(SECRET, `${then}.${payload}`);
  const header = `t=${then},v1=${sig}`;
  assertEquals(
    await verifyStripeSignature(payload, header, SECRET, 300, then + 400),
    false,
  );
});
