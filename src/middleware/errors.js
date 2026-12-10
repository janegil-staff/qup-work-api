// src/middleware/errors.js
// Turns every error into a JSON answer: { error: { code, message, details? } }.

import mongoose from "mongoose";
import { HttpError } from "../utils/httpError.js";

export function notFoundRoute(req, _res, next) {
  next(new HttpError(404, "ROUTE_NOT_FOUND", `No route for ${req.method} ${req.path}`));
}

export function errorHandler(err, _req, res, _next) {
  let status = 500;
  let body = { code: "SERVER_ERROR", message: "Something went wrong. Please try again." };

  if (err instanceof HttpError) {
    status = err.status;
    body = { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
  } else if (err?.type === "entity.parse.failed") {
    status = 400;
    body = { code: "INVALID_JSON", message: "The request body is not valid JSON" };
  } else if (err?.type === "entity.too.large") {
    status = 413;
    body = { code: "TOO_LARGE", message: "The request body is too large" };
  } else if (err?.code === 11000) {
    status = 409;
    const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || "value";
    body = { code: "ALREADY_EXISTS", message: `That ${field} is already in use`, details: [{ path: field, message: "already in use" }] };
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400;
    body = { code: "INVALID_ID", message: `Not a valid ${err.path}` };
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 400;
    body = {
      code: "INVALID_INPUT",
      message: "Some fields are not valid",
      details: Object.values(err.errors).map((e) => ({ path: e.path, message: e.message })),
    };
  }

  // our own 5xx answers (like 503 "not set up") are expected; anything else is a bug to look at
  if (status >= 500 && !(err instanceof HttpError)) console.error(err);
  res.status(status).json({ error: body });
}
