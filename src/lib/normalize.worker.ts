/** Runs the heavy pixel work off the main thread so the page stays responsive. */
import { fitToSize, normalizePage, profilePage, type DocOptions, type Targets } from "./normalize";
import type { Pixels } from "./exact";

type Job =
  | { id: number; type: "profile"; px: Pixels }
  | { id: number; type: "normalize"; px: Pixels; targets: Targets; opts: DocOptions }
  | { id: number; type: "fit"; px: Pixels; width: number; height: number; paper: [number, number, number] };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<Job>) => void) | null;
  postMessage: (m: unknown, transfer?: Transferable[]) => void;
};

ctx.onmessage = (e) => {
  const job = e.data;
  try {
    if (job.type === "profile") {
      ctx.postMessage({ id: job.id, metrics: profilePage(job.px) });
    } else if (job.type === "fit") {
      const px = fitToSize(job.px, job.width, job.height, job.paper);
      ctx.postMessage({ id: job.id, px }, [px.data.buffer]);
    } else {
      const { px, report } = normalizePage(job.px, job.targets, job.opts);
      ctx.postMessage({ id: job.id, px, report }, [px.data.buffer]);
    }
  } catch (err) {
    ctx.postMessage({ id: job.id, error: err instanceof Error ? err.message : "Processing failed" });
  }
};
