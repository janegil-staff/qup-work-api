// src/emails/layout.js
// One simple, readable email layout: the sender's name on top, paragraphs, an optional
// button, and a plain-text version for mail apps that want it. Every value is escaped.

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * @param {{ sender: string, heading: string, paragraphs: string[], facts?: [string, string][],
 *           button?: { label: string, url: string }, footer: string }} parts  plain text, escaped here
 * @returns {{ html: string, text: string }}
 */
export function layout({ sender, heading, paragraphs, facts = [], button, footer }) {
  const p = (t) => `<p style="margin:0 0 14px;line-height:1.5">${esc(t)}</p>`;
  const factRows = facts
    .map(([k, v]) => `<tr><td style="padding:3px 16px 3px 0;color:#6b7280">${esc(k)}</td><td style="padding:3px 0;font-weight:600">${esc(v)}</td></tr>`)
    .join("");
  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;padding:28px">
<tr><td>
<div style="font-size:13px;color:#6b7280;margin-bottom:6px">${esc(sender)}</div>
<h1 style="font-size:20px;margin:0 0 18px">${esc(heading)}</h1>
${paragraphs.map(p).join("\n")}
${factRows ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;font-size:14px">${factRows}</table>` : ""}
${button ? `<p style="margin:22px 0"><a href="${esc(button.url)}" style="background:#1d4ed8;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${esc(button.label)}</a></p>` : ""}
<div style="font-size:12px;color:#9ca3af;margin-top:26px">${esc(footer)}</div>
</td></tr></table>
</td></tr></table>
</body></html>`;
  const text = [
    sender,
    "",
    heading,
    "",
    ...paragraphs.flatMap((t) => [t, ""]),
    ...facts.map(([k, v]) => `${k}: ${v}`),
    ...(facts.length ? [""] : []),
    ...(button ? [`${button.label}: ${button.url}`, ""] : []),
    footer,
  ].join("\n");
  return { html, text };
}
