// Turning a song's files into page images: PDFs through pdf.js, photos as they are.
// Rendered pages are kept in a small cache so turning back and forth is instant.
import "./polyfills";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

// One worker, made by us so it carries the polyfills too; pdf.js shares it between documents.
// Started on first use, so the app opens without loading pdf.js's worker.
function ensureWorker() {
  if (!pdfjs.GlobalWorkerOptions.workerPort) {
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
  }
}

const base = new URL("pdfjs/", document.baseURI).href;

function loadPdf(data: Uint8Array) {
  ensureWorker();
  return pdfjs.getDocument({
    data,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    enableXfa: false,
  }).promise;
}

/** Reads a PDF just far enough to count its pages (and check it opens). */
export async function countPdfPages(data: Uint8Array): Promise<number> {
  const doc = await loadPdf(data);
  const n = doc.numPages;
  await doc.loadingTask.destroy();
  return n;
}

export interface Pages {
  count: number;
  /** Height divided by width of each page. */
  aspect(i: number): number;
  /** The page drawn `width` device pixels wide. */
  render(i: number, width: number): Promise<HTMLCanvasElement>;
  destroy(): void;
}

class Cache {
  private items = new Map<string, Promise<HTMLCanvasElement>>();
  constructor(private max = 10) {}
  get(key: string, make: () => Promise<HTMLCanvasElement>): Promise<HTMLCanvasElement> {
    const hit = this.items.get(key);
    if (hit) {
      this.items.delete(key);
      this.items.set(key, hit);
      return hit;
    }
    const p = make();
    p.catch(() => this.items.delete(key));
    this.items.set(key, p);
    while (this.items.size > this.max) {
      const oldest = this.items.keys().next().value as string;
      const gone = this.items.get(oldest);
      this.items.delete(oldest);
      gone?.then((c) => {
        c.width = c.height = 0;
      }).catch(() => {});
    }
    return p;
  }
  clear(): void {
    for (const p of this.items.values()) p.then((c) => (c.width = c.height = 0)).catch(() => {});
    this.items.clear();
  }
}

export async function openPdf(data: Uint8Array): Promise<Pages> {
  const doc = await loadPdf(data);
  const aspects: number[] = [];
  // Page sizes are cheap to read; most scores use one size, so read the first few now.
  for (let i = 1; i <= Math.min(doc.numPages, 4); i++) {
    const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
    aspects[i - 1] = vp.height / vp.width;
  }
  const fallback = aspects[0] ?? 1.414;
  const cache = new Cache();
  return {
    count: doc.numPages,
    aspect: (i) => aspects[i] ?? fallback,
    render(i, width) {
      const w = Math.max(64, Math.round(width));
      return cache.get(`${i}@${w}`, async () => {
        const page = await doc.getPage(i + 1);
        const vp1 = page.getViewport({ scale: 1 });
        aspects[i] = vp1.height / vp1.width;
        const vp = page.getViewport({ scale: w / vp1.width });
        const c = document.createElement("canvas");
        c.width = Math.round(vp.width);
        c.height = Math.round(vp.height);
        await page.render({ canvas: c, viewport: vp, background: "#ffffff" }).promise;
        page.cleanup();
        return c;
      });
    },
    destroy() {
      cache.clear();
      void doc.loadingTask.destroy();
    },
  };
}

export async function openImages(urls: string[]): Promise<Pages> {
  const imgs = await Promise.all(
    urls.map(async (u) => {
      const img = new Image();
      img.decoding = "async";
      img.src = u;
      await img.decode();
      return img;
    }),
  );
  const cache = new Cache();
  return {
    count: imgs.length,
    aspect: (i) => imgs[i].naturalHeight / imgs[i].naturalWidth,
    render(i, width) {
      const w = Math.max(64, Math.round(Math.min(width, imgs[i].naturalWidth * 1.5)));
      return cache.get(`${i}@${w}`, async () => {
        const img = imgs[i];
        const c = document.createElement("canvas");
        c.width = w;
        c.height = Math.round((w * img.naturalHeight) / img.naturalWidth);
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, c.width, c.height);
        return c;
      });
    },
    destroy() {
      cache.clear();
    },
  };
}
