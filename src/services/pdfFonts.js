// src/services/pdfFonts.js
// The fonts in our PDFs. PDF's built-in Helvetica only knows Western European letters, so
// names like "Łukasz Wójcik", "Žemaitė" or "Олена", and signs like m², would come out blank.
// DejaVu Sans covers Latin, Polish, Lithuanian, Cyrillic, Greek and more; only the letters
// used are embedded, so the files stay small.

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const FONTS = {
  regular: require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"),
  bold: require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"),
};

/** Registers the fonts on a PDFKit document as "regular" and "bold", and starts in regular. */
export function useFonts(doc) {
  doc.registerFont("regular", FONTS.regular);
  doc.registerFont("bold", FONTS.bold);
  doc.font("regular");
  return doc;
}
