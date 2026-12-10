// src/routes/quoteAnswer.routes.js
// The customer's answer to a quote; no sign-in, the token in the link is the key.
import { Router } from "express";
import { acceptByLink, declineByLink, getPublicQuote, getPublicQuotePdf } from "../controllers/quoteAnswerController.js";
import { validate } from "../middleware/validate.js";
import { authLimiter } from "../middleware/rateLimits.js";
import { acceptQuoteSchema, declineQuoteSchema, payTokenParam, reportQuery } from "../validation/schemas.js";

const router = Router();

router.get("/:token", validate(payTokenParam, "params"), getPublicQuote);
router.get("/:token/pdf", validate(payTokenParam, "params"), validate(reportQuery, "query"), getPublicQuotePdf);
router.post("/:token/accept", authLimiter, validate(payTokenParam, "params"), validate(acceptQuoteSchema), acceptByLink);
router.post("/:token/decline", authLimiter, validate(payTokenParam, "params"), validate(declineQuoteSchema), declineByLink);

export default router;
