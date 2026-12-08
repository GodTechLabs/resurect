/** Document analysis that runs entirely in the browser — no API key, no network. */

const STOPWORDS = new Set(`a about above after again against all am an and any are aren't as at be because been
before being below between both but by can't cannot could couldn't did didn't do does doesn't doing don't down
during each few for from further had hadn't has hasn't have haven't having he he'd he'll he's her here here's
hers herself him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself let's me more
most mustn't my myself no nor not of off on once only or other ought our ours ourselves out over own same shan't
she she'd she'll she's should shouldn't so some such than that that's the their theirs them themselves then there
there's these they they'd they'll they're they've this those through to too under until up very was wasn't we
we'd we'll we're we've were weren't what what's when when's where where's which while who who's whom why why's
with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves will just also may`
  .split(/\s+/).filter(Boolean));

const WEAK_WORDS = ["very", "really", "quite", "just", "actually", "basically", "literally",
  "simply", "somewhat", "rather", "perhaps", "maybe", "sort of", "kind of", "a lot of", "in order to"];

const PASSIVE_RE = /\b(?:am|is|are|was|were|be|been|being)\s+(\w+(?:ed|en))\b/gi;

export interface DocStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  sentences: number;
  paragraphs: number;
  readingMinutes: number;
  speakingMinutes: number;
  avgWordsPerSentence: number;
  longestSentence: number;
}

export interface Readability {
  flesch: number;
  grade: number;
  label: string;
}

export interface Issue {
  kind: "long-sentence" | "passive" | "repeated-word" | "weak-word" | "overused" | "double-space";
  message: string;
  detail: string;
  severity: "high" | "medium" | "low";
}

export function htmlToText(html: string): string {
  const el = document.createElement("div");
  el.innerHTML = html;
  el.querySelectorAll("p, div, h1, h2, h3, h4, h5, h6, li, br, tr").forEach((n) => n.append("\n"));
  return (el.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z’']+/g) ?? [];
}

function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  return (trimmed.match(/[aeiouy]{1,2}/g) ?? []).length || 1;
}

export function getStats(text: string): DocStats {
  const w = words(text);
  const sentences = splitSentences(text);
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const lengths = sentences.map((s) => (s.match(/[a-z’']+/gi) ?? []).length);
  return {
    words: w.length,
    characters: text.length,
    charactersNoSpaces: text.replace(/\s/g, "").length,
    sentences: sentences.length,
    paragraphs: paragraphs.length || (text.trim() ? 1 : 0),
    readingMinutes: Math.max(w.length ? 1 : 0, Math.round(w.length / 225)),
    speakingMinutes: Math.max(w.length ? 1 : 0, Math.round(w.length / 140)),
    avgWordsPerSentence: sentences.length ? Math.round((w.length / sentences.length) * 10) / 10 : 0,
    longestSentence: lengths.length ? Math.max(...lengths) : 0,
  };
}

export function getReadability(text: string): Readability {
  const w = words(text);
  const sentences = splitSentences(text);
  if (!w.length || !sentences.length) return { flesch: 0, grade: 0, label: "Not enough text" };
  const syl = w.reduce((n, word) => n + syllables(word), 0);
  const wps = w.length / sentences.length;
  const spw = syl / w.length;
  const flesch = Math.max(0, Math.min(100, Math.round((206.835 - 1.015 * wps - 84.6 * spw) * 10) / 10));
  const grade = Math.max(0, Math.round((0.39 * wps + 11.8 * spw - 15.59) * 10) / 10);
  const label =
    flesch >= 80 ? "Very easy — anyone can read this"
      : flesch >= 60 ? "Plain English — easy to read"
        : flesch >= 50 ? "Fairly readable"
          : flesch >= 30 ? "Difficult — dense sentences"
            : "Very difficult — heavy going";
  return { flesch, grade, label };
}

/** Extractive summary: scores sentences by how many high-value words they carry. */
export function summarise(text: string, maxSentences = 5): string[] {
  const sentences = splitSentences(text);
  if (sentences.length <= maxSentences) return sentences;

  const freq = new Map<string, number>();
  for (const w of words(text)) {
    if (STOPWORDS.has(w) || w.length < 3) continue;
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  const peak = Math.max(...freq.values(), 1);

  const scored = sentences.map((s, i) => {
    const ws = words(s).filter((w) => !STOPWORDS.has(w) && w.length >= 3);
    if (!ws.length) return { i, s, score: 0 };
    const sum = ws.reduce((n, w) => n + (freq.get(w) ?? 0) / peak, 0);
    // Favour sentences near the start, and penalise very short or very long ones.
    const position = 1 + (i < sentences.length * 0.2 ? 0.25 : 0);
    const lengthFit = ws.length < 5 ? 0.5 : ws.length > 45 ? 0.7 : 1;
    return { i, s, score: (sum / ws.length) * position * lengthFit };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
}

export function getKeywords(text: string, top = 12): { word: string; count: number }[] {
  const freq = new Map<string, number>();
  for (const w of words(text)) {
    if (STOPWORDS.has(w) || w.length < 4) continue;
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  return [...freq.entries()]
    .map(([word, count]) => ({ word, count }))
    .filter((k) => k.count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, top);
}

export function findIssues(text: string): Issue[] {
  const issues: Issue[] = [];
  const sentences = splitSentences(text);

  const long = sentences.filter((s) => (s.match(/[a-z’']+/gi) ?? []).length > 32);
  if (long.length) {
    issues.push({
      kind: "long-sentence",
      severity: long.length > sentences.length * 0.2 ? "high" : "medium",
      message: `${long.length} very long sentence${long.length > 1 ? "s" : ""}`,
      detail: `Over 32 words. First one starts: "${long[0].slice(0, 70)}…"`,
    });
  }

  const passive = [...text.matchAll(PASSIVE_RE)];
  if (passive.length > 2) {
    issues.push({
      kind: "passive",
      severity: passive.length > sentences.length * 0.3 ? "high" : "low",
      message: `${passive.length} possible passive constructions`,
      detail: `For example "${passive[0][0]}". Active voice usually reads stronger.`,
    });
  }

  const repeated = [...text.matchAll(/\b(\w{3,})\s+\1\b/gi)];
  if (repeated.length) {
    issues.push({
      kind: "repeated-word",
      severity: "high",
      message: `${repeated.length} doubled word${repeated.length > 1 ? "s" : ""}`,
      detail: `Such as "${repeated[0][0]}".`,
    });
  }

  const lower = text.toLowerCase();
  const weakHits = WEAK_WORDS
    .map((w) => ({ w, n: (lower.match(new RegExp(`\\b${w.replace(/ /g, "\\s+")}\\b`, "g")) ?? []).length }))
    .filter((h) => h.n > 0)
    .sort((a, b) => b.n - a.n);
  const weakTotal = weakHits.reduce((n, h) => n + h.n, 0);
  if (weakTotal > 2) {
    issues.push({
      kind: "weak-word",
      severity: weakTotal > 10 ? "medium" : "low",
      message: `${weakTotal} filler word${weakTotal > 1 ? "s" : ""}`,
      detail: `Most common: ${weakHits.slice(0, 3).map((h) => `"${h.w}" ×${h.n}`).join(", ")}. Cutting these tightens the writing.`,
    });
  }

  const total = words(text).length;
  const over = getKeywords(text, 50).filter((k) => total > 120 && k.count / total > 0.025);
  if (over.length) {
    issues.push({
      kind: "overused",
      severity: "low",
      message: `${over.length} overused word${over.length > 1 ? "s" : ""}`,
      detail: over.slice(0, 3).map((k) => `"${k.word}" ×${k.count}`).join(", "),
    });
  }

  const dbl = (text.match(/\S {2,}\S/g) ?? []).length;
  if (dbl) {
    issues.push({
      kind: "double-space",
      severity: "low",
      message: `${dbl} double space${dbl > 1 ? "s" : ""}`,
      detail: "Extra spaces between words.",
    });
  }

  return issues;
}

/**
 * Fixes the issues that can be corrected safely and automatically.
 * Walks text nodes only, so tags and attributes are never touched.
 */
export function autoClean(html: string): { html: string; fixes: number } {
  const root = document.createElement("div");
  root.innerHTML = html;
  let fixes = 0;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);

  for (const node of nodes) {
    const before = node.data;
    const after = before
      .replace(/\b(\w{3,})(\s+)\1\b/gi, "$1")      // doubled words: "the the" → "the"
      .replace(/(\S) {2,}(?=\S)/g, "$1 ")          // runs of spaces between words
      .replace(/ +([,.;:!?])/g, "$1")              // space before punctuation
      .replace(/([,.;:!?])(?=[A-Za-z])/g, "$1 ");  // missing space after punctuation
    if (after !== before) {
      node.data = after;
      fixes++;
    }
  }
  return { html: root.innerHTML, fixes };
}
