// src/models/Job.js
// A job for a customer: what to do, where, when and by whom, and where it stands.

import mongoose from "./mongoose.js";
import { addressSchema } from "./Customer.js";

export const JOB_STATUSES = ["draft", "scheduled", "in_progress", "done", "invoiced", "cancelled"];
export const PRIORITIES = ["low", "normal", "high"];

const historySchema = new mongoose.Schema(
  {
    status: { type: String, enum: JOB_STATUSES, required: true },
    at: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false },
);

const jobSchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    // Job number within the company: 1, 2, 3 … shown as #1, #2 …
    number: { type: Number, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 5000 },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
    // Where the work is done; starts as the customer's address
    address: { type: addressSchema, default: () => ({}) },
    status: { type: String, enum: JOB_STATUSES, default: "draft" },
    priority: { type: String, enum: PRIORITIES, default: "normal" },
    scheduledStart: Date,
    scheduledEnd: Date,
    assignees: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    startedAt: Date,
    completedAt: Date,
    cancelReason: { type: String, trim: true, maxlength: 500 },
    history: [historySchema],
  },
  { timestamps: true },
);

jobSchema.index({ company: 1, number: 1 }, { unique: true });
jobSchema.index({ company: 1, scheduledStart: 1 });
jobSchema.index({ company: 1, assignees: 1, scheduledStart: 1 });
jobSchema.index({ company: 1, customer: 1 });

jobSchema.set("toJSON", {
  versionKey: false,
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    ret.company = String(ret.company);
    delete ret._id;
    return ret;
  },
});

export const Job = mongoose.models.Job || mongoose.model("Job", jobSchema);
