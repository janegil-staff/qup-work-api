// src/routes/me.routes.js
import { Router } from "express";
import { addPushToken, getMe, removePushToken, updateMe } from "../controllers/meController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { pushTokenSchema, updateMeSchema } from "../validation/schemas.js";

const router = Router();

router.get("/", requireAuth, getMe);
router.patch("/", requireAuth, validate(updateMeSchema), updateMe);
router.post("/push-tokens", requireAuth, validate(pushTokenSchema), addPushToken);
router.delete("/push-tokens", requireAuth, validate(pushTokenSchema), removePushToken);

export default router;
