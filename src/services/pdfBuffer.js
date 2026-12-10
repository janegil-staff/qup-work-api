// src/services/pdfBuffer.js
// A finished PDFKit document as a Buffer, e.g. to attach to an email.

export function pdfBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}
