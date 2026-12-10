// src/config/stripe.js
// The Stripe client, created on first use. Tests put in their own with useStripe().

import Stripe from "stripe";
import { env } from "./env.js";
import { HttpError } from "../utils/httpError.js";

let client = null;

export function useStripe(other) {
  client = other;
}

/** The Stripe client, or a 503 when payments are not set up on this server. */
export function stripe() {
  if (client) return client;
  if (!env.STRIPE_SECRET_KEY) throw new HttpError(503, "PAYMENTS_NOT_SET_UP", "Card payments are not set up on the server");
  client = new Stripe(env.STRIPE_SECRET_KEY);
  return client;
}
