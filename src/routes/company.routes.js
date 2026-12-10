// src/routes/company.routes.js
import { Router } from "express";
import { getCompany, updateCompany } from "../controllers/companyController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { updateCompanySchema } from "../validation/schemas.js";

const router = Router();

router.get("/", requireAuth, getCompany);
router.patch("/", requireAuth, requireRole("owner"), validate(updateCompanySchema), updateCompany);

export default router;
