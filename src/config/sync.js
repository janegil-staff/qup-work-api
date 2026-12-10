// src/config/sync.js
// The fieldsync server for job workspaces. Every job is its own tenant ("job:<id>"),
// so a phone only ever receives the workspace of a job it may see.
// The data lives in MongoDB (collections sync_records, sync_ops, sync_counters, sync_pending).

import mongoose from "mongoose";
import { createSyncServer, mongoServerStore } from "fieldsync/server";
import { WORKSPACE_COLLECTIONS, workspaceProblem } from "../utils/workspace.js";

let store = null;
let server = null;

/** Use another store, e.g. memoryServerStore() in tests. */
export function useSyncStore(other) {
  store = other;
  server = null;
}

/** Creates the indexes fieldsync needs; called once after connecting. */
export async function prepareSync() {
  if (!store) store = mongoServerStore(mongoose.connection.db);
  await store.ensureIndexes?.();
}

/** The sync server, created on first use. */
export function syncServer() {
  if (!server) {
    if (!store) store = mongoServerStore(mongoose.connection.db);
    server = createSyncServer({ store, collections: WORKSPACE_COLLECTIONS, validate: workspaceProblem, maxOps: 200 });
  }
  return server;
}

export const tenantOfJob = (job) => `job:${job._id}`;
