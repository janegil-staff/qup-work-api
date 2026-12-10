// src/server.js
// Starts the API: database first, then the web server, and shuts both down cleanly.

import "dotenv/config";
import { env } from "./config/env.js";
import { connectDb, disconnectDb } from "./config/db.js";
import { createApp } from "./app.js";

async function start() {
  await connectDb(env.MONGODB_URI);
  const server = createApp().listen(env.PORT, () => console.log(`Qup Work API on http://localhost:${env.PORT}/api`));

  const stop = (signal) => {
    console.log(`${signal}: shutting down`);
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}

start().catch((err) => {
  console.error("Could not start:", err.message);
  process.exit(1);
});
