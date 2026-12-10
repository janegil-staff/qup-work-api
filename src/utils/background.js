// src/utils/background.js
// Work that runs after the answer has gone out, like emails and push messages, so a slow
// mail service never slows down the app. Errors are logged, never thrown at the user.
// Tests call settled() to wait for it.

const pending = new Set();

export function later(label, fn) {
  const run = Promise.resolve()
    .then(fn)
    .catch((err) => console.error(`${label} failed:`, err?.message ?? err))
    .finally(() => pending.delete(run));
  pending.add(run);
  return run;
}

/** Waits until everything started with later() has finished (also what it starts in turn). */
export async function settled() {
  while (pending.size) await Promise.all([...pending]);
}
