// src/routes/index.js
import { Router } from "express";
import { health } from "../controllers/healthController.js";
import authRoutes from "./auth.routes.js";
import meRoutes from "./me.routes.js";
import companyRoutes from "./company.routes.js";
import userRoutes from "./user.routes.js";

const router = Router();

router.get("/health", health);
router.use("/auth", authRoutes);
router.use("/me", meRoutes);
router.use("/company", companyRoutes);
router.use("/users", userRoutes);

export default router;
