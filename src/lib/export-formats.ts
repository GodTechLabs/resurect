/** Editable exports (Word, OpenDocument, RTF) from the editor's HTML. */
interface Run { text: string; b?: boolean; i?: boolean; u?: boolean; br?: boolean }
interface Para { runs: Run[]; heading?: number; bullet?: string; image?: { data: Uint8Array; w: number; h: number } }
type Block = Para | { rows: Para[][] };

function runsOf(node: Node, style: Omit<Run, "text"> = {}): Run[] {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ? [{ ...style, text: node.textContent }] : [];
  if (!(node instanceof Element)) return [];
  const t = node.tagName;
  if (t === "BR") return [{ text: "", br: true }];
  const s = { ...style, b: style.b || t === "STRONG" || t === "B", i: style.i || t === "EM" || t === "I", u: style.u || t === "U" };
  return [...node.childNodes].flatMap((c) => runsOf(c, s));
}

async function imageOf(el: Element): Promise<Para | null> {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = el.getAttribute("src") ?? "";
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d")!.drawImage(img, 0, 0);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error())), "image/png"));
    const k = Math.min(1, 600 / c.width);
    return { runs: [], image: { data: new Uint8Array(await blob.arrayBuffer()), w: Math.round(c.width * k), h: Math.round(c.height * k) } };
  } catch { return null; }
}

async function blocksOf(root: Element): Promise<Block[]> {
  const out: Block[] = [];
  for (const el of root.children) {
    const t = el.tagName;
    if (t === "IMG") { const p = await imageOf(el); if (p) out.push(p); }
    else if (/^H[1-6]$/.test(t)) out.push({ runs: runsOf(el), heading: Math.min(3, Number(t[1])) });
    else if (t === "UL" || t === "OL") {
      [...el.children].forEach((li, i) => out.push({ runs: runsOf(li), bullet: t === "OL" ? `${i + 1}. ` : "• " }));
    } else if (t === "TABLE") {
      out.push({ rows: [...el.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => ({ runs: runsOf(c) }))) });
    } else if (t === "DIV" || t === "BLOCKQUOTE" || el.querySelector(":scope > img")) out.push(...(await blocksOf(el)));
    else out.push({ runs: runsOf(el) });
  }
  return out;
}

const parse = (html: string) => blocksOf(new DOMParser().parseFromString(html, "text/html").body);

async function docxBlob(html: string): Promise<Blob> {
  const d = await import("docx");
  const para = (p: Para) => new d.Paragraph({
    heading: p.heading ? [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3][p.heading - 1] : undefined,
    children: p.image
      ? [new d.ImageRun({ type: "png", data: p.image.data, transformation: { width: p.image.w, height: p.image.h } })]
      : [
          ...(p.bullet ? [new d.TextRun(p.bullet)] : []),
          ...p.runs.map((r) => new d.TextRun(r.br ? { break: 1 } : { text: r.text, bold: r.b, italics: r.i, underline: r.u ? {} : undefined })),
        ],
  });
  const children = (await parse(html)).map((b) => "rows" in b
    ? new d.Table({
        width: { size: 100, type: d.WidthType.PERCENTAGE },
        rows: b.rows.map((cells) => new d.TableRow({ children: cells.map((c) => new d.TableCell({ children: [para(c)] })) })),
      })
    : para(b));
  return d.Packer.toBlob(new d.Document({ sections: [{ children }] }));
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function odtBlob(html: string): Promise<Blob> {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const type = "application/vnd.oasis.opendocument.text";
  zip.file("mimetype", type, { compression: "STORE" }); // must be the first entry
  const images: string[] = [];
  const span = (r: Run) => {
    if (r.br) return "<text:line-break/>";
    const name = `${r.b ? "B" : ""}${r.i ? "I" : ""}${r.u ? "U" : ""}`;
    return name ? `<text:span text:style-name="${name}">${xml(r.text)}</text:span>` : xml(r.text);
  };
  const para = (p: Para) => {
    if (p.image) {
      const path = `Pictures/image${images.length + 1}.png`;
      images.push(path);
      zip.file(path, p.image.data);
      return `<text:p><draw:frame svg:width="${p.image.w / 96}in" svg:height="${p.image.h / 96}in" text:anchor-type="as-char"><draw:image xlink:href="${path}" xlink:type="simple"/></draw:frame></text:p>`;
    }
    const body = xml(p.bullet ?? "") + p.runs.map(span).join("");
    return p.heading ? `<text:h text:style-name="H${p.heading}" text:outline-level="${p.heading}">${body}</text:h>` : `<text:p>${body}</text:p>`;
  };
  const body = (await parse(html)).map((b, i) => "rows" in b
    ? `<table:table table:name="T${i}"><table:table-column table:number-columns-repeated="${Math.max(1, ...b.rows.map((r) => r.length))}"/>${b.rows.map((r) => `<table:table-row>${r.map((c) => `<table:table-cell>${para(c)}</table:table-cell>`).join("")}</table:table-row>`).join("")}</table:table>`
    : para(b)).join("");
  const styles = ["B", "I", "U", "BI", "BU", "IU", "BIU"].map((n) =>
    `<style:style style:name="${n}" style:family="text"><style:text-properties${n.includes("B") ? ' fo:font-weight="bold"' : ""}${n.includes("I") ? ' fo:font-style="italic"' : ""}${n.includes("U") ? ' style:text-underline-style="solid"' : ""}/></style:style>`).join("")
    + [18, 15, 13].map((pt, i) => `<style:style style:name="H${i + 1}" style:family="paragraph"><style:text-properties fo:font-size="${pt}pt" fo:font-weight="bold"/></style:style>`).join("");
  const oasis = (prefix: string, name = prefix) => `xmlns:${prefix}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`;
  const ns = [oasis("office"), oasis("text"), oasis("table"), oasis("style"), oasis("draw", "drawing"),
    oasis("fo", "xsl-fo-compatible"), oasis("svg", "svg-compatible"), 'xmlns:xlink="http://www.w3.org/1999/xlink"'].join(" ");
  zip.file("content.xml", `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${ns} office:version="1.2"><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`);
  zip.file("META-INF/manifest.xml", `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest ${oasis("manifest")} manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="${type}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>${images.map((p) => `<manifest:file-entry manifest:full-path="${p}" manifest:media-type="image/png"/>`).join("")}</manifest:manifest>`);
  return zip.generateAsync({ type: "blob", mimeType: type, compression: "DEFLATE" });
}

async function rtfBlob(html: string): Promise<Blob> {
  const esc = (s: string) => s.replace(/\n/g, " ").replace(/[\\{}]/g, "\\$&").replace(/[^\x20-\x7e]/g, (c) =>
    `\\u${c.charCodeAt(0) > 32767 ? c.charCodeAt(0) - 65536 : c.charCodeAt(0)}?`);
  const runs = (p: Para) => (p.bullet ? esc(p.bullet) : "") + p.runs.map((r) =>
    r.br ? "\\line " : `{${r.b ? "\\b " : ""}${r.i ? "\\i " : ""}${r.u ? "\\ul " : ""} ${esc(r.text)}}`).join("");
  const para = (p: Para) => {
    if (p.image) {
      const hex = Array.from(p.image.data, (b) => b.toString(16).padStart(2, "0")).join("");
      return `{\\pict\\pngblip\\picwgoal${p.image.w * 15}\\pichgoal${p.image.h * 15} ${hex}}\\par\n`;
    }
    return `${p.heading ? `{\\b\\fs${[36, 30, 26][p.heading - 1]} ${runs(p)}}` : runs(p)}\\par\n`;
  };
  const body = (await parse(html)).map((b) => "rows" in b
    ? b.rows.map((r) => r.map(runs).join("\\tab ") + "\\par\n").join("")
    : para(b)).join("");
  return new Blob([`{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Calibri;}}\\fs22\n${body}}`], { type: "application/rtf" });
}

function textOf(html: string, markdown: boolean) {
  const root = new DOMParser().parseFromString(html, "text/html").body;
  root.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return [...root.children].map((el) => {
    const t = el.tagName;
    if (markdown && /^H[1-6]$/.test(t)) return `${"#".repeat(Number(t[1]))} ${el.textContent}`;
    if (t === "UL" || t === "OL") return [...el.children].map((li, i) => `${t === "OL" ? `${i + 1}.` : "-"} ${li.textContent}`).join("\n");
    if (t === "TABLE") return [...el.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => c.textContent?.trim()).join(markdown ? " | " : "\t")).join("\n");
    return el.textContent ?? "";
  }).filter(Boolean).join("\n\n");
}

export const TEXT_FORMATS = [
  ["docx", "Word (.docx)"], ["odt", "OpenDocument (.odt)"], ["rtf", "Rich Text (.rtf)"],
  ["html", "Web page (.html)"], ["txt", "Plain text (.txt)"], ["md", "Markdown (.md)"],
] as const;
export type TextFormat = (typeof TEXT_FORMATS)[number][0];

export async function textExport(html: string, format: TextFormat, title: string): Promise<Blob> {
  if (format === "docx") return docxBlob(html);
  if (format === "odt") return odtBlob(html);
  if (format === "rtf") return rtfBlob(html);
  if (format === "html") return new Blob([`<!doctype html><meta charset="utf-8"><title>${xml(title)}</title>${html}`], { type: "text/html" });
  return new Blob([textOf(html, format === "md")], { type: "text/plain" });
}

export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name.replace(/[\\/:*?"<>|]/g, "-");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
