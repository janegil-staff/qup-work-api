// test/helpers/pdfText.js
// The text in a PDF made by PDFKit, good enough for tests. Our PDFs embed a font, so the
// text is glyph numbers; each font's ToUnicode map turns them back into letters.
// One line per text operation.

import zlib from "node:zlib";

const hexToText = (hex) => {
  // UTF-16BE, as in ToUnicode maps
  const bytes = Buffer.from(hex, "hex");
  let out = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode(bytes.readUInt16BE(i));
  return out;
};

/** glyph number → text, from a ToUnicode CMap. */
function parseCMap(cmap) {
  const map = new Map();
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F\s]+>)/g)) {
      const from = parseInt(m[1], 16);
      const to = parseInt(m[2], 16);
      if (m[3].startsWith("[")) {
        // an entry can hold several characters, like <0066 006c> for the "fl" ligature
        [...m[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].forEach((v, i) => map.set(from + i, hexToText(v[1].replace(/\s/g, ""))));
      } else {
        const start = parseInt(m[3].slice(1, -1), 16);
        for (let g = from; g <= to; g++) map.set(g, String.fromCharCode(start + g - from));
      }
    }
  }
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1], 16), hexToText(m[2]));
  }
  return map;
}

export function pdfText(pdf) {
  const raw = pdf.toString("latin1");
  const streams = new Map(); // object number → inflated stream
  for (const m of raw.matchAll(/(\d+) 0 obj\s*<<((?:(?!endobj)[\s\S])*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content;
    try {
      content = zlib.inflateSync(Buffer.from(m[3], "latin1")).toString("latin1");
    } catch {
      content = m[3];
    }
    streams.set(m[1], content);
  }
  // font resource name (/F2) → its glyph map
  const fonts = new Map();
  for (const m of raw.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
    const font = raw.match(new RegExp(`\\n${m[2]} 0 obj\\s*<<([\\s\\S]*?)>>\\s*endobj`));
    const toUnicode = font?.[1].match(/\/ToUnicode (\d+) 0 R/);
    if (toUnicode && streams.has(toUnicode[1])) fonts.set(m[1], parseCMap(streams.get(toUnicode[1])));
  }

  const lines = [];
  for (const content of streams.values()) {
    let font = null;
    for (const op of content.matchAll(/\/(F\d+) [\d.]+ Tf|\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g)) {
      if (op[1]) {
        font = fonts.get(op[1]) ?? null;
        continue;
      }
      const hex = op[2] !== undefined ? [...op[2].matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => h[1]).join("") : op[3];
      if (font) {
        let text = "";
        for (let i = 0; i < hex.length; i += 4) text += font.get(parseInt(hex.slice(i, i + 4), 16)) ?? "?";
        lines.push(text);
      } else {
        lines.push(Buffer.from(hex, "hex").toString("latin1")); // a built-in font
      }
    }
  }
  return lines.join("\n");
}
