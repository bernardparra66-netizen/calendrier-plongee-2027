import { runMigrations } from "stripe-replit-sync";
import { pool } from "@workspace/db";
import type Stripe from "stripe";
import { logger } from "./logger";
import { getStripeSync, getUncachableStripeClient } from "./stripeClient";

export type StripeOffering = {
  activity: string;
  trainingProgram: string | null;
  activityLabel: string;
  priceCents: number;
};

function offeringKey(offering: StripeOffering) {
  return offering.trainingProgram
    ? `${offering.activity}:${offering.trainingProgram}`
    : offering.activity;
}

export async function getOrCreateStripePrice(
  offering: StripeOffering,
): Promise<string> {
  const key = offeringKey(offering);
  const dbClient = await pool.connect();
  try {
    await dbClient.query("BEGIN");
    await dbClient.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `dive-price:${key}:${offering.priceCents}`,
    ]);

    const cached = await dbClient.query<{ stripe_price_id: string }>(
      `SELECT stripe_price_id
         FROM dive_stripe_prices
        WHERE offering_key = $1 AND price_cents = $2 AND currency = 'eur'
        LIMIT 1`,
      [key, offering.priceCents],
    );
    if (cached.rows[0]) {
      await dbClient.query("COMMIT");
      return cached.rows[0].stripe_price_id;
    }

    const existingProduct = await dbClient.query<{ stripe_product_id: string }>(
      `SELECT stripe_product_id
         FROM dive_stripe_prices
        WHERE offering_key = $1
        ORDER BY created_at
        LIMIT 1`,
      [key],
    );
    const stripe = await getUncachableStripeClient();
    const product =
      existingProduct.rows[0]?.stripe_product_id ??
      (
        await stripe.products.create(
          {
            name: offering.activityLabel,
            description: "Réservation d’activité de plongée — saison 2027",
            metadata: { offering_key: key, application: "plongee-reservation" },
          },
          { idempotencyKey: `dive-product-${key}` },
        )
      ).id;
    const price = await stripe.prices.create(
      {
        product,
        currency: "eur",
        unit_amount: offering.priceCents,
        metadata: { offering_key: key },
      },
      { idempotencyKey: `dive-price-${key}-${offering.priceCents}` },
    );

    await dbClient.query(
      `INSERT INTO dive_stripe_prices
         (offering_key, price_cents, currency, stripe_product_id, stripe_price_id)
       VALUES ($1, $2, 'eur', $3, $4)
       ON CONFLICT (offering_key, price_cents, currency) DO NOTHING`,
      [key, offering.priceCents, product, price.id],
    );
    const result = await dbClient.query<{ stripe_price_id: string }>(
      `SELECT stripe_price_id
         FROM dive_stripe_prices
        WHERE offering_key = $1 AND price_cents = $2 AND currency = 'eur'
        LIMIT 1`,
      [key, offering.priceCents],
    );
    await dbClient.query("COMMIT");
    return result.rows[0]?.stripe_price_id ?? price.id;
  } catch (error) {
    await dbClient.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    dbClient.release();
  }
}

export async function createCheckoutSession(args: {
  bookingId: string;
  token: string;
  count: number;
  totalCents: number;
  holdExpiresAt: Date;
  priceId: string;
  siteLabel: string;
  activityLabel: string;
  appUrl: string;
  bookingIds?: string[];
  lineItems?: Array<{ price: string; quantity: number }>;
}): Promise<Stripe.Checkout.Session> {
  const stripe = await getUncachableStripeClient();
  const success = new URL(`${args.appUrl}/confirmation`);
  success.searchParams.set("bookingId", args.bookingId);
  success.searchParams.set("token", args.token);
  success.searchParams.set("session_id", "{CHECKOUT_SESSION_ID}");

  const cancel = new URL(args.appUrl);
  cancel.searchParams.set("payment", "cancelled");

  return stripe.checkout.sessions.create({
    mode: "payment",
    line_items: args.lineItems ?? [{ price: args.priceId, quantity: args.count }],
    client_reference_id: args.bookingId,
    metadata: {
      bookingId: args.bookingId,
      siteLabel: args.siteLabel,
      activityLabel: args.activityLabel,
      ...(args.bookingIds?.length ? { bookingIds: args.bookingIds.join(",") } : {}),
    },
    success_url: success.toString(),
    cancel_url: cancel.toString(),
    expires_at: Math.floor(args.holdExpiresAt.getTime() / 1000),
    allow_promotion_codes: false,
  });
}

export async function processStripeWebhook(
  payload: Buffer,
  signature: string,
): Promise<void> {
  if (!Buffer.isBuffer(payload)) {
    throw new Error("Stripe webhook body must be a raw Buffer.");
  }
  const sync = await getStripeSync();
  await sync.processWebhook(payload, signature);
}

export async function initializeStripeSync() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required for Stripe sync.");

  await runMigrations({ databaseUrl });
  const sync = await getStripeSync();
  const domain =
    process.env.NODE_ENV === "production"
      ? process.env.REPLIT_DOMAINS?.split(",")[0]?.trim()
      : process.env.REPLIT_DEV_DOMAIN;
  if (domain) {
    await sync.findOrCreateManagedWebhook(`https://${domain}/api/stripe/webhook`);
  }
  await sync.syncBackfill({ object: "all" });
  logger.info("Stripe sync is initialized");
}
