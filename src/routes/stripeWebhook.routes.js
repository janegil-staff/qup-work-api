// src/routes/stripeWebhook.routes.js
// Mounted before the JSON parser: Stripe's signature is checked against the raw body.
import express, { Router } from "express";
import { stripeWebhook } from "../controllers/stripeController.js";

const router = Router();

router.post("/", express.raw({ type: "application/json", limit: "1mb" }), stripeWebhook);

export default router;
