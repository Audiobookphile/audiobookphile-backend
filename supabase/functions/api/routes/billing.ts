import { createOpenApiRouter, z } from "../_shared/openapi.ts";
import {
  createStripeCheckout,
  verifyStripeSignature,
} from "../../_shared/billing.ts";

export const billingRouter = createOpenApiRouter();

const ErrorSchema = z.object({ error: z.string() });

const checkoutRoute = {
  method: "post" as const,
  path: "/checkout",
  tags: ["billing"],
  responses: {
    200: { description: "Stripe Checkout session URL" },
    503: {
      description: "Billing not configured",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
};

billingRouter.openapi(checkoutRoute, async (c: any) => {
  const user = c.get("user");
  if (!user?.id) return c.json({ error: "Not authorized" }, 401);
  const secretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  const priceId = Deno.env.get("STRIPE_PRICE_ID") ?? "";
  if (!secretKey || !priceId) {
    return c.json({
      error: "Billing is not configured",
      code: "BILLING_NOT_CONFIGURED",
    }, 503);
  }
  const site = Deno.env.get("SITE_URL") ??
    Deno.env.get("NEXT_PUBLIC_SITE_URL") ?? "https://audiobookphile.app";
  try {
    const res = await createStripeCheckout({
      secretKey,
      priceId,
      userId: user.id,
      email: user.email ?? null,
      successUrl: `${site}/account?billing=success`,
      cancelUrl: `${site}/account?billing=cancel`,
    });
    if (!res.url) {
      return c.json({ error: res.error ?? "Could not start checkout" }, 502);
    }
    return c.json({ url: res.url, id: res.id }, 200);
  } catch {
    return c.json({ error: "Failed to start checkout" }, 500);
  }
});

const webhookRoute = {
  method: "post" as const,
  path: "/webhook",
  tags: ["billing"],
  responses: {
    200: { description: "Webhook handled" },
    400: {
      description: "Bad signature",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
};

billingRouter.openapi(webhookRoute, async (c: any) => {
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
  const payload = await c.req.text();
  const sig = c.req.header("stripe-signature") ?? "";
  if (!secret) return c.json({ received: false }, 200);
  const ok = await verifyStripeSignature(payload, sig, secret);
  if (!ok) return c.json({ error: "Invalid signature" }, 400);

  let event: any;
  try {
    event = JSON.parse(payload);
  } catch {
    return c.json({ received: true }, 200);
  }

  const supabase = c.get("supabase");
  const type = String(event?.type ?? "");
  const obj = event?.data?.object ?? {};
  let userId = obj?.client_reference_id ?? obj?.metadata?.user_id ?? null;
  if (!userId && obj?.customer) {
    // Subscription/invoice events only carry the customer id — resolve the
    // owner from what the checkout webhook stored.
    try {
      const { data: row } = await c.get("supabase")
        .from("user_billing")
        .select("user_id")
        .eq("stripe_customer_id", obj.customer)
        .maybeSingle();
      userId = row?.user_id ?? null;
    } catch { /* ignore */ }
  }
  const isActive = [
    "checkout.session.completed",
    "customer.subscription.created",
    "customer.subscription.updated",
  ].includes(type);
  const isCancelled = ["customer.subscription.deleted"].includes(type);

  if ((isActive || isCancelled) && userId) {
    const quota = isActive ? 100 * 1024 * 1024 * 1024 : null;
    const status = isActive ? "active" : "canceled";
    try {
      await supabase.from("user_billing").upsert({
        user_id: userId,
        stripe_customer_id: obj.customer ?? null,
        subscription_status: status,
        storage_quota_bytes: quota,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
    } catch (e) {
      console.error("[billing] webhook upsert failed", e);
    }
  }
  return c.json({ received: true }, 200);
});
