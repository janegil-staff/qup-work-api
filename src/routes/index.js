// src/routes/index.js
import { Router } from "express";
import { health } from "../controllers/healthController.js";
import authRoutes from "./auth.routes.js";
import meRoutes from "./me.routes.js";
import companyRoutes from "./company.routes.js";
import userRoutes from "./user.routes.js";
import customerRoutes from "./customer.routes.js";
import jobRoutes from "./job.routes.js";
import invoiceRoutes from "./invoice.routes.js";
import payRoutes from "./pay.routes.js";
import stripeRoutes from "./stripe.routes.js";
import quoteRoutes from "./quote.routes.js";
import quoteAnswerRoutes from "./quoteAnswer.routes.js";
import billingRoutes from "./billing.routes.js";

const router = Router();

router.get("/health", health);
router.use("/auth", authRoutes);
router.use("/me", meRoutes);
router.use("/company", companyRoutes);
router.use("/users", userRoutes);
router.use("/customers", customerRoutes);
router.use("/jobs", jobRoutes);
router.use("/invoices", invoiceRoutes);
router.use("/pay", payRoutes);
router.use("/stripe", stripeRoutes);
router.use("/quotes", quoteRoutes);
router.use("/quote", quoteAnswerRoutes);
router.use("/billing", billingRoutes);

export default router;
