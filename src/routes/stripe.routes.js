// src/routes/stripe.routes.js
import { Router } from "express";
import { connectStatus, startConnect } from "../controllers/stripeController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();

router.post("/connect", requireAuth, requireRole("owner"), startConnect);
router.get("/connect", requireAuth, requireRole("owner", "office"), connectStatus);

export default router;
