// src/routes/me.routes.js
import { Router } from "express";
import { getMe, updateMe } from "../controllers/meController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { updateMeSchema } from "../validation/schemas.js";

const router = Router();

router.get("/", requireAuth, getMe);
router.patch("/", requireAuth, validate(updateMeSchema), updateMe);

export default router;
