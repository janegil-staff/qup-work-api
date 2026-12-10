// src/config/db.js
// The MongoDB connection.

import mongoose from "mongoose";
import { prepareSync } from "./sync.js";

// Fail at once instead of waiting when the database is not connected
mongoose.set("bufferCommands", false);
mongoose.set("strictQuery", true);

export async function connectDb(uri) {
  if (!uri) throw new Error("Missing setting MONGODB_URI (see .env.example)");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  // Make sure unique indexes exist before the first request
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  await prepareSync();
  return mongoose.connection;
}

export function disconnectDb() {
  return mongoose.disconnect();
}

export function dbState() {
  return ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] || "unknown";
}
