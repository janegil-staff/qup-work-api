// src/routes/customer.routes.js
import { Router } from "express";
import { createCustomer, deleteCustomer, getCustomer, listCustomers, updateCustomer } from "../controllers/customerController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { requirePlan } from "../middleware/plan.js";
import { validate } from "../middleware/validate.js";
import { createCustomerSchema, idParam, listCustomersQuery, updateCustomerSchema } from "../validation/schemas.js";

const router = Router();

router.use(requireAuth, requireRole("owner", "office"), requirePlan);
router.get("/", validate(listCustomersQuery, "query"), listCustomers);
router.post("/", validate(createCustomerSchema), createCustomer);
router.get("/:id", validate(idParam, "params"), getCustomer);
router.patch("/:id", validate(idParam, "params"), validate(updateCustomerSchema), updateCustomer);
router.delete("/:id", validate(idParam, "params"), deleteCustomer);

export default router;
