// src/models/Counter.js
// Numbers that count up per company, such as job numbers: 1, 2, 3 …

import mongoose from "./mongoose.js";

const counterSchema = new mongoose.Schema({
  company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
  key: { type: String, required: true },
  seq: { type: Number, default: 0 },
});

counterSchema.index({ company: 1, key: 1 }, { unique: true });

export const Counter = mongoose.models.Counter || mongoose.model("Counter", counterSchema);

/** The next number for `key` in a company. Safe when two requests ask at the same moment. */
export async function nextNumber(company, key) {
  const doc = await Counter.findOneAndUpdate({ company, key }, { $inc: { seq: 1 } }, { upsert: true, new: true });
  return doc.seq;
}
