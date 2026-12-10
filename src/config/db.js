// src/config/db.js
// The MongoDB connection.

import mongoose from "../models/mongoose.js";
import { prepareSync } from "./sync.js";

export async function connectDb(uri) {
  if (!uri) throw new Error("Missing setting MONGODB_URI (see .env.example)");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  // Collections and indexes (unique ones included) before the first request
  await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
  await prepareSync();
  return mongoose.connection;
}

export function disconnectDb() {
  return mongoose.disconnect();
}

export function dbState() {
  return ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] || "unknown";
}
