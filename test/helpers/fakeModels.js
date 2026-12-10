// test/helpers/fakeModels.js
// An in-memory stand-in for the Mongoose calls the API makes, so the database tests can
// also run without MongoDB. Documents are real Mongoose documents (defaults, validation,
// toJSON), only saving and querying happen in memory. Unique indexes are checked too.

import mongoose from "mongoose";

/** A deep copy that keeps ObjectIds and Dates as they are (structuredClone would not). */
function clone(v) {
  if (v instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(String(v));
  if (v instanceof Date) return new Date(v);
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)]));
  return v;
}

const same = (a, b) => (a instanceof mongoose.Types.ObjectId || b instanceof mongoose.Types.ObjectId ? String(a) === String(b) : a === b);

function matches(doc, filter) {
  return Object.entries(filter).every(([k, cond]) => {
    const v = doc[k];
    if (cond && typeof cond === "object" && !(cond instanceof mongoose.Types.ObjectId) && Object.keys(cond).some((x) => x.startsWith("$"))) {
      return Object.entries(cond).every(([op, x]) => {
        if (op === "$ne") return !same(v, x);
        throw new Error(`fake: ${op} not supported`);
      });
    }
    return same(v, cond);
  });
}

class FakeQuery {
  constructor(run) {
    this.run = run;
  }
  select() {
    return this;
  }
  sort(spec) {
    const run = this.run;
    const [[key, dir]] = Object.entries(spec);
    this.run = async () => (await run()).sort((a, b) => (a[key] > b[key] ? dir : a[key] < b[key] ? -dir : 0));
    return this;
  }
  then(resolve, reject) {
    return this.run().then(resolve, reject);
  }
}

export function useFakeModels(models, uniques) {
  const stores = new Map(models.map((m) => [m.modelName, new Map()]));

  for (const Model of models) {
    const store = stores.get(Model.modelName);
    const all = () => [...store.values()];
    const hydrate = (raw) => (raw ? Model.hydrate(clone(raw)) : null);

    Model.prototype.save = async function save() {
      const err = this.validateSync();
      if (err) throw err;
      const raw = this.toObject({ depopulate: true });
      for (const field of uniques[Model.modelName] || []) {
        if (raw[field] === undefined || raw[field] === null) continue;
        const clash = all().find((d) => !same(d._id, raw._id) && d[field] === raw[field]);
        if (clash) throw Object.assign(new Error("E11000 duplicate key"), { code: 11000, keyPattern: { [field]: 1 } });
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
    Model.find = (filter) => new FakeQuery(async () => all().filter((d) => matches(d, filter)).map(hydrate));
    Model.exists = async (filter) => (all().some((d) => matches(d, filter)) ? { _id: true } : null);
    Model.countDocuments = async (filter) => all().filter((d) => matches(d, filter)).length;
    Model.deleteOne = async (filter) => {
      const d = all().find((x) => matches(x, filter));
      if (d) store.delete(String(d._id));
      return { deletedCount: d ? 1 : 0 };
    };
    Model.updateOne = async (filter, update) => {
      const d = all().find((x) => matches(x, filter));
      if (!d) return { matchedCount: 0 };
      for (const [k, by] of Object.entries(update.$inc || {})) d[k] = (d[k] ?? 0) + by;
      for (const [k, v] of Object.entries(update.$set || {})) d[k] = v;
      return { matchedCount: 1 };
    };
  }
  return stores;
}
