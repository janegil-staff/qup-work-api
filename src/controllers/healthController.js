// src/controllers/healthController.js
import { dbState } from "../config/db.js";

/** GET /api/health — 200 when the database is connected, 503 otherwise. */
export function health(_req, res) {
  const db = dbState();
  res.status(db === "connected" ? 200 : 503).json({ status: db === "connected" ? "ok" : "degraded", db, time: new Date().toISOString() });
}
