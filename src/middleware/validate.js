// src/middleware/validate.js
// Checks req.body, req.query or req.params against a zod schema and lists every problem.

import { badRequest } from "../utils/httpError.js";

export const validate = (schema, where = "body") => (req, _res, next) => {
  const result = schema.safeParse(req[where] ?? {});
  if (!result.success) {
    const problems = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return next(badRequest("INVALID_INPUT", "Some fields are not valid", problems));
  }
  // Express 5 makes req.query read-only, so cleaned values go to req.valid
  req.valid = { ...req.valid, [where]: result.data };
  next();
};
