// src/services/push.js
// Push messages to the workers' and office's phones through Expo's push service: a plain
// POST, no SDK. Tokens Expo says are no longer registered are removed from the user.
// https://docs.expo.dev/push-notifications/sending-notifications/

import { User } from "../models/User.js";
import { env } from "../config/env.js";

const EXPO_URL = "https://exp.host/--/api/v2/push/send";
let transport = null;

/** Tests: a function (messages) → tickets, instead of calling Expo. */
export function usePush(other) {
  transport = other;
}

async function expoTransport(messages) {
  const res = await fetch(EXPO_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
    },
    body: JSON.stringify(messages),
  });
  if (!res.ok) throw new Error(`Expo push answered ${res.status}`);
  return (await res.json()).data ?? [];
}

/**
 * Sends one message to every phone of the given users (active ones only).
 * @param {string[]} userIds
 * @param {(user) => { title: string, body: string, data?: object }} message per user, for their language
 */
export async function pushTo(userIds, message) {
  const ids = [...new Set(userIds.map(String))];
  if (!ids.length) return;
  const users = await User.find({ _id: { $in: ids }, status: "active" }).select("+pushTokens");
  const messages = [];
  const owners = [];
  for (const user of users) {
    const m = message(user);
    for (const { token } of user.pushTokens ?? []) {
      messages.push({ to: token, sound: "default", title: m.title, body: m.body, data: m.data ?? {} });
      owners.push({ user, token });
    }
  }
  if (!messages.length) return;
  const send = transport ?? expoTransport;
  // Expo takes at most 100 messages per request
  for (let i = 0; i < messages.length; i += 100) {
    const tickets = await send(messages.slice(i, i + 100));
    const gone = tickets
      .map((t, j) => (t?.status === "error" && t.details?.error === "DeviceNotRegistered" ? owners[i + j] : null))
      .filter(Boolean);
    for (const { user, token } of gone) {
      await User.updateOne({ _id: user._id }, { $set: { pushTokens: (user.pushTokens ?? []).filter((t) => t.token !== token) } });
    }
  }
}
