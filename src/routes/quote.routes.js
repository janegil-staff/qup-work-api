// src/routes/quote.routes.js
import { Router } from "express";
import {
  acceptQuoteRoute,
  createQuote,
  declineQuoteRoute,
  deleteQuote,
  getQuote,
  getQuotePdf,
  listQuotes,
  sendQuote,
  updateQuote,
} from "../controllers/quoteController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requirePlan } from "../middleware/plan.js";
import { validate } from "../middleware/validate.js";
import {
  acceptQuoteSchema,
  createQuoteSchema,
  declineQuoteSchema,
  emailOptions,
  idParam,
  listQuotesQuery,
  reportQuery,
  updateQuoteSchema,
} from "../validation/schemas.js";

const router = Router();

router.use(requireAuth, requireRole("owner", "office"), requirePlan);
router.get("/", validate(listQuotesQuery, "query"), listQuotes);
router.post("/", validate(createQuoteSchema), createQuote);
router.get("/:id", validate(idParam, "params"), getQuote);
router.patch("/:id", validate(idParam, "params"), validate(updateQuoteSchema), updateQuote);
router.delete("/:id", validate(idParam, "params"), deleteQuote);
router.post("/:id/send", validate(idParam, "params"), validate(emailOptions), sendQuote);
router.post("/:id/accept", validate(idParam, "params"), validate(acceptQuoteSchema), acceptQuoteRoute);
router.post("/:id/decline", validate(idParam, "params"), validate(declineQuoteSchema), declineQuoteRoute);
router.get("/:id/pdf", validate(idParam, "params"), validate(reportQuery, "query"), getQuotePdf);

export default router;
