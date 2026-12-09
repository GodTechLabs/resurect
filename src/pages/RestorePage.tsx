import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowLeft, Check, Download, FileText, Loader2, Plus, Sparkles, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { PDFDocument } from "pdf-lib";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import {
  DEFAULTS, DEFAULT_TUNE, PRESETS, aiAvailable, aiRestore, aiTranscribe, exactRestore, loadFiles, normalizeDocument, ocrPages,
  assessScan, profileDocument, rotatedPage, suggestTune, toBlob, toCanvas,
  type DocScale, type PageSize, type PageInput, type PageReport, type Settings, type Tune,
} from "@/lib/restore";
import { TEXT_FORMATS, download, textExport, type TextFormat } from "@/lib/export-formats";

type Page = PageInput & { ocrHtml?: string; id: number; restored?: string; preview?: string; working?: boolean; error?: string; report?: PageReport };
type Format = "pdf" | "png" | "jpeg" | "webp" | TextFormat;

const IMAGE_FORMATS: [Format, string][] = [["pdf", "PDF"], ["png", "PNG image"], ["jpeg", "JPEG image"], ["webp", "WEBP image"]];
const isText = (f: Format): f is TextFormat => TEXT_FORMATS.some(([v]) => v === f);
let nextId = 1;

/** One-click starting points for the Document engine. Everything stays adjustable afterwards. */
const DOC_PRESETS: { id: string; label: string; hint: string; opts: Partial<Settings>; tune: Partial<Tune> }[] = [
  { id: "faded", label: "Faded ink", hint: "Pale, washed-out writing", opts: { mode: "deep", paper: "white" }, tune: { ink: 280, contrast: 130, cleanup: 120 } },
  { id: "yellow", label: "Yellowed paper", hint: "Aged paper, keep it readable", opts: { mode: "standard", paper: "cream" }, tune: { ink: 140, warmth: 25, cleanup: 130 } },
  { id: "photocopy", label: "Noisy photocopy", hint: "Grain and specks", opts: { mode: "standard", paper: "white", colorMode: "grayscale" }, tune: { denoise: 260, despeckle: 100, contrast: 125, sharpen: 80 } },
  { id: "phone", label: "Phone photo", hint: "Shadows and uneven light", opts: { mode: "standard", paper: "white", straighten: true }, tune: { lighting: 100, ink: 170, contrast: 115, sharpen: 120 } },
  { id: "book", label: "Book / bound scan", hint: "Gutter shadow and bleed", opts: { mode: "standard", paper: "original" }, tune: { lighting: 100, showThrough: 40, cleanup: 120 } },
  { id: "ghost", label: "Show-through", hint: "Text visible from the back of the sheet", opts: { mode: "standard", paper: "white" }, tune: { showThrough: 80, cleanup: 150, ink: 120 } },
];

function Chips<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {items.map(([v, label]) => (
        <button key={v} type="button" onClick={() => onChange(v)} aria-pressed={value === v}
          className={cn("rounded-lg border px-2 py-2 text-xs font-medium", value === v ? "bg-emerald-600 border-emerald-600 text-white" : "border-gray-200 dark:border-gray-700")}>
          {label}
        </button>
      ))}
    </div>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="space-y-1.5">
    <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">{label}</p>
    {children}
  </div>
);

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={cn("flex items-center gap-3 cursor-pointer", disabled && "opacity-40")}>
      <span className="flex-1"><span className="block text-sm">{label}</span><span className="block text-xs text-gray-400">{hint}</span></span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
    </label>
  );
}

export function RestorePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [opts, setOpts] = useState<Settings>(DEFAULTS);
  const [preset, setPreset] = useState<string | null>(null);
  const [tab, setTab] = useState<"restore" | "page">("restore");
  const [engine, setEngine] = useState<"ai" | "exact" | "document">("document");
  const [scale, setScale] = useState<DocScale>(1);
  const [tune, setTune] = useState<Tune>(DEFAULT_TUNE);
  const [trim, setTrim] = useState(0);
  const [pageSize, setPageSize] = useState<PageSize>("keep");
  const [skipBlank, setSkipBlank] = useState(true);
  const [suggestion, setSuggestion] = useState<string[]>([]);
  const [docPreset, setDocPreset] = useState<string | null>(null);
  const [docNotes, setDocNotes] = useState<string[]>([]);
  const [ai, setAi] = useState<boolean | null>(null);
  const [busy, setBusy] = useState("");
  const [split, setSplit] = useState(50);
  const [format, setFormat] = useState<Format>("pdf");

  useEffect(() => { void aiAvailable().then((ok) => { setAi(ok); if (ok) setEngine("ai"); }); }, []);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { setOpts((o) => ({ ...o, [k]: v })); setPreset(null); };
  const patch = (id: number, p: Partial<Page>) => setPages((ps) => ps.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const current = pages.find((p) => p.id === sel) ?? pages[0];
  const done = pages.filter((p) => p.restored);
  const scan = assessScan(pages);
  const usable = done.filter((p) => !(skipBlank && p.report?.blank));
  const title = pages[0]?.name ?? "Document";

  async function add(list: FileList | File[] | null) {
    const files = [...(list ?? [])];
    if (!files.length) return;
    setBusy("Opening your files…");
    const { pages: loaded, errors } = await loadFiles(files);
    errors.forEach((e) => toast.error(e));
    setPages((ps) => [...ps, ...loaded.map((p) => ({ ...p, id: nextId++ }))]);
    setBusy("");
  }

  /** Reads every scanned page once, so we can say how editable it is. The text is kept for the editable export. */
  async function checkEditability() {
    const todo = pages.filter((p) => p.kind !== "digital");
    if (!todo.length) return;
    try {
      const results: { id: number; c: number; w: number }[] = [];
      const html = await ocrPages(todo.map((p) => p.url), setBusy, (i, c, w) => results.push({ id: todo[i].id, c, w }));
      setPages((ps) => ps.map((x) => {
        const i = todo.findIndex((t) => t.id === x.id);
        const r = results.find((q) => q.id === x.id);
        return i < 0 || !r ? x : { ...x, ocrHtml: html[i], readability: Math.round(r.c), words: r.w };
      }));
    } catch (e) { toast.error((e as Error).message); }
    setBusy("");
  }

  /** Turns a page a quarter turn (a copy; the file you added is never changed). */
  async function rotate(id: number) {
    const p = pages.find((x) => x.id === id);
    if (!p) return;
    try {
      const next = await rotatedPage(p);
      patch(id, { ...next, restored: undefined, report: undefined, preview: undefined, ocrHtml: undefined, readability: undefined, words: undefined });
    } catch (e) { toast.error((e as Error).message); }
  }

  /** Measures the pages and sets the sliders to suit them, explaining each choice. */
  async function autoSuggest() {
    if (!pages.length) return;
    try {
      const profiles = await profileDocument(pages.map((p) => p.url), opts.straighten, setBusy);
      const { tune: t, notes } = suggestTune(profiles);
      setTune({ ...DEFAULT_TUNE, ...t });
      setSuggestion(notes);
      setDocPreset(null);
    } catch (e) { toast.error((e as Error).message); }
    setBusy("");
  }

  /** Document engine: every page is measured first and treated with the same targets. */
  async function restoreDocument(all: Page[]) {
    setDocNotes([]);
    all.forEach((p) => patch(p.id, { working: true, error: undefined, restored: undefined, preview: undefined, report: undefined }));
    await new Promise((r) => setTimeout(r, 30));
    try {
      const { summary } = await normalizeDocument(all.map((p) => p.url), opts, scale, tune, { trim, size: pageSize }, setBusy, (i, url, report) => {
        patch(all[i].id, { restored: url, report, working: false });
        setSel(all[i].id);
      });
      setDocNotes(summary);
    } catch (e) {
      all.forEach((p) => patch(p.id, { working: false, error: (e as Error).message }));
    }
    setBusy("");
  }

  async function restore(queue: Page[]) {
    if (engine === "document") return restoreDocument(pages);
    setDocNotes([]);
    for (const [i, p] of queue.entries()) {
      setBusy(`Restoring page ${i + 1} of ${queue.length}…`);
      setSel(p.id);
      patch(p.id, { working: true, error: undefined, restored: undefined, preview: undefined });
      await new Promise((r) => setTimeout(r, 30)); // let the spinner paint
      try {
        const restored = engine === "ai"
          ? await aiRestore(p.blob, { ...opts, orientation: p.orientation }, (preview) => patch(p.id, { preview }))
          : await exactRestore(p.url, opts);
        patch(p.id, { restored, working: false });
      } catch (e) {
        patch(p.id, { working: false, error: (e as Error).message });
      }
    }
    setBusy("");
  }

  /** The wording is always read from the ORIGINAL scan, never from the AI-redrawn image. */
  async function editableHtml(): Promise<string> {
    let texts: string[] | null = null;
    if (ai) {
      try {
        texts = [];
        for (const [i, p] of done.entries()) {
          setBusy(`Transcribing page ${i + 1} of ${done.length}…`);
          texts.push(await aiTranscribe(await toBlob(await toCanvas(p.url, 2000), "image/jpeg")));
        }
      } catch (e) {
        toast.error(`${(e as Error).message} Using on-device reading instead.`);
        texts = null;
      }
    }
    if (!texts) {
      // Real text from digital pages, cached reading from the check, and a fresh reading only for what is left.
      const need = done.filter((p) => !p.embedded && !p.ocrHtml);
      const fresh = need.length ? await ocrPages(need.map((p) => p.url), setBusy) : [];
      texts = done.map((p) => p.embedded ?? p.ocrHtml ?? fresh[need.indexOf(p)] ?? "");
    }
    // Signatures and stamps cannot be typed, so each restored page travels with its text.
    const scans: string[] = [];
    for (const p of done) scans.push((await toCanvas(p.restored!, 1000)).toDataURL("image/jpeg", 0.8));
    return texts.join("<hr>") + "<h2>Restored pages</h2>" + scans.map((s) => `<img src="${s}">`).join("");
  }

  /** The restored pages as one PDF, sized like normal paper. */
  async function buildPdf(): Promise<Blob> {
    const pdf = await PDFDocument.create();
    if (engine === "document" && docNotes.length) {
      // Restoration record travels inside the file.
      pdf.setProducer("Resurect Document Normalization");
      pdf.setSubject(`Restored copy. ${docNotes.join(" ")}`.slice(0, 1500));
      pdf.setKeywords(["restored", "normalized", `strength-${opts.mode}`, `paper-${opts.paper}`, `scale-${scale}x`]);
    }
    for (const p of usable) {
      const c = await toCanvas(p.restored!, engine === "document" && scale > 1 ? 3600 : 2400);
      const img = await pdf.embedJpg(await (await toBlob(c, "image/jpeg")).arrayBuffer());
      const width = img.width > img.height ? 792 : 612;
      const height = (img.height * width) / img.width;
      pdf.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
    }
    return new Blob([(await pdf.save()) as BlobPart], { type: "application/pdf" });
  }

  /** Saves the revived file into Resurect and opens it with Edit text switched on. */
  async function openRevived() {
    try {
      setBusy("Saving your revived file…");
      const safe = title.replace(/[^\w-]+/g, "-").slice(0, 60) || "document";
      const path = `${user!.id}/${Date.now()}-${safe}.pdf`;
      const upload = await supabase.storage.from("resurect-files").upload(path, await buildPdf(), { contentType: "application/pdf" });
      if (upload.error) throw upload.error;
      const { data, error } = await supabase.from("resurect_documents")
        .insert({ user_id: user!.id, title: `${title} (restored)`, type: "pdf", content: "", word_count: 0, storage_path: path })
        .select("id").single();
      if (error) throw error;
      navigate(`/doc/${data.id}`, { state: { editText: true } });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy("");
  }

  async function openInEditor() {
    try {
      const content = await editableHtml();
      const words = new DOMParser().parseFromString(content, "text/html").body.textContent?.split(/\s+/).filter(Boolean).length ?? 0;
      const { data, error } = await supabase.from("resurect_documents")
        .insert({ user_id: user!.id, title: `${title} (restored)`, type: "text", content, word_count: words }).select("id").single();
      if (error) throw error;
      navigate(`/doc/${data.id}`);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy("");
    }
  }

  async function save() {
    try {
      setBusy("Preparing your file…");
      if (isText(format)) {
        download(await textExport(await editableHtml(), format, title), `${title}.${format}`);
      } else if (format === "pdf") {
        download(await buildPdf(), `${title}-restored.pdf`);
      } else {
        for (const p of done) {
          download(await toBlob(await toCanvas(p.restored!, 3000), `image/${format}`), `${p.name}-restored.${format === "jpeg" ? "jpg" : format}`);
        }
      }
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy("");
  }

  const shown = current?.restored ?? current?.preview;
  const exact = engine !== "ai"; // true for the engines that never use AI

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100">
      <header className="flex items-center gap-3 px-4 py-3 border-b border-gray-200 dark:border-gray-800">
        <Link to="/" aria-label="Back" className="text-gray-500"><ArrowLeft className="h-5 w-5" /></Link>
        <h1 className="font-bold">Doc Revival</h1>
        <p className="text-xs text-gray-400 hidden sm:block">Bring faded, stained or blurry pages back to life.</p>
      </header>

      <main className="mx-auto max-w-6xl p-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="space-y-3">
          <input ref={input} type="file" multiple accept="image/*,.pdf" className="hidden"
            onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ""; }} />
          {!current ? (
            <button type="button" onClick={() => input.current?.click()}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add(e.dataTransfer.files); }}
              className="w-full aspect-[4/3] flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-700">
              {busy ? <Loader2 className="h-9 w-9 animate-spin text-emerald-500" /> : <Upload className="h-9 w-9 text-emerald-500" />}
              <span className="font-semibold">{busy || "Drop your old documents here"}</span>
              <span className="text-xs text-gray-400">Photos, scans or PDFs, several at once</span>
            </button>
          ) : (
            <div className="relative overflow-hidden rounded-xl bg-gray-200 dark:bg-gray-800 select-none">
              <img src={current.url} alt="Original page" className="block w-full" />
              {shown && (
                <img src={shown} alt="Restored page" style={current.restored ? { clipPath: `inset(0 0 0 ${split}%)` } : undefined}
                  className={cn("absolute inset-0 h-full w-full object-contain bg-gray-200 dark:bg-gray-800", !current.restored && "opacity-70 blur-[2px]")} />
              )}
              {!current.working && !busy && (
                <button type="button" onClick={() => void rotate(current.id)} aria-label="Rotate page"
                  className="absolute left-2 bottom-2 z-10 rounded-full bg-black/70 text-white text-[11px] px-2.5 py-1">⟳ Rotate</button>
              )}
              {current.working && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="flex items-center gap-2 rounded-full bg-black/80 text-white text-sm px-4 py-2"><Loader2 className="h-4 w-4 animate-spin" /> Restoring…</span>
                </div>
              )}
              {current.restored && (
                <>
                  <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-emerald-500" style={{ left: `${split}%` }} />
                  <span className="absolute left-2 top-2 text-[11px] rounded bg-black/80 text-white px-2 py-0.5">Before</span>
                  <span className="absolute right-2 top-2 text-[11px] rounded bg-emerald-600 text-white px-2 py-0.5">After</span>
                  <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))}
                    aria-label="Compare before and after" className="absolute inset-0 h-full w-full opacity-0 cursor-ew-resize" />
                </>
              )}
            </div>
          )}
          {current?.error && <p className="text-sm text-red-500">{current.error}</p>}
          {current?.report && (
            <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2 text-xs">
              <p className="font-semibold text-sm">What was done to this page</p>
              <ul className="list-disc pl-4 space-y-0.5 text-gray-600 dark:text-gray-300">
                {current.report.operations.map((o) => <li key={o}>{o}</li>)}
              </ul>
              <div className="grid grid-cols-3 gap-2 text-[11px] text-gray-500">
                <span>Lighting spread<br /><b>{(current.report.before.unevenness * 100).toFixed(0)}% → {(current.report.after.unevenness * 100).toFixed(0)}%</b></span>
                <span>Ink darkness<br /><b>{(current.report.before.ink * 100).toFixed(0)}% → {(current.report.after.ink * 100).toFixed(0)}%</b></span>
                <span>Paper grain<br /><b>{(current.report.before.noise * 100).toFixed(1)}% → {(current.report.after.noise * 100).toFixed(1)}%</b></span>
              </div>
              <p className="text-[11px] text-gray-400">Dark marks kept: {(current.report.inkRetained * 100).toFixed(1)}%</p>
              {current.report.warnings.map((w) => <p key={w} className="text-[11px] text-amber-600">{w}</p>)}
              {docNotes.length > 0 && (
                <div className="border-t border-gray-200 dark:border-gray-700 pt-2">
                  <p className="font-semibold text-sm mb-1">Whole document</p>
                  <ul className="list-disc pl-4 space-y-0.5 text-gray-600 dark:text-gray-300">{docNotes.map((n) => <li key={n}>{n}</li>)}</ul>
                </div>
              )}
              <p className="text-[11px] text-gray-400">Drag across the page above to compare before and after. A record of these steps is saved inside a downloaded PDF.</p>
            </div>
          )}
          {pages.length > 0 && (
            <div className="flex gap-3 overflow-x-auto py-2">
              {pages.map((p, i) => (
                <div key={p.id} className="relative shrink-0">
                  <button type="button" onClick={() => setSel(p.id)} aria-label={`Page ${i + 1}`}
                    className={cn("h-24 w-18 overflow-hidden rounded-lg border-2", current?.id === p.id ? "border-emerald-500" : "border-transparent")}>
                    <img src={p.restored ?? p.url} alt="" className="h-full w-full object-cover" />
                  </button>
                  <span className="absolute bottom-1 left-1 rounded-full bg-black/80 text-white text-[10px] h-4 min-w-4 px-1 flex items-center justify-center">
                    {p.restored ? <Check className="h-3 w-3" /> : p.error ? <AlertCircle className="h-3 w-3" /> : i + 1}
                  </span>
                  {p.kind && (
                    <span title={p.readability !== undefined ? `Readability ${p.readability}%` : undefined}
                      className={cn("absolute bottom-1 right-1 rounded-full text-[9px] px-1.5 h-4 flex items-center text-white",
                        p.kind === "digital" ? "bg-emerald-600" : p.readability !== undefined && p.readability < 60 ? "bg-amber-600" : "bg-slate-600")}>
                      {p.kind === "digital" ? "Text" : p.readability !== undefined ? `${p.readability}%` : p.kind === "photo" ? "Photo" : "Scan"}
                    </span>
                  )}
                  <button type="button" disabled={!!busy} aria-label="Remove page" onClick={() => setPages((ps) => ps.filter((x) => x.id !== p.id))}
                    className="absolute -top-1.5 -right-1.5 rounded-full bg-white dark:bg-gray-700 shadow p-0.5"><X className="h-3 w-3" /></button>
                </div>
              ))}
              <button type="button" onClick={() => input.current?.click()} aria-label="Add pages"
                className="h-24 w-18 shrink-0 rounded-lg border-2 border-dashed border-gray-300 dark:border-gray-700 flex items-center justify-center"><Plus className="h-5 w-5" /></button>
            </div>
          )}
          {scan && (
            <div role="status" className={cn("rounded-xl border p-3 text-xs space-y-1.5",
              scan.tone === "good" ? "border-emerald-500/50" : scan.tone === "warn" ? "border-amber-500/60" : "border-gray-300 dark:border-gray-700")}>
              <p className="text-sm font-semibold">{scan.headline}</p>
              <ul className="list-disc pl-4 space-y-0.5 text-gray-500">{scan.details.map((d) => <li key={d}>{d}</li>)}</ul>
              {scan.needsOcr > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" disabled={!!busy} onClick={() => void checkEditability()}
                    className="rounded-lg bg-emerald-600 text-white font-semibold px-3 py-1.5 disabled:opacity-40">Check editability</button>
                  <button type="button" disabled={!!busy} onClick={() => { setEngine("document"); void autoSuggest(); }}
                    className="rounded-lg border border-emerald-500 text-emerald-600 font-semibold px-3 py-1.5 disabled:opacity-40">Prepare for editing</button>
                </div>
              )}
              <p className="text-[11px] text-gray-400">Reading happens on your device. Check the text against the page before you rely on it.</p>
            </div>
          )}
        </section>

        <aside className="space-y-5">
          <Field label="Engine">
            <div className="grid grid-cols-3 gap-1.5">
              {([["ai", "AI rebuild", "Redraws the page"], ["exact", "Exact", "Adjusts pixels"], ["document", "Document", "Matches all pages"]] as const).map(([v, label, hint]) => (
                <button key={v} type="button" disabled={v === "ai" && !ai} onClick={() => setEngine(v)} aria-pressed={engine === v}
                  className={cn("rounded-lg border px-2 py-2 text-left disabled:opacity-40", engine === v ? "border-emerald-500 ring-1 ring-emerald-500" : "border-gray-200 dark:border-gray-700")}>
                  <span className="block text-xs font-semibold">{label}</span><span className="block text-[11px] text-gray-400">{hint}</span>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-gray-400">
              {ai === null ? "Checking AI…" : !ai ? "AI rebuild is not set up on the server yet. Exact mode works now." : engine === "ai"
                ? "The AI is told never to change wording, and to keep signatures and stamps. It can still make mistakes, so compare before relying on it."
                : engine === "document"
                  ? "Measures every page first, then gives them all the same paper, lighting and ink strength. Cannot add or change any text. Runs on your device."
                  : "Cannot add or change any text. Runs on your device."}
            </p>
          </Field>

          <Field label="Preset">
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button key={p.id} type="button" onClick={() => { setOpts((o) => ({ ...o, ...p.opts })); setPreset(p.id); }}
                  className={cn("rounded-full border px-3 py-1 text-xs", preset === p.id ? "bg-emerald-600 border-emerald-600 text-white" : "border-gray-200 dark:border-gray-700")}>
                  {p.label}
                </button>
              ))}
            </div>
          </Field>

          {engine === "document" && (
            <Field label="Document type">
              <div className="flex flex-wrap gap-1.5">
                {DOC_PRESETS.map((p) => (
                  <button key={p.id} type="button" title={p.hint}
                    onClick={() => { setOpts((o) => ({ ...o, ...p.opts })); setTune({ ...DEFAULT_TUNE, ...p.tune }); setDocPreset(p.id); setSuggestion([]); }}
                    className={cn("rounded-full border px-3 py-1 text-xs", docPreset === p.id ? "bg-emerald-600 border-emerald-600 text-white" : "border-gray-200 dark:border-gray-700")}>
                    {p.label}
                  </button>
                ))}
              </div>
              <button type="button" disabled={!pages.length || !!busy} onClick={() => void autoSuggest()}
                className="w-full rounded-lg border border-emerald-500 text-emerald-600 text-xs font-semibold py-2 disabled:opacity-40">
                Auto-suggest settings from my pages
              </button>
              {suggestion.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-gray-500">{suggestion.map((n) => <li key={n}>{n}</li>)}</ul>
              )}
            </Field>
          )}

          <div className="flex border-b border-gray-200 dark:border-gray-700">
            {(["restore", "page"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)}
                className={cn("flex-1 pb-2 text-sm font-semibold capitalize", tab === t ? "border-b-2 border-emerald-500" : "text-gray-400")}>{t}</button>
            ))}
          </div>
          {tab === "restore" ? (
            <div className="space-y-4">
              <Field label="Strength"><Chips value={opts.mode} onChange={(v) => set("mode", v)} items={[["gentle", "Gentle"], ["standard", "Standard"], ["deep", "Deep"]]} /></Field>
              <Field label="Color"><Chips value={opts.colorMode} onChange={(v) => set("colorMode", v)} items={[["original", "Original"], ["grayscale", "Grayscale"], ["bw", "B & W"]]} /></Field>
              <Field label="Detail"><Chips value={opts.quality} onChange={(v) => set("quality", v)} items={[["medium", "Fast"], ["high", "High"], ["max", "Max"]]} /></Field>
              {engine === "document" && (
                <Field label="Resolution">
                  <Chips value={String(scale) as "1" | "1.5" | "2"} onChange={(v) => setScale(Number(v) as DocScale)} items={[["1", "Original"], ["1.5", "1.5×"], ["2", "2×"]]} />
                  <p className="text-[11px] text-gray-400">Enlarges smoothly. It cannot add detail or text that is not already on the page.</p>
                </Field>
              )}
              {engine === "document" && (
                <>
                  <Field label="Trim empty margins">
                    <Chips value={String(trim) as "0" | "0.02" | "0.05" | "0.09"} onChange={(v) => setTrim(Number(v))} items={[["0", "Off"], ["0.02", "Tight"], ["0.05", "Normal"], ["0.09", "Loose"]]} />
                  </Field>
                  <Field label="Page size">
                    <Chips value={pageSize} onChange={setPageSize} items={[["keep", "Keep"], ["first", "Match first"], ["typical", "Typical"]]} />
                    <p className="text-[11px] text-gray-400">Gives every page the same dimensions. Nothing is cropped; short pages get paper-coloured margins.</p>
                  </Field>
                  <Toggle label="Leave out blank pages" hint="Pages with no content are skipped in the PDF" checked={skipBlank} onChange={setSkipBlank} />
                </>
              )}
              {engine === "document" && (
                <Field label="Fine tuning">
                  <div className="space-y-2.5">
                    {([
                      ["lighting", "Lighting correction", 0, 100, "Levels shadows and uneven light"],
                      ["ink", "Ink strength", 0, 500, "Darkens faded ink; above 100% pushes much harder"],
                      ["cleanup", "Paper cleanup", 0, 200, "Wipes stains, grain and show-through from paper only"],
                      ["contrast", "Contrast", 50, 300, "Ink against paper"],
                      ["brightness", "Brightness", -100, 100, "Lighter or darker overall"],
                      ["midtones", "Midtones", 50, 200, "The greys between ink and paper"],
                      ["denoise", "Noise reduction", 0, 500, "Smooths grain, keeps edges"],
                      ["sharpen", "Sharpness", 0, 500, "Crisper letter edges, no halos"],
                      ["showThrough", "Show-through", 0, 100, "Fades ghost text from the other side. Never touches real ink"],
                      ["despeckle", "Remove specks", 0, 200, "Dust and flecks. 0 = off. Letters are kept"],
                      ["saturation", "Colour strength", 0, 200, "Ink, stamps and photos; paper stays neutral"],
                      ["warmth", "Paper warmth", -100, 100, "Cooler white to warmer, yellowed paper"],
                    ] as const).map(([key, label, min, max, hint]) => (
                      <label key={key} className="block" title={hint}>
                        <span className="flex justify-between text-xs"><span>{label}</span><span className="tabular-nums text-gray-400">{tune[key]}{key === "brightness" || key === "warmth" ? "" : "%"}</span></span>
                        <input type="range" min={min} max={max} value={tune[key]} onChange={(e) => setTune((t) => ({ ...t, [key]: Number(e.target.value) }))}
                          aria-label={label} className="w-full accent-emerald-600" />
                      </label>
                    ))}
                    <button type="button" onClick={() => setTune(DEFAULT_TUNE)} className="text-[11px] text-emerald-600 underline">Reset fine tuning</button>
                  </div>
                </Field>
              )}
              <Toggle label="Enhance photos" hint="AI rebuild only" checked={opts.enhancePhotos} disabled={exact} onChange={(v) => set("enhancePhotos", v)} />
            </div>
          ) : (
            <div className="space-y-4">
              <Field label="Paper tone"><Chips value={opts.paper} onChange={(v) => set("paper", v)} items={[["white", "White"], ["original", "Original"], ["cream", "Cream"]]} /></Field>
              {current && (
                <Field label="Page shape (this page, AI rebuild)">
                  <Chips value={current.orientation} onChange={(v) => patch(current.id, { orientation: v })} items={[["portrait", "Portrait"], ["landscape", "Landscape"], ["square", "Square"]]} />
                </Field>
              )}
              <Toggle label="Straighten & crop" hint="Fixes tilt and dark borders" checked={opts.straighten} onChange={(v) => set("straighten", v)} />
              <Toggle label="Remove stains & creases" hint="Folds, yellowing, shadows" checked={opts.removeStains} onChange={(v) => set("removeStains", v)} />
              <Toggle label="Remove stray marks" hint="AI rebuild only. Signatures are kept" checked={opts.removeHandMarks} disabled={exact} onChange={(v) => set("removeHandMarks", v)} />
            </div>
          )}

          <button type="button" disabled={!pages.length || !!busy}
            onClick={() => void restore(done.length === pages.length ? pages : pages.filter((p) => !p.restored))}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 text-white font-semibold py-3 disabled:opacity-40">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {busy || (done.length && done.length === pages.length ? "Restore again" : "Resurect")}
          </button>

          {done.length > 0 && (
            <div className="space-y-2 border-t border-gray-200 dark:border-gray-700 pt-4">
              <button type="button" disabled={!!busy} onClick={() => void openRevived()}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 text-white font-semibold py-2.5 disabled:opacity-40">
                <FileText className="h-4 w-4" /> Edit this file in Resurect
              </button>
              <button type="button" disabled={!!busy} onClick={() => void openInEditor()} className="w-full flex items-center justify-center gap-2 rounded-xl border border-blue-300 text-blue-600 font-semibold py-2.5 disabled:opacity-40">
                <FileText className="h-4 w-4" /> Editable document (real text)
              </button>
              <p className="text-[11px] text-gray-400">Type freely, no patches. The layout will differ, so check names and numbers against the page.</p>
              <div className="flex gap-2">
                <select value={format} onChange={(e) => setFormat(e.target.value as Format)} aria-label="Download format"
                  className="flex-1 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm px-2">
                  <optgroup label="Looks like the page">{IMAGE_FORMATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>
                  <optgroup label="Editable text">{TEXT_FORMATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</optgroup>
                </select>
                <button type="button" disabled={!!busy} onClick={() => void save()}
                  className="flex items-center gap-1.5 rounded-xl border border-gray-200 dark:border-gray-700 px-3 py-2.5 text-sm font-semibold disabled:opacity-40">
                  <Download className="h-4 w-4" /> Download
                </button>
              </div>
              <p className="text-[11px] text-gray-400">Editable text is read from your original scan. Check it against the page.</p>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
