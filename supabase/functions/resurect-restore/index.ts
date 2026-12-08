// AI page restoration and transcription. The OpenAI key never leaves the server.
import { createClient } from "jsr:@supabase/supabase-js@2";

const KEY = Deno.env.get("RESURECT_OPENAI_API_KEY") ?? Deno.env.get("OPENAI_API_KEY");
const IMAGE_MODEL = Deno.env.get("OPENAI_IMAGE_MODEL") ?? "gpt-image-2.5-sunburst";
const TEXT_MODELS = [Deno.env.get("OPENAI_TEXT_MODEL"), "gpt-5-mini", "gpt-4.1-mini", "gpt-4o-mini"].filter(Boolean) as string[];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const FIDELITY = [
  "STRICT FIDELITY RULES (most important, never overridden):",
  "- Preserve ALL content exactly: every word, number, letter, punctuation mark, signature, stamp, seal, logo, handwriting, table, line and image must remain identical in wording, spelling, position and layout.",
  "- Do NOT add, remove, translate, correct, summarize or re-word anything. Keep typos as they are.",
  "- Never invent or guess text. If a part is truly illegible, keep a faithful cleaned-up version of what is visible instead of replacing it with new words.",
  "- Signatures and stamps are ALWAYS kept.",
  "- Keep the original language, the character of the fonts and the page layout.",
];

interface Options {
  mode: string; colorMode: string; paper: string; quality: string; orientation: string;
  straighten: boolean; removeStains: boolean; removeHandMarks: boolean; enhancePhotos: boolean;
}

const pick = <T>(map: Record<string, T>, key: string, fallback: string) => map[key] ?? map[fallback];

function prompt(o: Options) {
  return [
    "You are an expert document restoration specialist. Restore this scanned or photographed document so it looks like a crisp, freshly printed original.",
    "", ...FIDELITY, "", "RESTORATION:",
    pick({
      gentle: "- Light touch: reduce noise and blur and improve contrast, keeping the document's original look and age.",
      standard: "- Sharpen and re-render blurry or pixelated text into clean, high-resolution, legible text. Remove noise and compression artifacts.",
      deep: "- Maximum restoration: re-render all text and lines razor-sharp at print quality, repair torn edges, holes and faded areas so the page looks brand new.",
    }, o.mode, "standard"),
    pick({
      white: "- Make the paper a clean, even, bright white background.",
      original: "- Keep the paper's original tone but make it even and clean.",
      cream: "- Make the paper a clean, even, soft cream tone.",
    }, o.paper, "white"),
    pick({
      original: "- Keep all original colors (inks, stamps, logos), just make them vivid and clean.",
      grayscale: "- Output in grayscale.",
      bw: "- Output in pure high-contrast black and white like a clean photocopy.",
    }, o.colorMode, "original"),
    o.straighten
      ? "- Straighten skew and perspective so the page is flat and fills the frame. Remove background, fingers and table edges around the page."
      : "- Keep the page framing and angle as they are.",
    o.removeStains ? "- Remove stains, creases, folds, yellowing, shadows, scan lines, punch holes and uneven lighting." : "- Keep the paper's wear.",
    o.removeHandMarks
      ? "- Remove stray scribbles, highlighter and smudges that are clearly not content, but keep signatures, initials, stamps and handwritten entries."
      : "- Keep all handwritten marks and annotations.",
    o.enhancePhotos ? "- Enhance clarity of any photos or illustrations without changing what they show." : "- Leave photos as they are.",
  ].join("\n");
}

const TRANSCRIBE = [
  "Transcribe this document page into clean semantic HTML so it can be edited.",
  "Copy every word, number and punctuation mark exactly as written, including typos. Never correct, translate, summarize, add or invent anything.",
  "Where text cannot be read, write [illegible]. Mark where signatures and stamps are as [signature] or [stamp].",
  "Use only h1, h2, h3, p, strong, em, u, ul, ol, li, table, tr, th, td and br. Return the HTML only, with no code fences.",
].join("\n");

function failure(status: number, detail: string) {
  if (status === 401) return "The AI key was rejected. The site owner needs to update it.";
  if (status === 429) return /quota|billing/i.test(detail) ? "AI credits are used up." : "Too many requests right now. Wait a moment and retry.";
  return `The AI could not process this page${detail ? `: ${detail}` : "."}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: { user } } = await admin.auth.getUser((req.headers.get("Authorization") ?? "").replace("Bearer ", ""));
  if (!user) return json({ error: "Sign in to use restoration." }, 401);
  if (req.method === "GET") return json({ configured: !!KEY });
  if (!KEY) return json({ error: "AI restoration is not set up yet: no OpenAI key on the server." }, 503);

  const form = await req.formData();
  const image = form.get("image");
  const task = String(form.get("task") ?? "restore");
  if (!(image instanceof File) || image.size === 0 || image.size > 20_000_000) return json({ error: "Please use a page image under 20 MB." }, 400);

  const { data: allowed, error } = await admin.rpc("resurect_use_ai", { who: user.id });
  if (error) return json({ error: "Could not check your daily limit." }, 500);
  if (!allowed) return json({ error: "Today's AI page limit is reached. Try again tomorrow, or use Exact mode." }, 429);

  const auth = { Authorization: `Bearer ${KEY}` };

  if (task === "transcribe") {
    const bytes = new Uint8Array(await image.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const url = `data:${image.type || "image/jpeg"};base64,${btoa(binary)}`;
    let last = { status: 500, detail: "" };
    for (const model of TEXT_MODELS) {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: [{ type: "text", text: TRANSCRIBE }, { type: "image_url", image_url: { url, detail: "high" } }] }] }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) return json({ html: String(body.choices?.[0]?.message?.content ?? "").replace(/^```(html)?|```$/g, "").trim() });
      last = { status: res.status, detail: body.error?.message ?? "" };
      if (body.error?.code !== "model_not_found") break;
    }
    return json({ error: failure(last.status, last.detail) }, 502);
  }

  let o: Options;
  try { o = JSON.parse(String(form.get("options"))); } catch { return json({ error: "Invalid settings." }, 400); }

  const out = new FormData();
  out.append("model", IMAGE_MODEL);
  out.append("image", image, "page.png");
  out.append("prompt", prompt(o));
  out.append("quality", pick({ medium: "medium", high: "high", max: "max" }, o.quality, "high"));
  out.append("size", pick({ portrait: "1024x1536", landscape: "1536x1024", square: "1024x1024" }, o.orientation, "portrait"));
  out.append("output_format", "png");
  out.append("stream", "true");
  out.append("partial_images", "1");
  const res = await fetch("https://api.openai.com/v1/images/edits", { method: "POST", headers: auth, body: out });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    console.error(res.status, body.error?.message);
    return json({ error: failure(res.status, body.error?.message ?? "") }, 502);
  }
  return new Response(res.body, { headers: { ...cors, "Content-Type": "text/event-stream" } });
});
