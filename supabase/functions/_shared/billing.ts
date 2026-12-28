/**
 * Billing (Stripe) — paid storage plans.
 *
 * Every user gets 1 GiB free (see userStorageQuota.ts). A paid plan raises
 * the quota; the plan is recorded per user in `user_billing` (written only by
 * the Stripe webhook, which is the source of truth).
 *
 * If STRIPE_SECRET_KEY is not configured the whole flow degrades cleanly:
 * checkout answers 503 BILLING_NOT_CONFIGURED and the free quota stays.
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@^2.119.0";

/** Storage granted by the paid plan (the "cheap" tier): 100 GiB. */
export const PAID_STORAGE_BYTES = 100 * 1024 * 1024 * 1024;

/** Subscription statuses that keep the paid storage quota active. */
export const ACTIVE_SUBSCRIPTION_STATUSES = ["active", "trialing"];

export interface BillingState {
  /** Whether the paid storage quota applies. */
  active: boolean;
  /** Value stored in `user_billing.subscription_status`. */
  status: string;
  /** Quota to store (null = fall back to the free 1 GiB). */
  quotaBytes: number | null;
}

/**
 * Map a Stripe event to the user's billing state.
 *
 * Only `customer.subscription.*` events carry an authoritative `status`, so
 * `past_due` / `unpaid` / `incomplete` drop the paid quota instead of being
 * treated as active. `checkout.session.completed` means the subscription was
 * just paid for, so it activates the plan.
 */
export function billingStateFromEvent(
  type: string,
  object: Record<string, unknown>,
): BillingState | null {
  if (type === "checkout.session.completed") {
    return { active: true, status: "active", quotaBytes: PAID_STORAGE_BYTES };
  }
  if (type === "customer.subscription.created") {
    const stripeStatus = String(object?.status ?? "active");
    const active = ACTIVE_SUBSCRIPTION_STATUSES.includes(stripeStatus);
    return {
      active,
      status: active ? "active" : stripeStatus,
      quotaBytes: active ? PAID_STORAGE_BYTES : null,
    };
  }
  if (type === "customer.subscription.updated") {
    const stripeStatus = String(object?.status ?? "active");
    const active = ACTIVE_SUBSCRIPTION_STATUSES.includes(stripeStatus);
    return {
      active,
      status: active ? "active" : stripeStatus,
      quotaBytes: active ? PAID_STORAGE_BYTES : null,
    };
  }
  if (type === "customer.subscription.deleted") {
    return { active: false, status: "canceled", quotaBytes: null };
  }
  return null;
}

export interface UserBillingRow {
  user_id: string;
  stripe_customer_id: string | null;
  subscription_status: string | null;
  storage_quota_bytes: number | null;
}

/** The user's effective quota: paid plan if active, else the free 1 GiB. */
export async function getUserQuotaBytes(
  supabase: SupabaseClient,
  userId: string,
): Promise<number> {
  try {
    const { data } = await supabase
      .from("user_billing")
      .select("storage_quota_bytes, subscription_status")
      .eq("user_id", userId)
      .maybeSingle();
    const row = data as UserBillingRow | null;
    if (row && row.subscription_status === "active") {
      const q = Number(row.storage_quota_bytes);
      if (Number.isFinite(q) && q > 0) return q;
    }
  } catch {
    // No billing table / lookup failure → fall back to free quota below.
  }
  return 0;
}

// ── Stripe webhook signature verification (Web Crypto, no SDK) ──────────────

/** Parse a `stripe-signature` header into timestamp + v1 signatures. */
export function parseStripeSignature(header: string): {
  timestamp: number;
  signatures: string[];
} | null {
  if (!header) return null;
  let timestamp = 0;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=").map((s) => s.trim());
    if (k === "t") timestamp = Number(v);
    if (k === "v1" && v) signatures.push(v);
  }
  if (!timestamp || signatures.length === 0) return null;
  return { timestamp, signatures };
}

/** Hex-encoded HMAC-SHA256 of `payload` with `secret`. */
export async function hmacSha256Hex(
  secret: string,
  payload: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Constant-time comparison of two hex strings (same length).
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verify a Stripe webhook signature.
 *
 * `toleranceSeconds` rejects replays of old payloads (Stripe's own default
 * for SDKs is 300 s).
 */
export async function verifyStripeSignature(
  payload: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret) return false;
  const parsed = parseStripeSignature(signatureHeader);
  if (!parsed) return false;
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) return false;
  const expected = await hmacSha256Hex(
    secret,
    `${parsed.timestamp}.${payload}`,
  );
  return parsed.signatures.some((s) => timingSafeEqualHex(s, expected));
}

export interface StripeCheckoutResult {
  url: string | null;
  id: string | null;
  error?: string;
}

/** Create a Stripe Checkout session for the storage plan. */
export async function createStripeCheckout(params: {
  secretKey: string;
  priceId: string;
  userId: string;
  email?: string | null;
  successUrl: string;
  cancelUrl: string;
}): Promise<StripeCheckoutResult> {
  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("line_items[0][price]", params.priceId);
  form.set("line_items[0][quantity]", "1");
  form.set("client_reference_id", params.userId);
  // Carry the user id onto the subscription too: subscription.* webhooks have
  // no client_reference_id, only the subscription object.
  form.set("subscription_data[metadata][user_id]", params.userId);
  form.set("success_url", params.successUrl);
  form.set("cancel_url", params.cancelUrl);
  if (params.email) form.set("customer_email", params.email);

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${params.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      url: null,
      id: null,
      error: String(
        (body as { error?: { message?: string } })?.error?.message ??
          `Stripe ${res.status}`,
      ),
    };
  }
  return {
    url: String((body as { url?: string }).url ?? ""),
    id: String((body as { id?: string }).id ?? ""),
  };
}

/** Create a Stripe Billing Portal session so a subscriber can manage/cancel. */
export async function createStripePortalSession(params: {
  secretKey: string;
  customerId: string;
  returnUrl: string;
}): Promise<StripeCheckoutResult> {
  const form = new URLSearchParams();
  form.set("customer", params.customerId);
  form.set("return_url", params.returnUrl);

  const res = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${params.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      url: null,
      id: null,
      error: String(
        (body as { error?: { message?: string } })?.error?.message ??
          `Stripe ${res.status}`,
      ),
    };
  }
  return {
    url: String((body as { url?: string }).url ?? ""),
    id: String((body as { id?: string }).id ?? ""),
  };
}
