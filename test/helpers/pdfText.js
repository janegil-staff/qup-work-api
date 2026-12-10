// test/helpers/pdfText.js
// The text in a PDF made by pdfkit, good enough for tests: inflates the page streams and
// decodes the text pieces. One line per text operation.

import zlib from "node:zlib";

export function pdfText(pdf) {
  const raw = pdf.toString("latin1");
  const lines = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content;
    try {
      content = zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
    } catch {
      content = m[1];
    }
    // [<48656c> 20 <6c6f>] TJ  or  <48656c6c6f> Tj
    for (const op of content.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g)) {
      const hex = op[1] ? [...op[1].matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => h[1]).join("") : op[2];
      lines.push(Buffer.from(hex, "hex").toString("latin1"));
    }
  }
  return lines.join("\n");
}
