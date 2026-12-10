// src/models/User.js
// A person in a company: the owner, office staff, or a worker out on jobs.

import mongoose from "./mongoose.js";

export const ROLES = ["owner", "office", "worker"];

const userSchema = new mongoose.Schema(
  {
    company: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 30 },
    role: { type: String, enum: ROLES, required: true },
    // invited: has a link but no password yet; disabled: can no longer sign in
    status: { type: String, enum: ["invited", "active", "disabled"], default: "active" },
    passwordHash: { type: String, select: false },
    inviteTokenHash: { type: String, select: false },
    inviteExpiresAt: { type: Date, select: false },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    // Raised to sign the user out everywhere
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: Date,
    // language for emails and push messages
    language: { type: String, enum: ["nb", "en"], default: "nb" },
    // Expo push tokens of the user's phones
    pushTokens: { type: [{ _id: false, token: String, addedAt: Date }], default: [], select: false },
  },
  { timestamps: true },
);

// One account per email address
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ inviteTokenHash: 1 }, { sparse: true });

userSchema.set("toJSON", {
  versionKey: false,
  transform: (_doc, ret) => {
    ret.id = String(ret._id);
    ret.company = String(ret.company);
    delete ret._id;
    delete ret.passwordHash;
    delete ret.inviteTokenHash;
    delete ret.inviteExpiresAt;
    delete ret.pushTokens;
    delete ret.tokenVersion;
    return ret;
  },
});

export const User = mongoose.models.User || mongoose.model("User", userSchema);
