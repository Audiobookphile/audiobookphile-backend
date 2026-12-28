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

// ── Stripe event → billing state (paywall source of truth) ──────────────────
import {
  billingStateFromEvent,
  PAID_STORAGE_BYTES,
} from "../_shared/billing.ts";

Deno.test("billingStateFromEvent activates on checkout.session.completed", () => {
  const s = billingStateFromEvent("checkout.session.completed", {});
  assertEquals(s, {
    active: true,
    status: "active",
    quotaBytes: PAID_STORAGE_BYTES,
  });
});

Deno.test("billingStateFromEvent keeps the paid quota while a subscription is active", () => {
  const s = billingStateFromEvent("customer.subscription.updated", {
    status: "active",
  });
  assertEquals(s?.active, true);
  assertEquals(s?.quotaBytes, PAID_STORAGE_BYTES);
});

Deno.test("billingStateFromEvent drops the paid quota for past_due / unpaid / incomplete", () => {
  for (
    const status of ["past_due", "unpaid", "incomplete", "incomplete_expired"]
  ) {
    const s = billingStateFromEvent("customer.subscription.updated", {
      status,
    });
    assertEquals(s?.active, false, status);
    assertEquals(s?.quotaBytes, null, status);
    assertEquals(s?.status, status);
  }
});

Deno.test("billingStateFromEvent drops the paid quota on cancellation", () => {
  const s = billingStateFromEvent("customer.subscription.deleted", {
    status: "canceled",
  });
  assertEquals(s, { active: false, status: "canceled", quotaBytes: null });
});

Deno.test("billingStateFromEvent ignores unrelated events", () => {
  assertEquals(billingStateFromEvent("product.created", {}), null);
});
