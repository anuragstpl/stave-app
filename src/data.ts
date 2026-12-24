// The library: Rust commands in the app, an in-memory stand-in in the browser.
import { call, callRaw, fileSrc, inApp, kit, onMobile } from "./native";

export type Kind = "pdf" | "images";

export interface Song {
  id: string;
  title: string;
  composer: string;
  key: string;
  tags: string[];
  bpm: number | null;
  kind: Kind;
  files: string[];
  pages: number;
  addedMs: number;
  openedMs: number;
  page: number;
}

export interface Setlist {
  id: string;
  name: string;
  songs: string[];
  createdMs: number;
}

export interface LibraryView {
  songs: Song[];
  setlists: Setlist[];
  dataDir: string;
}

export interface Stroke {
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  points: [number, number][];
}

export interface Ink {
  pages: Record<string, Stroke[]>;
}

export interface SongEdit {
  title?: string;
  composer?: string;
  key?: string;
  tags?: string[];
  bpm?: number;
}

export function newId(): string {
  const r = new Uint8Array(4);
  crypto.getRandomValues(r);
  return Date.now().toString(36) + Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- Browser stand-in ------------------------------------------------------------------

const mem: { songs: Song[]; setlists: Setlist[]; ink: Record<string, Ink>; blobs: Record<string, string> } = {
  songs: [],
  setlists: [],
  ink: {},
  blobs: {},
};

function memView(): LibraryView {
  const key = (t: string) => t.trim().toLowerCase().replace(/^(the|a|an) /, "");
  return {
    songs: [...mem.songs].sort((a, b) => key(a.title).localeCompare(key(b.title))),
    setlists: structuredClone(mem.setlists),
    dataDir: "",
  };
}

function guessName(file: string): { title: string; composer: string; key: string } {
  const stem = file.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
  let key = "";
  const t = stem.replace(/[([]\s*([A-G][b#]?m?)\s*[)\]]/, (_, k) => {
    key = k;
    return "";
  });
  const [title, composer = ""] = t.split(" - ").map((x) => x.trim());
  return { title: title || "Untitled", composer, key };
}

let dataDir = "";

/** URL for one of a song's files. */
export function fileUrl(rel: string): string {
  if (!inApp) return mem.blobs[rel] ?? rel;
  return fileSrc(`${dataDir}/${rel}`);
}

function remember(v: LibraryView): LibraryView {
  dataDir = v.dataDir;
  return v;
}

export const api = {
  async library(): Promise<LibraryView> {
    if (!inApp) return memView();
    return remember(await call<LibraryView>("library"));
  },

  /** Imports one song from its files (a PDF, or one photo per page, in order). */
  async importSong(files: File[], kind: Kind, pages: number): Promise<LibraryView> {
    const id = newId();
    const exts = files.map((f) => {
      const fromName = f.name.split(".").pop()?.toLowerCase() ?? "";
      if (kind === "pdf") return "pdf";
      if (["jpg", "jpeg", "png", "webp", "gif"].includes(fromName)) return fromName;
      return f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpg";
    });
    const fileName = files[0]?.name ?? "Untitled";
    if (!inApp) {
      const rels = files.map((f, i) => {
        const rel = `songs/${id}/${i}.${exts[i]}`;
        mem.blobs[rel] = URL.createObjectURL(f);
        return rel;
      });
      mem.songs.push({
        id,
        ...guessName(fileName),
        tags: [],
        bpm: null,
        kind,
        files: rels,
        pages,
        addedMs: Date.now(),
        openedMs: 0,
        page: 0,
      });
      return memView();
    }
    try {
      const rels: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const bytes = new Uint8Array(await files[i].arrayBuffer());
        rels.push(await callRaw<string>("song_file", bytes, { "x-id": id, "x-index": String(i), "x-ext": exts[i] }));
      }
      return remember(
        await call<LibraryView>("song_commit", { song: { id, fileName, kind, files: rels, pages, now: Date.now() } }),
      );
    } catch (e) {
      await call("song_discard", { id }).catch(() => {});
      throw e;
    }
  },

  async edit(id: string, edit: SongEdit): Promise<LibraryView> {
    if (!inApp) {
      const s = mem.songs.find((x) => x.id === id)!;
      if (edit.title !== undefined) s.title = edit.title.trim() || s.title;
      if (edit.composer !== undefined) s.composer = edit.composer.trim();
      if (edit.key !== undefined) s.key = edit.key.trim();
      if (edit.tags !== undefined) s.tags = edit.tags;
      if (edit.bpm !== undefined) s.bpm = edit.bpm === 0 ? null : edit.bpm;
      return memView();
    }
    return remember(await call<LibraryView>("song_edit", { id, edit }));
  },

  async opened(id: string, page: number): Promise<void> {
    if (!inApp) {
      const s = mem.songs.find((x) => x.id === id);
      if (s) {
        s.page = page;
        s.openedMs = Date.now();
      }
      return;
    }
    await call("song_opened", { id, page, now: Date.now() }).catch(() => {});
  },

  async setPages(id: string, pages: number): Promise<void> {
    if (!inApp) return;
    await call("song_pages", { id, pages }).catch(() => {});
  },

  async remove(id: string): Promise<LibraryView> {
    if (!inApp) {
      mem.songs = mem.songs.filter((s) => s.id !== id);
      for (const l of mem.setlists) l.songs = l.songs.filter((s) => s !== id);
      return memView();
    }
    return remember(await call<LibraryView>("song_delete", { id }));
  },

  async shareSong(s: Song): Promise<void> {
    if (!onMobile) throw new Error("Sharing works in the app on your phone or tablet.");
    const paths = await call<string[]>("song_share", { id: s.id });
    const mime = s.kind === "pdf" ? "application/pdf" : "image/*";
    await kit("share_files", { paths, mime, title: s.title });
  },

  // ---- Annotations ----

  async ink(id: string): Promise<Ink> {
    if (!inApp) return structuredClone(mem.ink[id] ?? { pages: {} });
    return await call<Ink>("ink_get", { id });
  },

  async inkAdd(id: string, page: number, stroke: Stroke): Promise<Ink> {
    if (!inApp) {
      const ink = (mem.ink[id] ??= { pages: {} });
      (ink.pages[page] ??= []).push(stroke);
      return structuredClone(ink);
    }
    return await call<Ink>("ink_add", { id, page, stroke });
  },

  async inkErase(id: string, page: number, x: number, y: number, radius: number, aspect: number): Promise<Ink> {
    if (!inApp) {
      const ink = (mem.ink[id] ??= { pages: {} });
      const list = ink.pages[page] ?? [];
      ink.pages[page] = list.filter(
        (s) => !s.points.some((p) => Math.hypot(p[0] - x, (p[1] - y) * aspect) < radius + s.width),
      );
      return structuredClone(ink);
    }
    return await call<Ink>("ink_erase", { id, page, x, y, radius, aspect });
  },

  async inkUndo(id: string, page: number): Promise<Ink> {
    if (!inApp) {
      mem.ink[id]?.pages[page]?.pop();
      return structuredClone(mem.ink[id] ?? { pages: {} });
    }
    return await call<Ink>("ink_undo", { id, page });
  },

  async inkClear(id: string, page: number): Promise<Ink> {
    if (!inApp) {
      if (mem.ink[id]) delete mem.ink[id].pages[page];
      return structuredClone(mem.ink[id] ?? { pages: {} });
    }
    return await call<Ink>("ink_clear", { id, page });
  },

  // ---- Setlists ----

  async createSetlist(name: string, songs: string[]): Promise<{ view: LibraryView; id: string }> {
    const id = newId();
    if (!inApp) {
      mem.setlists.push({ id, name: name.trim(), songs: [...songs], createdMs: Date.now() });
      return { view: memView(), id };
    }
    const view = remember(await call<LibraryView>("setlist_create", { id, name, songs, now: Date.now() }));
    return { view, id };
  },

  async renameSetlist(id: string, name: string): Promise<LibraryView> {
    if (!inApp) {
      mem.setlists.find((l) => l.id === id)!.name = name.trim();
      return memView();
    }
    return remember(await call<LibraryView>("setlist_rename", { id, name }));
  },

  async setSetlistSongs(id: string, songs: string[]): Promise<LibraryView> {
    if (!inApp) {
      mem.setlists.find((l) => l.id === id)!.songs = [...songs];
      return memView();
    }
    return remember(await call<LibraryView>("setlist_songs", { id, songs }));
  },

  async deleteSetlist(id: string): Promise<LibraryView> {
    if (!inApp) {
      mem.setlists = mem.setlists.filter((l) => l.id !== id);
      return memView();
    }
    return remember(await call<LibraryView>("setlist_delete", { id }));
  },

  async shareSetlist(l: Setlist): Promise<void> {
    if (!onMobile) throw new Error("Sharing works in the app on your phone or tablet.");
    const path = await call<string>("setlist_export", { id: l.id });
    await kit("share_files", { paths: [path], mime: "application/octet-stream", title: l.name });
  },

  async importSetlist(file: File): Promise<{ view: LibraryView; setlist: string; songs: number }> {
    if (!inApp) throw new Error("Shared setlists open in the app on your phone or tablet.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = await callRaw<{ library: LibraryView; setlist: string; songs: number }>("setlist_import", bytes, {
      "x-now": String(Date.now()),
      "x-id": newId(),
    });
    return { view: remember(r.library), setlist: r.setlist, songs: r.songs };
  },
};
