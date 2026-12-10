// test/helpers/fakeModels.js
// An in-memory stand-in for the Mongoose calls the API makes, so the database tests can
// also run without MongoDB. Documents are real Mongoose documents (defaults, validation,
// toJSON); only saving and querying happen in memory, with the query operators the API
// uses. Unique indexes are checked too.

import mongoose from "mongoose";

const { ObjectId } = mongoose.Types;

/** A deep copy that keeps ObjectIds and Dates as they are (structuredClone would not). */
function clone(v) {
  if (v instanceof ObjectId) return new ObjectId(String(v));
  if (v instanceof Date) return new Date(v);
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)]));
  return v;
}

/** A value from an update, without Mongoose's wrappers (sub-documents point back at their parent). */
const bare = (v) => (v && typeof v.toObject === "function" ? v.toObject() : Array.isArray(v) ? v.map(bare) : v);
const plain = (v) => (v instanceof ObjectId ? String(v) : v instanceof Date ? v.getTime() : v);
const same = (a, b) => plain(a) === plain(b) || ((a === null || a === undefined) && (b === null || b === undefined));
// "a.b" reads into objects, and into every element of an array (as MongoDB does)
const get = (doc, path) =>
  path.split(".").reduce((o, k) => (o === null || o === undefined ? undefined : Array.isArray(o) && !/^\d+$/.test(k) ? o.map((e) => e?.[k]) : o[k]), doc);

function compare(value, op, x) {
  const v = plain(value);
  const y = plain(x);
  switch (op) {
    case "$ne":
      return Array.isArray(value) ? !value.some((e) => same(e, x)) : !same(value, x);
    case "$in":
      return Array.isArray(value) ? value.some((e) => x.some((y2) => same(e, y2))) : x.some((y2) => same(value, y2));
    case "$nin":
      return !compare(value, "$in", x);
    case "$lt":
      return v !== undefined && v !== null && v < y;
    case "$lte":
      return v !== undefined && v !== null && v <= y;
    case "$gt":
      return v !== undefined && v !== null && v > y;
    case "$gte":
      return v !== undefined && v !== null && v >= y;
    case "$exists":
      return (value !== undefined) === Boolean(x);
    default:
      throw new Error(`fake: ${op} not supported`);
  }
}

export function matches(doc, filter) {
  return Object.entries(filter).every(([k, cond]) => {
    if (k === "$or") return cond.some((f) => matches(doc, f));
    if (k === "$and") return cond.every((f) => matches(doc, f));
    const value = get(doc, k);
    const isOps = cond && typeof cond === "object" && !(cond instanceof ObjectId) && !(cond instanceof Date) && !Array.isArray(cond) && Object.keys(cond).some((x) => x.startsWith("$"));
    if (isOps) {
      if ("$regex" in cond) {
        const re = new RegExp(cond.$regex, cond.$options || "");
        return typeof value === "string" && re.test(value);
      }
      return Object.entries(cond).every(([op, x]) => compare(value, op, x));
    }
    // a value matches an array that contains it
    if (Array.isArray(value) && !Array.isArray(cond)) return value.some((e) => same(e, cond));
    return same(value, cond);
  });
}

class FakeQuery {
  constructor(run) {
    this.run = run;
    this.steps = [];
  }
  select() {
    return this;
  }
  sort(spec) {
    const keys = Object.entries(spec);
    this.steps.push((rows) =>
      rows.sort((a, b) => {
        for (const [key, dir] of keys) {
          const x = plain(get(a, key));
          const y = plain(get(b, key));
          // like MongoDB: missing values sort first in ascending order
          if (x === y) continue;
          if (x === undefined || x === null) return -dir;
          if (y === undefined || y === null) return dir;
          return x > y ? dir : -dir;
        }
        return 0;
      }),
    );
    return this;
  }
  skip(n) {
    this.steps.push((rows) => rows.slice(n));
    return this;
  }
  limit(n) {
    this.steps.push((rows) => rows.slice(0, n));
    return this;
  }
  then(resolve, reject) {
    return this.run(this.steps).then(resolve, reject);
  }
}

/**
 * @param {mongoose.Model[]} models
 * @param {Record<string, (string | string[])[]>} uniques unique fields (or field groups) per model name
 */
export function useFakeModels(models, uniques = {}) {
  const stores = new Map(models.map((m) => [m.modelName, new Map()]));

  for (const Model of models) {
    const store = stores.get(Model.modelName);
    const all = () => [...store.values()];
    const hydrate = (raw) => (raw ? Model.hydrate(clone(raw)) : null);
    const many = (filter) =>
      new FakeQuery(async (steps) => {
        let rows = all().filter((d) => matches(d, filter));
        for (const step of steps) rows = step(rows);
        return rows.map(hydrate);
      });

    Model.prototype.save = async function save() {
      const err = this.validateSync();
      if (err) throw err;
      const raw = this.toObject({ depopulate: true });
      for (const fields of uniques[Model.modelName] || []) {
        const group = [fields].flat();
        if (group.some((f) => get(raw, f) === undefined || get(raw, f) === null)) continue;
        const clash = all().find((d) => !same(d._id, raw._id) && group.every((f) => same(get(d, f), get(raw, f))));
        if (clash) throw Object.assign(new Error("E11000 duplicate key"), { code: 11000, keyPattern: Object.fromEntries(group.map((f) => [f, 1])) });
      }
      store.set(String(raw._id), clone(raw));
      this.isNew = false;
      return this;
    };
    Model.prototype.deleteOne = async function deleteOne() {
      store.delete(String(this._id));
      return { deletedCount: 1 };
    };
    Model.create = async (data) => new Model(data).save();
    Model.findById = (id) => new FakeQuery(async () => hydrate(store.get(String(id))));
    Model.findOne = (filter) => new FakeQuery(async () => hydrate(all().find((d) => matches(d, filter))));
    Model.find = (filter = {}) => many(filter);
    Model.exists = async (filter) => (all().some((d) => matches(d, filter)) ? { _id: true } : null);
    Model.countDocuments = async (filter = {}) => all().filter((d) => matches(d, filter)).length;
    Model.deleteOne = async (filter) => {
      const d = all().find((x) => matches(x, filter));
      if (d) store.delete(String(d._id));
      return { deletedCount: d ? 1 : 0 };
    };
    Model.updateOne = async (filter, update) => {
      const d = all().find((x) => matches(x, filter));
      if (!d) return { matchedCount: 0 };
      for (const [k, by] of Object.entries(update.$inc || {})) d[k] = (d[k] ?? 0) + by;
      for (const [k, v] of Object.entries(update.$set || {})) d[k] = clone(bare(v));
      return { matchedCount: 1 };
    };
    Model.findOneAndUpdate = (filter, update, options = {}) =>
      new FakeQuery(async () => {
        let d = all().find((x) => matches(x, filter));
        if (!d) {
          if (!options.upsert) return null;
          const fields = Object.fromEntries(Object.entries(filter).filter(([k]) => !k.startsWith("$")));
          d = new Model(fields).toObject();
          store.set(String(d._id), d);
        }
        for (const [k, by] of Object.entries(update.$inc || {})) d[k] = (d[k] ?? 0) + by;
        for (const [k, v] of Object.entries(update.$set || {})) d[k] = clone(bare(v));
        return hydrate(d);
      });
  }
  return stores;
}
