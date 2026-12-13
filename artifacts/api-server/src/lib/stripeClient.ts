import Stripe from "stripe";

export async function getUncachableStripeClient(): Promise<Stripe> {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error("La variable STRIPE_SECRET_KEY doit être configurée sur Render.");
  }
  return new Stripe(secretKey);
}

export function getStripeWebhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("La variable STRIPE_WEBHOOK_SECRET doit être configurée pour le webhook.");
  }
  return secret;
}
