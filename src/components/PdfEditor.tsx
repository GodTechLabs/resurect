import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Download, Undo2, Redo2, Plus, RotateCw, ChevronLeft, ChevronRight, Trash2, FilePenLine, Loader2, ShieldCheck, Bold, Italic, Underline, AlignLeft, AlignCenter, AlignRight, BringToFront, SendToBack, Layers, FileText, Image as ImageLucide, Scissors } from "lucide-react";
import { buildEditorPdf, openEditorPdf, paintPage, movePage, removePage, screenPoint, selectPageRange, MAX_EDITOR_PAGES, type EditorPage, type Edit, type TextRegion, type FormRegion } from "@/lib/pdf-editor";

type Tool = "select" | "replace" | "text" | "highlight" | "draw" | "signature" | "cover" | "image" | "forms";
const EDITING_TOOLS: [Tool, string, string][] = [
  ["select","Select","✦"],
  ["replace","Edit text","T"],
  ["text","Add text","Aa"],
  ["highlight","Highlight","▭"],
  ["draw","Draw","✏"],
  ["signature","Signature","✍"],
  ["cover","Cover area","▪"],
  ["image","Add image","🖼"],
  ["forms","Fill forms","☑"],
];
const button = "inline-flex items-center justify-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm hover:bg-muted disabled:opacity-40";
const inputClass = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm";
function SideSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-border pb-4 mb-4">
      <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground mb-3">{title}</p>
      {children}
    </div>
  );
}

export function PdfEditor({ storageUrl }: { storageUrl?: string | null }) {
  const [pages,setPages] = useState<EditorPage[]>([]);
  const [selected,setSelected] = useState("");
  const [tool,setTool] = useState<Tool>("select");
  const [active,setActive] = useState("");
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  const [text,setText] = useState("Your text");
  const [size,setSize] = useState(28);
  const [color,setColor] = useState("#202020");
  const [background,setBackground] = useState("#ffffff");
  const [font,setFont] = useState("sans-serif");
  const [bold,setBold] = useState(false);
  const [italic,setItalic] = useState(false);
  const [language,setLanguage] = useState("eng");
  const [image,setImage] = useState("");
  const [range,setRange] = useState("1");
  const [draft,setDraft] = useState<Edit | null>(null);
  const [undo,setUndo] = useState<EditorPage[][]>([]);
  const [redo,setRedo] = useState<EditorPage[][]>([]);
  const [ready,setReady] = useState<Blob | null>(null);
  const [readyName,setReadyName] = useState("edited.pdf");
  const [hydrated,setHydrated] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const start = useRef<{ x:number; y:number } | null>(null);
  const points = useRef<{ x:number; y:number }[]>([]);
  const current = pages.find(p => p.id === selected) ?? pages[0];
  const selectedEdit = current?.edits.find(e => e.id === active);

  useEffect(() => setHydrated(true),[]);

  // Auto-load PDF from Supabase storage URL
  useEffect(() => {
    if (!storageUrl || pages.length) return;
    setBusy("Loading PDF…");
    fetch(storageUrl)
      .then(r => r.blob())
      .then(blob => {
        const file = new File([blob], "document.pdf", { type: "application/pdf" });
        return openEditorPdf(file, MAX_EDITOR_PAGES);
      })
      .then(fresh => { commit(fresh); setSelected(fresh[0]?.id ?? ""); setActive(""); })
      .catch(e => setError(e instanceof Error ? e.message : "Could not load PDF."))
      .finally(() => setBusy(""));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageUrl]);

  useEffect(() => {
    if (!pages.length) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload",warn);
    return () => window.removeEventListener("beforeunload",warn);
  },[pages.length]);
  useEffect(() => {
    if (!current || !canvas.current) return;
    let cancelled = false;
    const snapshot = current;
    const offscreen = document.createElement("canvas");
    const preview = draft ? { ...draft,text,size,color:draft.kind==="highlight"?draft.color:color,background,font,bold,italic } : null;
    void paintPage(preview ? { ...snapshot, edits: [...snapshot.edits.filter(e=>e.id!==preview.id),preview] } : snapshot,offscreen).then(() => {
      if (cancelled || !canvas.current) return;
      canvas.current.width = offscreen.width; canvas.current.height = offscreen.height;
      canvas.current.getContext("2d")?.drawImage(offscreen,0,0);
    }).catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : "Could not display this page."); });
    return () => { cancelled = true; };
  },[current,draft,text,size,color,background,font,bold,italic]);

  function commit(next: EditorPage[]) {
    setUndo(history => [...history.slice(-19),pages]); setRedo([]); setPages(next); setReady(null); setError("");
  }
  function patchPage(change: Partial<EditorPage>) {
    if (current) commit(pages.map(p => p.id === current.id ? { ...p,...change } : p));
  }
  function addEdit(edit: Edit) {
    if (!current) return;
    patchPage({ edits: [...current.edits.filter(e => e.id !== edit.id),edit] }); setActive(edit.id);
  }
  function makeEdit(kind: Edit["kind"],x:number,y:number,width=350,height=size*1.3): Edit {
    return { id: crypto.randomUUID(),kind,x,y,width,height,text,size,color: kind === "highlight" ? "#ffdf00" : color,background,font,bold,italic,image,points: [] };
  }
  function chooseEdit(e: Edit) {
    setActive(e.id); setText(e.text); setSize(e.size); setColor(e.color); setBackground(e.background); setFont(e.font);
    setBold(e.bold ?? false); setItalic(e.italic ?? false);
  }
  async function importPdfs(files: FileList | null) {
    if (!files?.length) return;
    setBusy("Opening PDFs…"); setError("");
    try {
      const fresh: EditorPage[] = [];
      for (const file of Array.from(files)) fresh.push(...await openEditorPdf(file, MAX_EDITOR_PAGES - pages.length - fresh.length));
      commit([...pages,...fresh]); setSelected(fresh[0]?.id ?? ""); setActive("");
    } catch(e) {
      const message = e instanceof Error ? e.message : "Could not open this PDF.";
      setError(/encrypt|password/i.test(message) ? "This PDF is protected. Use an unlocked copy you have permission to edit. Existing pages have not changed." : message);
    } finally { setBusy(""); }
  }
  async function recognize() {
    if (!current) return;
    const snapshot = current;
    setBusy("Loading text recognition…"); setError("");
    let worker: Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>> | undefined;
    try {
      const { createWorker } = await import("tesseract.js");
      worker = await createWorker(language,1,{ cacheMethod: "none", logger: m => setBusy(`${m.status} · ${Math.round(m.progress*100)}%`) });
      const result = await worker.recognize(snapshot.base, {}, { blocks:true });
      const texts: TextRegion[] = (result.data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words.map(w => ({
        id: crypto.randomUUID(), text:w.text, x:w.bbox.x0, y:w.bbox.y0, width:w.bbox.x1-w.bbox.x0, height:w.bbox.y1-w.bbox.y0, size:(w.bbox.y1-w.bbox.y0)*1.15, font:"sans-serif",
      })))));
      if (!texts.length) throw new Error("No readable text was found. You can still use Cover area and Add text manually.");
      patchPage({ texts }); setTool("replace"); setActive("");
    } catch(e) { setError(e instanceof Error ? e.message : "Text recognition could not finish. Try again or use manual editing."); }
    finally { await worker?.terminate(); setBusy(""); }
  }
  function replaceRegion(region: TextRegion) {
    const edit = makeEdit("replace", Math.max(0,region.x-2),Math.max(0,region.y-2),region.width+4,region.height+4);
    edit.text=region.text; edit.size=region.size; edit.font=region.font;
    edit.bold=false; edit.italic=false;
    edit.id=`text-${region.id}`;
    const previous = current?.edits.find(e=>e.id===edit.id);
    // Selection does not change the file: only Apply changes creates a replacement.
    setDraft(previous ?? edit); chooseEdit(previous ?? edit);
  }
  function fillField(field: FormRegion) {
    const edit = makeEdit("replace",field.x+1,field.y+1,Math.max(2,field.width-2),Math.max(2,field.height-2));
    edit.id=`form-${field.id}`; edit.text=field.kind==="Btn" ? (field.value === "Off" ? "" : "✓") : field.value;
    edit.size=Math.min(28,field.height*0.65);
    const previous=current?.edits.find(e=>e.id===edit.id);
    setDraft(previous ?? edit); chooseEdit(previous ?? edit);
  }
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const bounds=e.currentTarget.getBoundingClientRect();
    return screenPoint((e.clientX-bounds.left)/bounds.width,(e.clientY-bounds.top)/bounds.height,current?.pixelWidth ?? 1,current?.pixelHeight ?? 1,current?.rotation ?? 0);
  }
  function pointerDown(e: PointerEvent<HTMLCanvasElement>) {
    if (!current || busy || ["select","replace","forms"].includes(tool)) return;
    if (tool==="image" && !image) { imageInput.current?.click(); return; }
    e.currentTarget.setPointerCapture(e.pointerId);
    const p=point(e); start.current=p; points.current=[p];
    if (tool==="text" || tool==="signature" || tool==="image") {
      const edit=makeEdit(tool,p.x,p.y,Math.min(tool==="image"?300:400,current.pixelWidth-p.x),tool==="image"?200:size*1.4);
      addEdit(edit); start.current=null;
    }
  }
  function pointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const first=start.current; if (!first || !current) return;
    const p=point(e);
    if (tool==="draw") {
      points.current.push(p); const edit=makeEdit("draw",first.x,first.y); edit.points=[...points.current]; edit.size=Math.max(2,size/8); setDraft(edit);
    } else if (tool==="highlight" || tool==="cover") {
      setDraft(makeEdit(tool,Math.min(first.x,p.x),Math.min(first.y,p.y),Math.abs(p.x-first.x),Math.abs(p.y-first.y)));
    }
  }
  function pointerUp() {
    if (!start.current) return;
    if (draft && ((draft.kind==="draw" && draft.points.length>1) || draft.width>3 && draft.height>3)) addEdit(draft);
    setDraft(null); start.current=null;
  }
  async function prepare(single=false, split=false) {
    if (!current) return;
    setBusy("Preparing PDF…"); setError("");
    try {
      const bytes=await buildEditorPdf(split?selectPageRange(pages,range):single?[current]:pages,async p => {
        const c=document.createElement("canvas"); await paintPage(p,c); return c.toDataURL("image/png");
      });
      setReady(new Blob([bytes as BlobPart],{ type:"application/pdf" }));
      setReadyName(split ? "resurect-split.pdf" : single ? "resurect-selected-page.pdf" : "resurect-edited.pdf");
    } catch(e) { setError(e instanceof Error ? e.message : "Could not prepare this PDF."); }
    finally { setBusy(""); }
  }
  function downloadReady() {
    if (!ready) return;
    const file=new File([ready],readyName,{ type:"application/pdf" });
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files:[file] })) {
      void navigator.share({ files:[file],title:readyName }).catch(e => { if (e.name!=="AbortError") setError("Sharing failed. Try downloading from a desktop browser."); }); return;
    }
    const url=URL.createObjectURL(ready); const a=document.createElement("a"); a.href=url; a.download=readyName; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  const rotate = current ? current.rotation%180!==0 : false;
  return <section className="mx-auto max-w-6xl px-6 pb-16">
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div><p className="mb-2 text-xs font-medium uppercase tracking-[0.2em] text-primary">A separate workspace</p><h1 className="font-display text-4xl md:text-5xl">Your PDF. <em className="text-primary">Your changes.</em></h1><p className="mt-3 max-w-xl text-muted-foreground">Edit deliberately here. Restore still keeps your document’s content unchanged.</p></div>
      <span className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4"/>Files stay in this browser session</span>
    </div>
    <input ref={pdfInput} type="file" accept="application/pdf,.pdf" multiple aria-label="Upload PDFs to edit" className="hidden" disabled={!!busy} onChange={e=>{void importPdfs(e.target.files);e.target.value="";}}/>
    <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload image for PDF" className="hidden" onChange={async e=>{
      const file=e.target.files?.[0]; e.target.value=""; if (!file) return;
      if (file.size>10*1024*1024) { setError("Please choose an image smaller than 10 MB.");return; }
      const url=URL.createObjectURL(file);
      try { const img=new Image();img.src=url;await img.decode();const c=document.createElement("canvas"); c.width=img.naturalWidth;c.height=img.naturalHeight;c.getContext("2d")?.drawImage(img,0,0);setImage(c.toDataURL("image/png"));setTool("image"); }
      catch { setError("This image could not be opened. Try PNG or JPEG."); }
      finally { URL.revokeObjectURL(url); }
    }}/>
    {error && <p role="alert" className="mb-4 rounded-md border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
    {busy && <p role="status" className="mb-4 flex items-center gap-2 text-sm text-primary"><Loader2 className="h-4 w-4 animate-spin"/>{busy}</p>}
    {!current ? <div className="rounded-lg border border-border bg-card p-5">
      <button className="flex min-h-80 w-full flex-col items-center justify-center gap-4 rounded-md border-2 border-dashed border-border hover:bg-muted disabled:opacity-40" disabled={!hydrated || !!busy} onClick={()=>pdfInput.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)void importPdfs(e.dataTransfer.files);}}>
        <FilePenLine className="h-10 w-10 text-primary"/><span className="font-display text-2xl">Open PDFs to edit</span><span className="text-sm text-muted-foreground">Drop files here or choose PDFs · up to 60 pages · 50 MB per file</span>
      </button>
      <div className="mt-5 grid gap-4 text-sm sm:grid-cols-3"><div><strong>Edit & annotate</strong><p className="mt-1 text-muted-foreground">Text, highlights, drawings, signatures, and images.</p></div><div><strong>Arrange your pages</strong><p className="mt-1 text-muted-foreground">Merge files, reorder, rotate, remove, or extract a page.</p></div><div><strong>Scans welcome</strong><p className="mt-1 text-muted-foreground">Recognize scanned text, review it, then apply your corrections.</p></div></div>
    </div> : <>
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
        <button className={button} disabled={!!busy} onClick={()=>pdfInput.current?.click()}><Plus className="h-4 w-4"/>Merge / add PDFs</button>
        <button className={button} aria-label="Undo edit" disabled={!undo.length || !!busy} onClick={()=>{const previous=undo.at(-1);if(previous){setRedo(h=>[...h,pages]);setPages(previous);setUndo(h=>h.slice(0,-1));setDraft(null);setActive("");setReady(null);}}}><Undo2 className="h-4 w-4"/></button>
        <button className={button} aria-label="Redo edit" disabled={!redo.length || !!busy} onClick={()=>{const next=redo.at(-1);if(next){setUndo(h=>[...h,pages]);setPages(next);setRedo(h=>h.slice(0,-1));setReady(null);}}}><Redo2 className="h-4 w-4"/></button>
        <span className="mr-auto px-2 text-xs text-muted-foreground">{pages.length} {pages.length===1?"page":"pages"}</span>
        <button className={button} disabled={!!busy || !!draft} onClick={()=>void prepare(true)}>Extract this page</button>
        <button className={`${button} border-primary bg-primary text-primary-foreground hover:bg-primary/90`} disabled={!!busy || !!draft} onClick={()=>void prepare()}><Download className="h-4 w-4"/>Prepare edited PDF</button>
        {ready && <button className={`${button} bg-ink text-ink-foreground hover:bg-ink/90`} onClick={downloadReady}>Download prepared PDF</button>}
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[130px_minmax(0,1fr)_280px]">
        <aside className="flex gap-3 overflow-auto lg:max-h-[850px] lg:flex-col" aria-label="PDF pages">
          {pages.map((p,i)=><button key={p.id} className={`w-24 shrink-0 rounded-md border-2 bg-card p-2 text-left ${current.id===p.id?"border-primary":"border-border"}`} disabled={!!busy} aria-label={`Select page ${i+1}`} onClick={()=>{setSelected(p.id);setActive("");setDraft(null);}}><img src={p.base} alt="" className="h-24 w-full object-contain"/><span className="mt-2 block text-xs">Page {i+1}{p.edits.length?" · edited":""}</span></button>)}
        </aside>
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={!!busy || pages[0]?.id===current.id} aria-label="Move page earlier" onClick={()=>commit(movePage(pages,current.id,-1))}><ChevronLeft className="h-4 w-4"/></button>
            <button className={button} disabled={!!busy || pages.at(-1)?.id===current.id} aria-label="Move page later" onClick={()=>commit(movePage(pages,current.id,1))}><ChevronRight className="h-4 w-4"/></button>
            <button className={button} disabled={!!busy || !!draft} onClick={()=>patchPage({rotation:(current.rotation+90)%360})}><RotateCw className="h-4 w-4"/>Rotate</button>
            <button className={button} disabled={pages.length===1 || !!busy} onClick={()=>{commit(removePage(pages,current.id));setSelected(pages.find(p=>p.id!==current.id)?.id??"");setDraft(null);}}><Trash2 className="h-4 w-4"/>Delete page</button>
          </div>
          <div className="overflow-hidden rounded-lg border border-border bg-muted p-4">
            <div className="relative mx-auto" style={{aspectRatio:rotate?`${current.pixelHeight}/${current.pixelWidth}`:`${current.pixelWidth}/${current.pixelHeight}`}}>
              <div className="absolute left-1/2 top-1/2" style={{width:rotate?`${current.pixelWidth/current.pixelHeight*100}%`:"100%", transform:`translate(-50%, -50%) rotate(${current.rotation}deg)`, aspectRatio:`${current.pixelWidth}/${current.pixelHeight}`}}>
                <canvas ref={canvas} aria-label="PDF editing canvas" className="block h-full w-full touch-none bg-card shadow-sm" style={{cursor:tool==="select"?"default":"crosshair"}} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={()=>{setDraft(null);start.current=null;}}/>
                {(tool==="replace" || tool==="select") && current.texts.filter(r=>!current.edits.some(e=>e.id===`text-${r.id}`)).map(r=><button key={r.id} disabled={!!busy} aria-label={`Edit text: ${r.text}`} title={r.text} className="absolute border border-primary/40 bg-primary/5 hover:bg-primary/20" style={{left:`${r.x/current.pixelWidth*100}%`,top:`${r.y/current.pixelHeight*100}%`,width:`${r.width/current.pixelWidth*100}%`,height:`${r.height/current.pixelHeight*100}%`}} onClick={()=>{setTool("replace");replaceRegion(r);}}/>)}
                {(tool==="replace" || tool==="select") && current.edits.filter(e=>e.kind==="text" || e.kind==="replace" || e.kind==="signature").map(e=><button key={e.id} disabled={!!busy} aria-label={`Select edited text: ${e.text}`} className={`absolute border ${active===e.id?"border-primary bg-primary/10":"border-primary/40 hover:bg-primary/20"}`} style={{left:`${e.x/current.pixelWidth*100}%`,top:`${e.y/current.pixelHeight*100}%`,width:`${e.width/current.pixelWidth*100}%`,height:`${e.height/current.pixelHeight*100}%`}} onClick={()=>{chooseEdit(e);setDraft(e);}}/>)}
                {tool==="forms" && current.forms.map(f=><button key={f.id} disabled={!!busy} aria-label={`Fill field: ${f.name}`} title={f.name} className="absolute border-2 border-primary bg-primary/10 hover:bg-primary/20" style={{left:`${f.x/current.pixelWidth*100}%`,top:`${f.y/current.pixelHeight*100}%`,width:`${f.width/current.pixelWidth*100}%`,height:`${f.height/current.pixelHeight*100}%`}} onClick={()=>fillField(f)}/>)}
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{tool==="replace"?"Click an outlined text region, change its text, size, bold or italic, then Apply changes.":tool==="forms"?"Click an outlined form field to fill it. For checkboxes, enter ✓ or leave blank.":tool==="select"?"Click outlined text to format it, or select an existing edit from the list.":tool==="highlight"||tool==="cover"?"Drag across the area you want to change.":tool==="draw"?"Draw directly on the page. Use this for handwritten signatures too.":tool==="image"?image?"Click the page to place your image, then adjust its size.":"Choose an image, then click the page to place it.":"Click the page to place text, then adjust it in the panel."}</p>
        </div>
        {/* Acrobat-style right panel */}
        <aside className="rounded-lg border border-border bg-card p-4 overflow-y-auto max-h-[850px]">

          {/* EDITING TOOLS */}
          <SideSection title="Editing Tools">
            <div className="grid grid-cols-3 gap-1.5">
              {EDITING_TOOLS.map(([id, label, icon]) => (
                <button key={id} disabled={!!busy} aria-pressed={tool === id}
                  className={`flex flex-col items-center gap-1 rounded-md border py-2 px-1 text-[10px] font-medium transition-colors ${tool === id ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`}
                  onClick={() => { setTool(id); setDraft(null); setActive(""); if (id === "image" && !image) imageInput.current?.click(); }}>
                  <span className="text-base leading-none">{icon}</span>
                  {label}
                </button>
              ))}
            </div>
          </SideSection>

          {/* FORMAT TEXT */}
          <SideSection title="Format Text">
            {/* Font family */}
            <label className="block text-xs mb-2">
              <span className="text-muted-foreground block mb-1">Font family</span>
              <select aria-label="Text font" className={inputClass} value={font} onChange={e => setFont(e.target.value)}>
                <option value="sans-serif">Sans Serif</option>
                <option value="serif">Serif</option>
                <option value="monospace">Monospace</option>
                <option value="cursive">Handwritten / Cursive</option>
                <option value="Arial, sans-serif">Arial</option>
                <option value="Georgia, serif">Georgia</option>
                <option value="'Times New Roman', serif">Times New Roman</option>
                <option value="'Courier New', monospace">Courier New</option>
                <option value="Verdana, sans-serif">Verdana</option>
                {!["sans-serif","serif","monospace","cursive","Arial, sans-serif","Georgia, serif","'Times New Roman', serif","'Courier New', monospace","Verdana, sans-serif"].includes(font) && <option value={font}>Original font family</option>}
              </select>
            </label>

            {/* Size + color row */}
            <div className="grid grid-cols-2 gap-2 mb-2">
              <label className="text-xs">
                <span className="text-muted-foreground block mb-1">Size (pt)</span>
                <input aria-label="Text or drawing size" type="number" min={2} max={200} value={size}
                  className={inputClass} onChange={e => setSize(Math.min(200, Math.max(2, Number(e.target.value))))} />
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground block mb-1">Ink color</span>
                <input type="color" aria-label="Ink color" value={color}
                  className="mt-1 h-9 w-full rounded border border-border cursor-pointer" onChange={e => setColor(e.target.value)} />
              </label>
            </div>

            {/* Bold / Italic / Underline row */}
            {(tool === "text" || tool === "replace" || tool === "signature" || tool === "forms" || ["text", "replace", "signature"].includes(selectedEdit?.kind ?? "")) && (
              <div className="mb-2">
                <span className="text-muted-foreground text-xs block mb-1">Text style</span>
                <div className="flex gap-1.5">
                  <button aria-pressed={bold} disabled={!!busy}
                    className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md border py-1.5 text-sm font-bold transition-colors ${bold ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
                    onClick={() => setBold(v => !v)}>
                    <Bold className="h-3.5 w-3.5" /> B
                  </button>
                  <button aria-pressed={italic} disabled={!!busy}
                    className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md border py-1.5 text-sm italic transition-colors ${italic ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
                    onClick={() => setItalic(v => !v)}>
                    <Italic className="h-3.5 w-3.5" /> I
                  </button>
                  <button disabled aria-label="Underline (text layer only)"
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border py-1.5 text-sm border-border opacity-40 cursor-not-allowed underline">
                    <Underline className="h-3.5 w-3.5" /> U
                  </button>
                </div>
                <p className="text-[10px] text-muted-foreground mt-1.5">Applies to placed text. Larger text may extend beyond its area.</p>
              </div>
            )}

            {/* Alignment row */}
            {(tool === "text" || tool === "replace" || (selectedEdit?.kind === "text" || selectedEdit?.kind === "replace")) && (
              <div className="mb-2">
                <span className="text-muted-foreground text-xs block mb-1">Alignment</span>
                <div className="flex gap-1">
                  <button className={`${button} flex-1 py-1.5`} title="Align left" disabled={!!busy}><AlignLeft className="h-4 w-4" /></button>
                  <button className={`${button} flex-1 py-1.5`} title="Center" disabled={!!busy}><AlignCenter className="h-4 w-4" /></button>
                  <button className={`${button} flex-1 py-1.5`} title="Align right" disabled={!!busy}><AlignRight className="h-4 w-4" /></button>
                </div>
              </div>
            )}

            {/* Cover/background color */}
            <label className="block text-xs mb-2">
              <span className="text-muted-foreground block mb-1">Background / cover color</span>
              <input type="color" aria-label="Replacement background" value={background}
                className="h-8 w-full rounded border border-border cursor-pointer" onChange={e => setBackground(e.target.value)} />
            </label>

            {/* Text / field value */}
            {(tool === "text" || tool === "replace" || tool === "signature" || tool === "forms" || selectedEdit) && (
              <label className="block text-xs">
                <span className="text-muted-foreground block mb-1">Text / field value</span>
                <textarea aria-label="Text / field value" className={`${inputClass} min-h-16`} value={text} onChange={e => setText(e.target.value)} />
              </label>
            )}
          </SideSection>

          {/* ADJUST OBJECTS */}
          <SideSection title="Adjust Objects">
            <div className="grid grid-cols-2 gap-1.5">
              <button className={`${button} gap-1 text-xs`} title="Bring to front" disabled={!selectedEdit || !!busy}
                onClick={() => { if (selectedEdit) patchPage({ edits: [...current.edits.filter(e => e.id !== selectedEdit.id), selectedEdit] }); }}>
                <BringToFront className="h-3.5 w-3.5" /> Bring front
              </button>
              <button className={`${button} gap-1 text-xs`} title="Send to back" disabled={!selectedEdit || !!busy}
                onClick={() => { if (selectedEdit) patchPage({ edits: [selectedEdit, ...current.edits.filter(e => e.id !== selectedEdit.id)] }); }}>
                <SendToBack className="h-3.5 w-3.5" /> Send back
              </button>
            </div>
            {(selectedEdit || draft) && (
              <div className="mt-3 space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Position &amp; size — {draft?.kind ?? selectedEdit?.kind}</p>
                <div className="grid grid-cols-2 gap-2">
                  {(["x", "y", "width", "height"] as const).map(key => (
                    <label key={key} className="text-xs capitalize">
                      {key}
                      <input aria-label={`Edit ${key}`} type="number" className={`${inputClass} mt-1`}
                        value={(draft ?? selectedEdit)?.[key] ?? 0}
                        onChange={e => { const edit = draft ?? selectedEdit; if (edit) setDraft({ ...edit, [key]: Math.max(key === "width" || key === "height" ? 1 : 0, Number(e.target.value)) }); }} />
                    </label>
                  ))}
                </div>
                <button className={`${button} w-full border-primary bg-primary text-primary-foreground hover:bg-primary/90`} disabled={!!busy}
                  onClick={() => { const edit = draft ?? selectedEdit; if (edit) { addEdit({ ...edit, text, size, color: edit.kind === "highlight" ? edit.color : color, background, font, bold, italic, image: edit.kind === "image" ? image : edit.image }); setDraft(null); } }}>
                  Apply changes
                </button>
                <button className={`${button} w-full`}
                  onClick={() => { if (selectedEdit) patchPage({ edits: current.edits.filter(e => e.id !== selectedEdit.id) }); setDraft(null); setActive(""); }}>
                  Remove this edit
                </button>
              </div>
            )}
          </SideSection>

          {/* ADD CONTENT */}
          <SideSection title="Add Content">
            <div className="space-y-1.5">
              <button className={`${button} w-full justify-start gap-2 text-xs`}
                onClick={() => { setTool("text"); setDraft(null); setActive(""); }}>
                <FileText className="h-3.5 w-3.5 text-blue-500" /> Text box
              </button>
              <button className={`${button} w-full justify-start gap-2 text-xs`}
                onClick={() => { setTool("image"); setDraft(null); setActive(""); if (!image) imageInput.current?.click(); }}>
                <ImageLucide className="h-3.5 w-3.5 text-green-500" /> Image
              </button>
              <button className={`${button} w-full justify-start gap-2 text-xs`}
                onClick={() => { setTool("signature"); setDraft(null); setActive(""); }}>
                <span className="text-purple-500 text-sm font-bold italic">✍</span> Signature
              </button>
              {tool === "image" && image && (
                <button className={`${button} w-full text-xs`} onClick={() => imageInput.current?.click()}>Choose another image</button>
              )}
            </div>
          </SideSection>

          {/* OCR (for replace tool) */}
          {tool === "replace" && (
            <SideSection title="Text Recognition (OCR)">
              <p className="text-xs text-muted-foreground mb-2">
                {current.texts.length ? `${current.texts.length} text regions found.` : "Looks like a scan — recognize text first."}
              </p>
              <label className="block text-xs mb-2">
                Language
                <select aria-label="Recognition language" className={`${inputClass} mt-1`} value={language} onChange={e => setLanguage(e.target.value)}>
                  <option value="eng">English</option>
                  <option value="fra">French</option>
                  <option value="spa">Spanish</option>
                  <option value="deu">German</option>
                  <option value="por">Portuguese</option>
                  <option value="ara">Arabic</option>
                </select>
              </label>
              <button className={`${button} w-full`} disabled={!!busy} onClick={() => void recognize()}>
                Recognize scanned text
              </button>
            </SideSection>
          )}

          {/* FORMS info */}
          {tool === "forms" && (
            <SideSection title="Form Fields">
              <p className="text-xs text-muted-foreground">
                {current.forms.length ? `${current.forms.length} form fields found. Click a field to fill it.` : "No form fields found. Use Add text to fill printed forms."}
              </p>
            </SideSection>
          )}

          {/* OTHER OPTIONS */}
          <SideSection title="Other Options">
            <div className="space-y-1.5">
              <button className={`${button} w-full justify-start gap-2 text-xs`} disabled={!!busy || !!draft}
                onClick={() => void prepare(true)}>
                <Scissors className="h-3.5 w-3.5 text-orange-500" /> Extract this page
              </button>
              <div>
                <label className="text-[10px] text-muted-foreground block mb-1">Page range (e.g. 1-3,5)</label>
                <input aria-label="Split page range" value={range} placeholder="1-3,5" className={`${inputClass} mb-1.5`} onChange={e => setRange(e.target.value)} />
                <button className={`${button} w-full justify-start gap-2 text-xs`} disabled={!!busy || !!draft}
                  onClick={() => void prepare(false, true)}>
                  <Layers className="h-3.5 w-3.5 text-blue-500" /> Prepare selected pages
                </button>
              </div>
              <button className={`${button} w-full justify-start gap-2 text-xs`} disabled={!!busy} onClick={() => pdfInput.current?.click()}>
                <Plus className="h-3.5 w-3.5 text-green-500" /> Combine / merge files
              </button>
            </div>
          </SideSection>

          {/* Edits list */}
          {!!current.edits.length && (
            <SideSection title={`Edits on Page (${current.edits.length})`}>
              <div className="max-h-48 space-y-1 overflow-auto">
                {current.edits.map((e, i) => (
                  <button key={e.id}
                    className={`block w-full truncate rounded px-2 py-2 text-left text-xs transition-colors ${active === e.id ? "bg-primary/10 text-primary" : "hover:bg-muted"}`}
                    onClick={() => { chooseEdit(e); setDraft(e); }}>
                    {i + 1}. <span className="font-medium">{e.kind}</span>{e.text && e.kind !== "image" ? ` · ${e.text.slice(0, 30)}` : ""}
                  </button>
                ))}
              </div>
            </SideSection>
          )}
        </aside>
      </div>
    </>}
    <p className="mt-7 max-w-4xl text-xs leading-relaxed text-muted-foreground">Keep your original. Edited pages export as high-resolution images inside a PDF, so fonts may differ and those pages are no longer searchable or fillable. Form fields are flattened on export. This is visual editing, not Acrobat’s original-object editing or certified redaction. Editing invalidates digital signatures. Protected PDFs must be unlocked by their owner. Changes are not saved after you leave or reload; download your PDF before closing. Text recognition downloads language tools, but does not upload your document.</p>
  </section>;
}
