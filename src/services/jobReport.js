// src/services/jobReport.js
// The job report as a PDF: the job, the customer, the checklist, hours, materials, notes,
// photos and the customer's signature. Norwegian by default, English with lang "en".

import PDFDocument from "pdfkit";
import { useFonts } from "./pdfFonts.js";

const TIME_ZONE = "Europe/Oslo";

const WORDS = {
  nb: {
    title: "Arbeidsrapport", orgNo: "Org.nr.", customer: "Kunde", address: "Adresse", planned: "Planlagt", started: "Startet",
    completed: "Fullført", people: "Utført av", status: "Status", description: "Beskrivelse", checklist: "Sjekkliste",
    hours: "Timer", date: "Dato", person: "Person", time: "Tid", note: "Merknad", total: "Sum", perPerson: "Per person", materials: "Materialer",
    notes: "Notater", photos: "Bilder", photoCount: (n) => `${n} bilde${n === 1 ? "" : "r"} tatt på jobben.`, signature: "Kundens signatur",
    signedBy: "Signert av", noSignature: "Ikke signert.", none: "Ingen.", page: (i, n) => `Side ${i} av ${n}`, made: "Laget",
    statuses: { draft: "Utkast", scheduled: "Planlagt", in_progress: "Pågår", done: "Fullført", invoiced: "Fakturert", cancelled: "Avlyst" },
  },
  en: {
    title: "Job report", orgNo: "Org. no.", customer: "Customer", address: "Address", planned: "Planned", started: "Started",
    completed: "Completed", people: "Done by", status: "Status", description: "Description", checklist: "Checklist",
    hours: "Hours", date: "Date", person: "Person", time: "Time", note: "Note", total: "Total", perPerson: "Per person", materials: "Materials",
    notes: "Notes", photos: "Photos", photoCount: (n) => `${n} photo${n === 1 ? "" : "s"} taken on the job.`, signature: "Customer's signature",
    signedBy: "Signed by", noSignature: "Not signed.", none: "None.", page: (i, n) => `Page ${i} of ${n}`, made: "Made",
    statuses: { draft: "Draft", scheduled: "Scheduled", in_progress: "In progress", done: "Done", invoiced: "Invoiced", cancelled: "Cancelled" },
  },
};

export const REPORT_LANGUAGES = Object.keys(WORDS);

const GREY = "#6b7280";
const LINE = "#d1d5db";

/** "5:30" for 330 minutes. */
export const hoursText = (minutes) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * Writes the report into a new PDF and returns the document; pipe it to the response.
 * @param {{ company, job, workspace, lang?: "nb" | "en", now?: Date }} data
 *   job as from withRefs (customer and assignees with names), workspace from buildWorkspace
 */
export function jobReport({ company, job, workspace: ws, lang = "nb", now = new Date() }) {
  const w = WORDS[lang] || WORDS.nb;
  const locale = lang === "en" ? "en-GB" : "nb-NO";
  const when = (v) => (v ? new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, dateStyle: "short", timeStyle: "short" }).format(new Date(v)) : "");
  const dayText = (v) => (v ? new Intl.DateTimeFormat(locale, { timeZone: "UTC", dateStyle: "short" }).format(new Date(`${v}T00:00:00Z`)) : "");

  const doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true, info: { Title: `${w.title} #${job.number}`, Author: company.name } });
  useFonts(doc);
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;

  const heading = (text) => {
    if (doc.y > doc.page.height - 140) doc.addPage();
    doc.moveDown(0.8).font("bold").fontSize(12).fillColor("black").text(text, left);
    doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).strokeColor(LINE).stroke();
    doc.moveDown(0.5).font("regular").fontSize(10);
  };
  const row = (label, value) => {
    if (!value) return;
    const y = doc.y;
    doc.font("regular").fontSize(10).fillColor(GREY).text(label, left, y, { width: 90 });
    doc.fillColor("black").text(value, left + 95, y, { width: width - 95 });
  };
  /** A table row with columns as [text, width share]. */
  const cells = (cols, { bold = false } = {}) => {
    if (doc.y > doc.page.height - 80) doc.addPage();
    const y = doc.y;
    let x = left;
    let bottom = y;
    doc.font(bold ? "bold" : "regular").fontSize(10).fillColor("black");
    for (const [text, share] of cols) {
      const cw = width * share;
      doc.text(String(text ?? ""), x, y, { width: cw - 6 });
      bottom = Math.max(bottom, doc.y);
      x += cw;
    }
    doc.x = left;
    doc.y = bottom + 3;
  };
  const none = () => doc.fillColor(GREY).text(w.none, left).fillColor("black");

  // ── Top: company and job ──
  doc.font("bold").fontSize(18).text(w.title);
  doc.font("regular").fontSize(10).fillColor(GREY).text([company.name, company.orgNumber && `${w.orgNo} ${company.orgNumber}`].filter(Boolean).join(" · "));
  doc.moveDown(0.8).fillColor("black").font("bold").fontSize(14).text(`#${job.number} ${job.title}`);
  doc.moveDown(0.4);
  const a = job.address || {};
  const address = [a.street, [a.postalCode, a.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  row(w.customer, [job.customer?.name, job.customer?.phone, job.customer?.email].filter(Boolean).join(" · "));
  row(w.address, address);
  row(w.planned, job.scheduledStart && [when(job.scheduledStart), job.scheduledEnd && when(job.scheduledEnd)].filter(Boolean).join(" – "));
  row(w.started, when(job.startedAt));
  row(w.completed, when(job.completedAt));
  row(w.people, (job.assignees || []).map((p) => p.name).filter(Boolean).join(", "));
  row(w.status, w.statuses[job.status] || job.status);

  if (job.description) {
    heading(w.description);
    doc.text(job.description, left, doc.y, { width });
  }

  heading(`${w.checklist} (${ws.checklistDone}/${ws.checklist.length})`);
  if (!ws.checklist.length) none();
  for (const c of ws.checklist) cells([[c.done ? "[x]" : "[ ]", 0.06], [c.text, 0.56], [c.done ? [c.doneBy?.name, when(c.doneAt)].filter(Boolean).join(", ") : "", 0.38]]);

  heading(w.hours);
  if (!ws.hours.entries.length) none();
  else {
    cells([[w.date, 0.18], [w.person, 0.3], [w.time, 0.12], [w.note, 0.4]], { bold: true });
    for (const h of ws.hours.entries) cells([[dayText(h.date), 0.18], [h.user?.name, 0.3], [hoursText(h.minutes), 0.12], [h.note, 0.4]]);
    const perPerson = ws.hours.byUser.length > 1 ? ws.hours.byUser : [];
    perPerson.forEach((p, i) => cells([[i === 0 ? w.perPerson : "", 0.18], [p.user?.name, 0.3], [hoursText(p.minutes), 0.12], ["", 0.4]]));
    cells([[w.total, 0.18], ["", 0.3], [hoursText(ws.hours.totalMinutes), 0.12], ["", 0.4]], { bold: true });
  }

  heading(w.materials);
  if (!ws.materials.length) none();
  for (const m of ws.materials) cells([[[m.quantity, m.unit].filter((v) => v !== undefined && v !== null && v !== "").join(" "), 0.18], [m.name, 0.42], [m.note, 0.4]]);

  heading(w.notes);
  if (!ws.notes.length) none();
  for (const n of ws.notes) {
    doc.fillColor(GREY).text([when(n.createdAt), n.author?.name].filter(Boolean).join(" · "), left).fillColor("black");
    doc.text(n.text, left, doc.y, { width }).moveDown(0.4);
  }

  heading(w.photos);
  if (!ws.photos.length) none();
  else {
    doc.text(w.photoCount(ws.photos.length), left);
    for (const p of ws.photos.filter((x) => x.caption)) doc.text(`– ${p.caption}`, left + 10);
  }

  heading(w.signature);
  const sig = ws.signature;
  if (!sig) doc.fillColor(GREY).text(w.noSignature, left).fillColor("black");
  else {
    try {
      if (doc.y > doc.page.height - 170) doc.addPage();
      doc.image(Buffer.from(sig.image.split(",")[1], "base64"), left, doc.y, { fit: [220, 90] });
      doc.y += 95;
    } catch {
      // a broken image: the name and time are still shown
    }
    doc.text([`${w.signedBy} ${sig.signedBy ?? ""}`.trim(), when(sig.signedAt)].filter(Boolean).join(", "), left);
  }

  // ── Footer on every page ──
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // writing in the margin must not add a page
    doc.font("regular").fontSize(8).fillColor(GREY);
    doc.text(`${company.name} · #${job.number} · ${w.made} ${when(now)}`, left, doc.page.height - 35, { width: width / 2, lineBreak: false });
    doc.text(w.page(i + 1, range.count), left + width / 2, doc.page.height - 35, { width: width / 2, align: "right", lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return doc;
}
