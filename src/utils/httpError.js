// src/utils/httpError.js
// An error with an HTTP status and a stable code the app can translate.

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

export const badRequest = (code, message, details) => new HttpError(400, code, message, details);
export const unauthorized = (code = "UNAUTHORIZED", message = "Sign in to continue") => new HttpError(401, code, message);
export const forbidden = (code = "FORBIDDEN", message = "You don't have access to this") => new HttpError(403, code, message);
export const notFound = (code = "NOT_FOUND", message = "Not found") => new HttpError(404, code, message);
export const conflict = (code, message) => new HttpError(409, code, message);
