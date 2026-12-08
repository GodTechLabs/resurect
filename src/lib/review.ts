import { Mark, Extension, mergeAttributes, type Editor } from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";

const SKIP = "trackSkip";

const dataAttr = (name: string, attr: string) => ({
  default: "",
  parseHTML: (el: HTMLElement) => el.getAttribute(attr) ?? "",
  renderHTML: (attrs: Record<string, string>) => (attrs[name] ? { [attr]: attrs[name] } : {}),
});

export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  excludes: "", // comments may overlap
  addAttributes: () => ({ id: dataAttr("id", "data-comment-id") }),
  parseHTML: () => [{ tag: "span[data-comment-id]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes), 0],
});

// Spans rather than <ins>/<del>, because the Strike mark already claims <del>.
const changeMark = (name: "insertion" | "deletion") =>
  Mark.create({
    name,
    inclusive: false,
    addAttributes: () => ({
      author: dataAttr("author", "data-author"),
      date: dataAttr("date", "data-date"),
    }),
    parseHTML: () => [{ tag: `span[data-${name}]` }],
    renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { [`data-${name}`]: "" }), 0],
  });

export const InsertionMark = changeMark("insertion");
export const DeletionMark = changeMark("deletion");

/** While suggesting, additions are marked and removals are kept but struck through. */
export const TrackChanges = Extension.create<{ isOn: () => boolean; author: () => string }>({
  name: "trackChanges",
  addOptions: () => ({ isOn: () => false, author: () => "" }),
  addProseMirrorPlugins() {
    const { isOn, author } = this.options;
    return [
      new Plugin({
        appendTransaction(transactions, oldState, newState) {
          if (!isOn()) return null;
          const { insertion, deletion } = newState.schema.marks;
          const attrs = { author: author(), date: new Date().toISOString() };
          const tr = newState.tr;
          let cursor: number | null = null;

          transactions.forEach((t, ti) => {
            if (!t.docChanged || t.getMeta(SKIP) || t.getMeta("history$") || t.getMeta("preventUpdate")) return;
            t.steps.forEach((step, i) => {
              if (!(step instanceof ReplaceStep)) return;
              const { from, to, slice } = step;
              let pos = t.mapping.slice(i + 1).map(from, -1);
              for (const later of transactions.slice(ti + 1)) pos = later.mapping.map(pos, -1);
              pos = tr.mapping.map(pos, -1);

              if (slice.size) {
                const end = Math.min(pos + slice.size, tr.doc.content.size);
                tr.removeMark(pos, end, deletion);
                tr.addMark(pos, end, insertion.create(attrs));
              }

              if (to <= from) return;
              const before = t.docs[i];
              // A bare paragraph join has no content to strike through.
              if (!before.textBetween(from, to, "", "?")) return;

              const size = tr.doc.content.size;
              tr.replace(pos, pos, before.slice(from, to));
              const end = pos + (tr.doc.content.size - size);
              tr.addMark(pos, end, deletion.create(attrs));

              // Deleting your own pending insertion really removes it.
              const own: [number, number][] = [];
              tr.doc.nodesBetween(pos, end, (node, at) => {
                if (node.isInline && node.marks.some((m) => m.type === insertion && m.attrs.author === attrs.author)) {
                  own.push([Math.max(at, pos), Math.min(at + node.nodeSize, end)]);
                }
              });
              let removed = 0;
              own.reverse().forEach(([a, b]) => { tr.delete(a, b); removed += b - a; });

              if (!slice.size) {
                const forward = oldState.selection.empty && oldState.selection.from === from;
                cursor = forward ? end - removed : pos;
              }
            });
          });

          if (!tr.docChanged) return null;
          if (cursor !== null) tr.setSelection(TextSelection.near(tr.doc.resolve(cursor)));
          return tr.setMeta(SKIP, true);
        },
      }),
    ];
  },
});

/* ───────────── reviewing ───────────── */

export interface Change {
  kind: "insertion" | "deletion";
  from: number;
  to: number;
  text: string;
  author: string;
  date: string;
}

export function listChanges(editor: Editor): Change[] {
  const out: Change[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isInline) return;
    for (const mark of node.marks) {
      const kind = mark.type.name;
      if (kind !== "insertion" && kind !== "deletion") continue;
      const text = node.isText ? node.text! : "[object]";
      const prev = out[out.length - 1];
      if (prev && prev.kind === kind && prev.to === pos && prev.author === mark.attrs.author) {
        prev.to = pos + node.nodeSize;
        prev.text += text;
      } else {
        out.push({ kind, from: pos, to: pos + node.nodeSize, text, author: mark.attrs.author, date: mark.attrs.date });
      }
    }
  });
  return out;
}

export function resolveChanges(editor: Editor, changes: Change[], accept: boolean) {
  const tr = editor.state.tr.setMeta(SKIP, true);
  // Work from the end so earlier positions stay valid.
  for (const c of [...changes].sort((a, b) => b.from - a.from)) {
    const remove = (c.kind === "insertion") !== accept;
    if (remove) tr.delete(c.from, c.to);
    else tr.removeMark(c.from, c.to, editor.schema.marks[c.kind]);
  }
  editor.view.dispatch(tr);
}

/** Position range of every comment anchor still present in the document. */
export function commentRanges(editor: Editor): Map<string, { from: number; to: number }> {
  const map = new Map<string, { from: number; to: number }>();
  editor.state.doc.descendants((node, pos) => {
    for (const m of node.marks) {
      if (m.type.name !== "comment") continue;
      const r = map.get(m.attrs.id);
      if (r) r.to = pos + node.nodeSize;
      else map.set(m.attrs.id, { from: pos, to: pos + node.nodeSize });
    }
  });
  return map;
}

export function findQuote(editor: Editor, quote: string): { from: number; to: number } | undefined {
  let found: { from: number; to: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (found || !node.isTextblock || !quote) return !found;
    const at = node.textBetween(0, node.content.size, "", " ").indexOf(quote);
    if (at >= 0) found = { from: pos + 1 + at, to: pos + 1 + at + quote.length };
    return false;
  });
  return found;
}

export function removeCommentMark(editor: Editor, id: string) {
  const type = editor.schema.marks.comment;
  const tr = editor.state.tr.setMeta(SKIP, true);
  editor.state.doc.descendants((node, pos) => {
    const mark = node.marks.find((m) => m.type === type && m.attrs.id === id);
    if (mark) tr.removeMark(pos, pos + node.nodeSize, mark);
  });
  editor.view.dispatch(tr);
}

/** The document as it reads with suggestions applied and review markup removed. */
export function finalHtml(html: string): string {
  const root = document.createElement("div");
  root.innerHTML = html;
  root.querySelectorAll("[data-deletion]").forEach((el) => el.remove());
  root.querySelectorAll("[data-insertion], [data-comment-id]").forEach((el) => el.replaceWith(...el.childNodes));
  return root.innerHTML;
}
