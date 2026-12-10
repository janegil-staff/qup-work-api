// src/app.js
// The Express app: security, parsing, routes and errors. No listening here, so tests can use it.

import express from "express";
import helmet from "helmet";
import cors from "cors";
import { env } from "./config/env.js";
import routes from "./routes/index.js";
import stripeWebhookRoutes from "./routes/stripeWebhook.routes.js";
import { apiLimiter } from "./middleware/rateLimits.js";
import { errorHandler, notFoundRoute } from "./middleware/errors.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // behind DigitalOcean's load balancer

  app.use(helmet());
  // The phone app sends no Origin header; browsers must be on the list (all allowed in development)
  app.use(cors({ origin: env.CORS_ORIGINS.length ? env.CORS_ORIGINS : !env.isProduction }));
  // Stripe needs the raw body to check its signature, so this comes before the JSON parser
  app.use("/api/stripe/webhook", stripeWebhookRoutes);
  app.use(express.json({ limit: "1mb" }));
  app.use("/api", apiLimiter);

  app.get("/", (_req, res) => res.json({ name: "Qup Work API", docs: "/api/health" }));
  app.use("/api", routes);

  app.use(notFoundRoute);
  app.use(errorHandler);
  return app;
}
