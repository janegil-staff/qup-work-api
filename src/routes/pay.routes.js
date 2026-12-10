// src/routes/pay.routes.js
// The customer's pay page; no sign-in, the token in the link is the key.
import { Router } from "express";
import { getPublicInvoice, getPublicInvoicePdf, startCheckout } from "../controllers/payController.js";
import { validate } from "../middleware/validate.js";
import { authLimiter } from "../middleware/rateLimits.js";
import { payTokenParam, reportQuery } from "../validation/schemas.js";

const router = Router();

router.get("/:token", validate(payTokenParam, "params"), getPublicInvoice);
router.get("/:token/pdf", validate(payTokenParam, "params"), validate(reportQuery, "query"), getPublicInvoicePdf);
router.post("/:token/checkout", authLimiter, validate(payTokenParam, "params"), startCheckout);

export default router;
