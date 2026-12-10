// src/routes/billing.routes.js
import { Router } from "express";
import { getBilling, openPortal, startSubscription } from "../controllers/billingController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);
router.get("/", requireRole("owner", "office"), getBilling);
router.post("/checkout", requireRole("owner"), startSubscription);
router.post("/portal", requireRole("owner"), openPortal);

export default router;
