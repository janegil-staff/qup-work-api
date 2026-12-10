// src/routes/user.routes.js
import { Router } from "express";
import { deleteInvite, getUser, inviteUser, listUsers, reinviteUser, updateUser } from "../controllers/userController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { idParam, inviteSchema, updateUserSchema } from "../validation/schemas.js";

const router = Router();

router.use(requireAuth);
router.get("/", listUsers);
router.post("/invite", requireRole("owner", "office"), validate(inviteSchema), inviteUser);
router.get("/:id", validate(idParam, "params"), getUser);
router.post("/:id/reinvite", requireRole("owner", "office"), validate(idParam, "params"), reinviteUser);
router.patch("/:id", requireRole("owner"), validate(idParam, "params"), validate(updateUserSchema), updateUser);
router.delete("/:id", requireRole("owner", "office"), validate(idParam, "params"), deleteInvite);

export default router;
