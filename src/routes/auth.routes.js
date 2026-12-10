// src/routes/auth.routes.js
import { Router } from "express";
import { acceptInvite, login, logout, refresh, registerCompany } from "../controllers/authController.js";
import { requireAuth } from "../middleware/auth.js";
import { authLimiter } from "../middleware/rateLimits.js";
import { validate } from "../middleware/validate.js";
import { acceptInviteSchema, loginSchema, refreshSchema, registerCompanySchema } from "../validation/schemas.js";

const router = Router();

router.post("/register", authLimiter, validate(registerCompanySchema), registerCompany);
router.post("/login", authLimiter, validate(loginSchema), login);
router.post("/refresh", authLimiter, validate(refreshSchema), refresh);
router.post("/accept-invite", authLimiter, validate(acceptInviteSchema), acceptInvite);
router.post("/logout", requireAuth, logout);

export default router;
