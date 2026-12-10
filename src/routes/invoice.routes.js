// src/routes/invoice.routes.js
import { Router } from "express";
import {
  createInvoice,
  creditInvoiceRoute,
  deleteInvoice,
  getInvoice,
  getInvoicePdf,
  listInvoices,
  markPaid,
  remindInvoice,
  sendInvoice,
  updateInvoice,
} from "../controllers/invoiceController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requirePlan } from "../middleware/plan.js";
import { validate } from "../middleware/validate.js";
import {
  createInvoiceSchema,
  creditInvoiceSchema,
  emailOptions,
  idParam,
  listInvoicesQuery,
  markPaidSchema,
  reportQuery,
  updateInvoiceSchema,
} from "../validation/schemas.js";

const router = Router();

router.use(requireAuth, requireRole("owner", "office"), requirePlan);
router.get("/", validate(listInvoicesQuery, "query"), listInvoices);
router.post("/", validate(createInvoiceSchema), createInvoice);
router.get("/:id", validate(idParam, "params"), getInvoice);
router.patch("/:id", validate(idParam, "params"), validate(updateInvoiceSchema), updateInvoice);
router.delete("/:id", validate(idParam, "params"), deleteInvoice);
router.post("/:id/send", validate(idParam, "params"), validate(emailOptions), sendInvoice);
router.post("/:id/remind", validate(idParam, "params"), validate(emailOptions), remindInvoice);
router.post("/:id/credit", validate(idParam, "params"), validate(creditInvoiceSchema), creditInvoiceRoute);
router.post("/:id/paid", validate(idParam, "params"), validate(markPaidSchema), markPaid);
router.get("/:id/pdf", validate(idParam, "params"), validate(reportQuery, "query"), getInvoicePdf);

export default router;
