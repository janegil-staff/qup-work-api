// src/services/mailer.js
// Sends email through Resend. Without RESEND_API_KEY the email is only logged, so
// development needs no mail account. Tests put in their own with useMailer().

import { Resend } from "resend";
import { env } from "../config/env.js";

let transport = null;

export function useMailer(other) {
  transport = other;
}

function resendTransport() {
  const resend = new Resend(env.RESEND_API_KEY);
  return async (mail) => {
    const { data, error } = await resend.emails.send(mail);
    if (error) throw new Error(error.message || "Resend refused the email");
    return data?.id;
  };
}

function logTransport() {
  return async (mail) => {
    if (!env.isTest) console.log(`[email not sent: RESEND_API_KEY is not set] to ${mail.to}: ${mail.subject}`);
    return null;
  };
}

/** A "Name via Qup Work <noreply@…>" sender, so the customer sees who it is from. */
export function fromName(name) {
  const match = env.MAIL_FROM.match(/<([^>]+)>/);
  const address = match ? match[1] : env.MAIL_FROM;
  const clean = String(name || "Qup Work").replace(/["<>\r\n]/g, "").trim();
  return `"${clean} via Qup Work" <${address}>`;
}

/**
 * @param {{ to: string, subject: string, html: string, text: string, from?: string, replyTo?: string,
 *           attachments?: { filename: string, content: Buffer }[] }} mail
 * @returns {Promise<string | null>} the provider's id, if any
 */
export async function sendMail(mail) {
  if (!transport) transport = env.RESEND_API_KEY ? resendTransport() : logTransport();
  return transport({
    from: mail.from ?? env.MAIL_FROM,
    to: mail.to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
    ...(mail.attachments?.length ? { attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content.toString("base64") })) } : {}),
  });
}
