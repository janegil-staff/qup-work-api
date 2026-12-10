// src/utils/search.js

/** Text from the user, made safe to use inside a regular expression. */
export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A case-insensitive "contains" search over several fields. */
export const containsAny = (fields, text) => ({
  $or: fields.map((f) => ({ [f]: { $regex: escapeRegex(text), $options: "i" } })),
});
