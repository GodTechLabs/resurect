/** Page geometry, outline extraction and text transforms for the rich text editor. */

export interface PageSize { label: string; w: number; h: number }

/** Dimensions in CSS pixels at 96 dpi. */
export const PAGE_SIZES: Record<string, PageSize> = {
  letter: { label: "Letter (8.5 × 11in)", w: 816, h: 1056 },
  a4: { label: "A4 (210 × 297mm)", w: 794, h: 1123 },
  legal: { label: "Legal (8.5 × 14in)", w: 816, h: 1344 },
  a5: { label: "A5 (148 × 210mm)", w: 559, h: 794 },
  tabloid: { label: "Tabloid (11 × 17in)", w: 1056, h: 1632 },
};

export const MARGIN_PRESETS: Record<string, { label: string; top: number; right: number; bottom: number; left: number }> = {
  normal: { label: "Normal (1in)", top: 96, right: 96, bottom: 96, left: 96 },
  narrow: { label: "Narrow (0.5in)", top: 48, right: 48, bottom: 48, left: 48 },
  moderate: { label: "Moderate", top: 96, right: 72, bottom: 96, left: 72 },
  wide: { label: "Wide (2in)", top: 96, right: 192, bottom: 96, left: 192 },
  none: { label: "None", top: 24, right: 24, bottom: 24, left: 24 },
};

export interface PageSetup {
  size: keyof typeof PAGE_SIZES;
  orientation: "portrait" | "landscape";
  margin: keyof typeof MARGIN_PRESETS;
}

export const DEFAULT_SETUP: PageSetup = { size: "letter", orientation: "portrait", margin: "normal" };

export function pageBox(setup: PageSetup) {
  const s = PAGE_SIZES[setup.size] ?? PAGE_SIZES.letter;
  const landscape = setup.orientation === "landscape";
  const m = MARGIN_PRESETS[setup.margin] ?? MARGIN_PRESETS.normal;
  return { w: landscape ? s.h : s.w, h: landscape ? s.w : s.h, margin: m };
}

/* ───────────── outline ───────────── */

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  top: number;
}

/** Reads headings straight out of the live editor DOM and tags them for jumping. */
export function readOutline(root: HTMLElement | null): OutlineItem[] {
  if (!root) return [];
  const out: OutlineItem[] = [];
  root.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((el, i) => {
    const text = (el.textContent ?? "").trim();
    if (!text) return;
    const id = el.getAttribute("data-outline-id") ?? `h-${i}`;
    el.setAttribute("data-outline-id", id);
    out.push({
      id,
      level: Number(el.tagName[1]),
      text,
      top: (el as HTMLElement).offsetTop,
    });
  });
  return out;
}

/** Builds the HTML for a table of contents block. */
export function buildTocHtml(items: OutlineItem[]): string {
  if (!items.length) return "";
  const rows = items
    .map((h) => {
      const indent = (h.level - 1) * 22;
      return `<p style="margin:2px 0 2px ${indent}px"><span>${escapeHtml(h.text)}</span></p>`;
    })
    .join("");
  return `<h2>Contents</h2>${rows}<hr/>`;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  );
}

/* ───────────── text transforms ───────────── */

export type CaseMode = "upper" | "lower" | "title" | "sentence" | "toggle";

const SMALL_WORDS = new Set("a an and as at but by for if in nor of on or per the to v via vs".split(" "));

export function changeCase(text: string, mode: CaseMode): string {
  switch (mode) {
    case "upper":
      return text.toUpperCase();
    case "lower":
      return text.toLowerCase();
    case "toggle":
      return [...text]
        .map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()))
        .join("");
    case "title":
      return text.toLowerCase().replace(/\b[\p{L}'’]+/gu, (w, i: number) =>
        i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)
      );
    case "sentence":
      return text
        .toLowerCase()
        .replace(/(^\s*|[.!?]\s+)([\p{L}])/gu, (_m, pre: string, c: string) => pre + c.toUpperCase());
    default:
      return text;
  }
}

/* ───────────── dictation ───────────── */

type SpeechCtor = new () => SpeechRecognitionLike;
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export function speechSupported(): boolean {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export const DICTATION_LANGS = [
  { code: "en-US", label: "English (US)" },
  { code: "en-GB", label: "English (UK)" },
  { code: "fr-FR", label: "French" },
  { code: "es-ES", label: "Spanish" },
  { code: "pt-BR", label: "Portuguese" },
  { code: "ht-HT", label: "Haitian Creole" },
  { code: "de-DE", label: "German" },
  { code: "it-IT", label: "Italian" },
  { code: "ar-SA", label: "Arabic" },
  { code: "zh-CN", label: "Chinese" },
];

/** Starts dictation; returns a stop function. onText receives finalised phrases. */
export function startDictation(
  lang: string,
  onText: (text: string) => void,
  onError: (msg: string) => void,
  onEnd: () => void
): (() => void) | null {
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as SpeechCtor | undefined;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = false;

  let stopped = false;
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) onText(r[0].transcript);
    }
  };
  rec.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    onError(
      e.error === "not-allowed"
        ? "Microphone access was blocked. Allow it in your browser settings."
        : `Dictation error: ${e.error}`
    );
  };
  rec.onend = () => {
    // Chrome stops on its own after a pause; restart until the user stops it.
    if (stopped) { onEnd(); return; }
    try { rec.start(); } catch { onEnd(); }
  };

  try { rec.start(); } catch { return null; }

  return () => { stopped = true; rec.stop(); };
}
