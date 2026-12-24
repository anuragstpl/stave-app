// Stave: a sheet music and setlist reader. The library holds songs (PDFs or photos of the
// pages) and setlists; the music stand shows them full screen, turns pages by tap, swipe or
// Bluetooth pedal, takes pen and highlighter notes, and keeps a metronome to hand.
import { api, fileUrl, type Ink, type LibraryView, type Setlist, type Song, type Stroke } from "./data";
import { countPdfPages, openImages, openPdf, type Pages } from "./pages";
import { Metronome, TapTempo } from "./metronome";
import { hideBanner, inApp, kit, setupChrome, showBanner } from "./native";
import { $, askText, closeSheet, confirmSheet, h, openSheet, sheetOpen, toast } from "./ui";
import { askIfDue, noteGoodMoment } from "./review";

// ---- State --------------------------------------------------------------------------

let lib: LibraryView = { songs: [], setlists: [], dataDir: "" };
type Screen = "library" | "setlist" | "stand";
let screen: Screen = "library";
let tab: "songs" | "setlists" = "songs";
let openSet: Setlist | null = null;

type Mode = "page" | "half" | "scroll";
const PREFS_KEY = "stave.prefs.v1";
const prefs: { mode: Mode; night: boolean } = (() => {
  try {
    return { mode: "page", night: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
  } catch {
    return { mode: "page", night: false };
  }
})();
function savePrefs(): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* settings last for this session only */
  }
}

interface Stand {
  song: Song;
  pages: Pages;
  ink: Ink;
  page: number;
  half: 0 | 1;
  setlist: Setlist | null;
  index: number;
  startedAt: number;
}
let stand: Stand | null = null;
let inkTool: { tool: "pen" | "highlighter" | "eraser"; color: string } | null = null;
const metronome = new Metronome();
const tapper = new TapTempo();

function song(id: string): Song | undefined {
  return lib.songs.find((s) => s.id === id);
}

function setlistById(id: string): Setlist | undefined {
  return lib.setlists.find((l) => l.id === id);
}

function initials(s: Song): string {
  if (s.key) return s.key;
  const w = s.title.replace(/^(the|a|an) /i, "").trim();
  return (w[0] ?? "♪").toUpperCase();
}

function meta(s: Song): string {
  const bits = [s.composer, s.key && `Key ${s.key}`, `${s.pages} page${s.pages === 1 ? "" : "s"}`, s.bpm ? `${s.bpm} BPM` : ""];
  return bits.filter(Boolean).join(" · ");
}

function art(s: Song): HTMLElement {
  return h("span", { class: "sheet-art", "aria-hidden": "true" }, h("span", { text: initials(s) }));
}

const ICON = {
  more: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>',
  up: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>',
  down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  edit: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  list: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v13M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
  trash: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
  pdf: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/></svg>',
  photo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  bundle: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8l9 5zM3 8v8l9 5 9-5V8M12 13v8"/></svg>',
  play: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
  x: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};

function iconEl(svg: string): HTMLElement {
  return h("span", { html: svg, style: "display:grid" });
}

function menuItem(icon: string, label: string, sub: string, action: () => void, danger = false): HTMLElement {
  return h(
    "button",
    { class: "menu-item" + (danger ? " danger" : ""), onclick: action },
    iconEl(icon),
    h("span", {}, label, sub ? h("small", { text: sub }) : null),
  );
}

// ---- Library ----------------------------------------------------------------------------

function setTab(t: typeof tab): void {
  tab = t;
  $("tab-songs").setAttribute("aria-selected", String(t === "songs"));
  $("tab-setlists").setAttribute("aria-selected", String(t === "setlists"));
  $("pane-songs").hidden = t !== "songs";
  $("pane-setlists").hidden = t !== "setlists";
  if (t === "songs") renderSongs();
  else renderSetlists();
}

$("tab-songs").addEventListener("click", () => setTab("songs"));
$("tab-setlists").addEventListener("click", () => setTab("setlists"));

function songRow(s: Song, onOpen: () => void, extra?: HTMLElement): HTMLElement {
  return h(
    "div",
    { class: "row" },
    h(
      "button",
      { class: "row", style: "border:0;padding:0;flex:1;min-width:0", onclick: onOpen, "aria-label": `Open ${s.title}` },
      art(s),
      h("span", { class: "row-main" }, h("b", { text: s.title }), h("small", { text: meta(s) })),
    ),
    extra ?? h("button", { class: "more", html: ICON.more, "aria-label": `More for ${s.title}`, onclick: () => songMenu(s) }),
  );
}

function renderSongs(): void {
  const q = ($("search") as HTMLInputElement).value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const list = lib.songs.filter((s) => {
    if (!words.length) return true;
    const hay = `${s.title} ${s.composer} ${s.key} ${s.tags.join(" ")}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const recent = [...lib.songs].filter((s) => s.openedMs > 0).sort((a, b) => b.openedMs - a.openedMs).slice(0, 6);
  $("recent-wrap").hidden = !!words.length || recent.length < 2 || lib.songs.length < 4;
  $("recent").replaceChildren(
    ...recent.map((s) =>
      h(
        "button",
        { class: "recent-card", onclick: () => void openSong(s) },
        h("span", { class: "sheet-art", "aria-hidden": "true" }, h("span", { text: initials(s) })),
        h("b", { text: s.title }),
        h("small", { text: s.composer || `${s.pages} page${s.pages === 1 ? "" : "s"}` }),
      ),
    ),
  );
  $("songs-label").textContent = words.length ? `${list.length} FOUND` : `ALL SONGS · ${lib.songs.length}`;
  $("songs-label").hidden = lib.songs.length === 0;
  $("search").parentElement!.hidden = lib.songs.length === 0;
  $("songs").replaceChildren(...list.map((s) => songRow(s, () => void openSong(s))));
  $("songs-empty").hidden = lib.songs.length > 0;
}

$("search").addEventListener("input", renderSongs);

function renderSetlists(): void {
  $("setlists").replaceChildren(
    ...lib.setlists.map((l) =>
      h(
        "button",
        { class: "row", onclick: () => openSetlist(l.id) },
        h("span", { class: "set-icon", text: String(l.songs.length) }),
        h(
          "span",
          { class: "row-main" },
          h("b", { text: l.name }),
          h("small", { text: l.songs.map((id) => song(id)?.title).filter(Boolean).slice(0, 4).join(" · ") || "No songs yet" }),
        ),
      ),
    ),
  );
  $("setlists-empty").hidden = lib.setlists.length > 0;
}

function update(v: LibraryView): void {
  lib = v;
  if (openSet) openSet = setlistById(openSet.id) ?? null;
  if (screen === "library") {
    if (tab === "songs") renderSongs();
    else renderSetlists();
  }
  if (screen === "setlist") renderSetlist();
}

function songMenu(s: Song): void {
  openSheet(
    h("h2", { text: s.title }),
    h("p", { text: meta(s) }),
    menuItem(ICON.play, "Open", "", () => {
      closeSheet();
      void openSong(s);
    }),
    menuItem(ICON.edit, "Edit details", "Title, composer, key, tags, tempo", () => editSong(s)),
    menuItem(ICON.list, "Add to a setlist", "", () => addToSetlist(s)),
    menuItem(ICON.share, "Share", s.kind === "pdf" ? "Send the PDF" : "Send the pages", async () => {
      closeSheet();
      try {
        await api.shareSong(s);
      } catch (e) {
        toast(msg(e));
      }
    }),
    menuItem(ICON.trash, "Delete", "Removes it from your library and setlists", async () => {
      if (await confirmSheet(`Delete "${s.title}"?`, "It's removed from your library, your setlists and its notes. This can't be undone.", "Delete", true)) {
        update(await api.remove(s.id));
        toast("Deleted");
      }
    }, true),
  );
}

function field(label: string, value: string, attrs: Record<string, string> = {}): [HTMLElement, HTMLInputElement] {
  const input = h("input", { type: "text", ...attrs }) as HTMLInputElement;
  input.value = value;
  return [h("label", { class: "field-label", text: label }), input];
}

function editSong(s: Song): void {
  const [lt, title] = field("Title", s.title, { maxlength: "120" });
  const [lc, composer] = field("Composer or artist", s.composer, { maxlength: "80" });
  const [lk, key] = field("Key", s.key, { maxlength: "12", placeholder: "e.g. Bb, F#m" });
  const [lg, tags] = field("Tags", s.tags.join(", "), { placeholder: "e.g. jazz, wedding, warm-up" });
  const [lb, bpm] = field("Tempo (BPM)", s.bpm ? String(s.bpm) : "", { inputmode: "numeric", placeholder: "Leave empty for none" });
  const err = h("div", { class: "err" });
  openSheet(
    h("h2", { text: "Edit details" }),
    lt, title, lc, composer, lk, key, lg, tags, lb, bpm, err,
    h(
      "div",
      { class: "buttons" },
      h("button", { class: "btn-ghost", text: "Cancel", onclick: () => closeSheet() }),
      h("button", {
        class: "btn-gold",
        text: "Save",
        onclick: async () => {
          if (!title.value.trim()) {
            err.textContent = "Give the song a title.";
            return;
          }
          const n = parseInt(bpm.value, 10);
          try {
            update(
              await api.edit(s.id, {
                title: title.value,
                composer: composer.value,
                key: key.value,
                tags: tags.value.split(",").map((t) => t.trim()).filter(Boolean),
                bpm: Number.isFinite(n) && n > 0 ? n : 0,
              }),
            );
            closeSheet();
          } catch (e) {
            err.textContent = msg(e);
          }
        },
      }),
    ),
  );
}

function addToSetlist(s: Song): void {
  const rows = lib.setlists.map((l) => {
    const has = l.songs.includes(s.id);
    const b = h(
      "button",
      { class: "pick", role: "checkbox", "aria-checked": String(has) },
      h("span", { class: "box", html: ICON.check }),
      h("span", { class: "row-main" }, h("b", { text: l.name }), h("small", { text: `${l.songs.length} songs` })),
    );
    b.addEventListener("click", async () => {
      const now = b.getAttribute("aria-checked") !== "true";
      b.setAttribute("aria-checked", String(now));
      const cur = setlistById(l.id)!;
      const songs = now ? [...cur.songs, s.id] : cur.songs.filter((x) => x !== s.id);
      update(await api.setSetlistSongs(l.id, songs));
    });
    return b;
  });
  openSheet(
    h("h2", { text: "Add to a setlist" }),
    ...(rows.length ? rows : [h("p", { text: "You have no setlists yet." })]),
    h(
      "div",
      { class: "buttons" },
      h("button", {
        class: "btn-gold",
        text: "New setlist with this song",
        onclick: async () => {
          const name = await askText({ title: "New setlist", value: "", placeholder: "e.g. Friday gig", ok: "Create" });
          if (!name) return;
          const r = await api.createSetlist(name, [s.id]);
          update(r.view);
          toast(`Added to "${name}"`);
        },
      }),
    ),
  );
}

// ---- Import -------------------------------------------------------------------------------

function importMenu(): void {
  openSheet(
    h("h2", { text: "Import music" }),
    h("p", { text: "Your files are copied into Stave exactly as they are. Notes you add are kept separately." }),
    menuItem(ICON.pdf, "PDF files", "One song per PDF; choose several at once", () => {
      closeSheet();
      pick("file-pdf");
    }),
    menuItem(ICON.photo, "Photos of pages", "Pick the pages in order: they become one song", () => {
      closeSheet();
      pick("file-photos");
    }),
    menuItem(ICON.bundle, "A shared setlist", "A .stave file from a bandmate", () => {
      closeSheet();
      pick("file-bundle");
    }),
  );
}

function pick(id: string): void {
  const input = $(id) as HTMLInputElement;
  input.value = "";
  input.click();
}

$("btn-add").addEventListener("click", importMenu);
$("empty-import").addEventListener("click", importMenu);

function working(text: string | null): void {
  $("working").hidden = text === null;
  if (text !== null) $("working-text").textContent = text;
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

$("file-pdf").addEventListener("change", async () => {
  const files = [...(($("file-pdf") as HTMLInputElement).files ?? [])];
  if (!files.length) return;
  let ok = 0;
  const failed: string[] = [];
  for (let i = 0; i < files.length; i++) {
    working(files.length > 1 ? `Importing ${i + 1} of ${files.length}…` : "Importing…");
    try {
      const bytes = new Uint8Array(await files[i].arrayBuffer());
      const pages = await countPdfPages(bytes.slice());
      update(await api.importSong([files[i]], "pdf", pages));
      ok++;
    } catch (e) {
      console.warn("import", e);
      failed.push(files[i].name);
    }
  }
  working(null);
  setTab("songs");
  if (failed.length) toast(`Couldn't open ${failed.join(", ")} as a PDF`, 4500);
  else toast(ok === 1 ? "Song added" : `${ok} songs added`);
});

$("file-photos").addEventListener("change", async () => {
  const files = [...(($("file-photos") as HTMLInputElement).files ?? [])];
  if (!files.length) return;
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  working(`Importing ${files.length} page${files.length === 1 ? "" : "s"}…`);
  try {
    update(await api.importSong(files, "images", files.length));
    setTab("songs");
    toast("Song added. Tap ⋯ to give it a title.");
  } catch (e) {
    toast(`Not added: ${msg(e)}`, 4500);
  } finally {
    working(null);
  }
});

$("file-bundle").addEventListener("change", async () => {
  const file = ($("file-bundle") as HTMLInputElement).files?.[0];
  if (!file) return;
  working("Opening the setlist…");
  try {
    const r = await api.importSetlist(file);
    update(r.view);
    toast(`Added ${r.songs} song${r.songs === 1 ? "" : "s"} and the setlist`);
    setTab("setlists");
    openSetlist(r.setlist);
  } catch (e) {
    toast(msg(e), 4500);
  } finally {
    working(null);
  }
});

// ---- Setlists -------------------------------------------------------------------------------

$("btn-new-setlist").addEventListener("click", async () => {
  const name = await askText({ title: "New setlist", value: "", placeholder: "e.g. Friday gig, Sunday service", ok: "Create" });
  if (!name) return;
  const r = await api.createSetlist(name, []);
  update(r.view);
  openSetlist(r.id);
  if (lib.songs.length) addSongsTo(r.id);
});

function openSetlist(id: string): void {
  openSet = setlistById(id) ?? null;
  if (!openSet) return;
  show("setlist");
  renderSetlist();
}

function renderSetlist(): void {
  const l = openSet;
  if (!l) return;
  $("set-name").textContent = l.name;
  const songs = l.songs.map((id) => song(id)).filter((s): s is Song => !!s);
  const pages = songs.reduce((n, s) => n + s.pages, 0);
  $("set-sub").textContent = `${songs.length} song${songs.length === 1 ? "" : "s"} · ${pages} pages`;
  const move = async (i: number, d: number) => {
    const ids = [...l.songs];
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    update(await api.setSetlistSongs(l.id, ids));
  };
  $("set-songs").replaceChildren(
    ...l.songs.map((id, i) => {
      const s = song(id);
      if (!s) return h("span");
      const controls = h(
        "span",
        { style: "display:flex;align-items:center" },
        h(
          "span",
          { class: "order" },
          h("button", { html: ICON.up, "aria-label": "Move up", disabled: i === 0, onclick: () => void move(i, -1) }),
          h("button", { html: ICON.down, "aria-label": "Move down", disabled: i === l.songs.length - 1, onclick: () => void move(i, 1) }),
        ),
        h("button", {
          class: "more",
          html: ICON.x,
          "aria-label": `Remove ${s.title} from the setlist`,
          onclick: async () => {
            const ids = [...l.songs];
            ids.splice(i, 1);
            update(await api.setSetlistSongs(l.id, ids));
          },
        }),
      );
      const row = songRow(s, () => void openSong(s, l, i), controls);
      row.prepend(h("span", { class: "num", text: String(i + 1) }));
      return row;
    }),
  );
  $("set-empty").hidden = l.songs.length > 0;
  ($("set-play") as HTMLButtonElement).disabled = songs.length === 0;
}

function addSongsTo(id: string): void {
  const l = setlistById(id);
  if (!l) return;
  const chosen = new Set<string>();
  const btn = h("button", { class: "btn-gold", text: "Add songs" }) as HTMLButtonElement;
  const refresh = () => {
    btn.textContent = chosen.size ? `Add ${chosen.size} song${chosen.size === 1 ? "" : "s"}` : "Add songs";
    btn.disabled = chosen.size === 0;
  };
  const rows = lib.songs.map((s) => {
    const b = h(
      "button",
      { class: "pick", role: "checkbox", "aria-checked": "false" },
      h("span", { class: "box", html: ICON.check }),
      h("span", { class: "row-main" }, h("b", { text: s.title }), h("small", { text: meta(s) })),
    );
    b.addEventListener("click", () => {
      if (chosen.has(s.id)) chosen.delete(s.id);
      else chosen.add(s.id);
      b.setAttribute("aria-checked", String(chosen.has(s.id)));
      refresh();
    });
    return b;
  });
  btn.addEventListener("click", async () => {
    const cur = setlistById(id)!;
    const order = lib.songs.filter((s) => chosen.has(s.id)).map((s) => s.id);
    update(await api.setSetlistSongs(id, [...cur.songs, ...order]));
    closeSheet();
  });
  refresh();
  openSheet(
    h("h2", { text: `Add to "${l.name}"` }),
    ...(rows.length ? rows : [h("p", { text: "Import some music first." })]),
    h("div", { class: "buttons" }, btn),
  );
}

$("set-add").addEventListener("click", () => openSet && addSongsTo(openSet.id));
$("set-play").addEventListener("click", () => {
  const l = openSet;
  if (!l) return;
  const first = l.songs.findIndex((id) => song(id));
  if (first >= 0) void openSong(song(l.songs[first])!, l, first, 0);
});
$("set-back").addEventListener("click", back);
$("set-menu").addEventListener("click", () => {
  const l = openSet;
  if (!l) return;
  openSheet(
    h("h2", { text: l.name }),
    menuItem(ICON.edit, "Rename", "", async () => {
      const name = await askText({ title: "Rename setlist", value: l.name, ok: "Save" });
      if (name) update(await api.renameSetlist(l.id, name));
    }),
    menuItem(ICON.share, "Share with your band", "One .stave file with every song and its notes", async () => {
      closeSheet();
      working("Preparing the setlist…");
      try {
        await api.shareSetlist(l);
      } catch (e) {
        toast(msg(e));
      } finally {
        working(null);
      }
    }),
    menuItem(ICON.trash, "Delete setlist", "The songs stay in your library", async () => {
      if (await confirmSheet(`Delete "${l.name}"?`, "The setlist goes; its songs stay in your library.", "Delete", true)) {
        update(await api.deleteSetlist(l.id));
        openSet = null;
        back();
      }
    }, true),
  );
});

// ---- Screens and the back button ------------------------------------------------------------

function show(next: Screen, push = true): void {
  if (next === screen) return;
  const was = screen;
  screen = next;
  for (const s of ["library", "setlist", "stand"] as Screen[]) $(`screen-${s}`).hidden = s !== next;
  if (push && next !== "library") history.pushState({ screen: next }, "");
  if (was === "stand" && next !== "stand") closeStand();
  if (next === "library") {
    setTab(tab);
    askIfDue(4);
  }
  if (next === "setlist") renderSetlist();
}

function back(): void {
  if (history.state?.screen) history.back();
  else show("library", false);
}

window.addEventListener("popstate", () => {
  if (sheetOpen()) {
    closeSheet(true);
    return;
  }
  const target = (history.state?.screen as Screen | undefined) ?? "library";
  if (screen === "stand" && target === "stand") return;
  show(target, false);
});

// ---- The music stand ----------------------------------------------------------------------------

async function openSong(s: Song, setlist: Setlist | null = null, index = 0, startPage?: number): Promise<void> {
  working("Opening…");
  let pages: Pages;
  try {
    if (s.kind === "pdf") {
      const res = await fetch(fileUrl(s.files[0]));
      if (!res.ok) throw new Error(`could not read the file (${res.status})`);
      pages = await openPdf(new Uint8Array(await res.arrayBuffer()));
      if (pages.count !== s.pages) void api.setPages(s.id, pages.count);
    } else {
      pages = await openImages(s.files.map(fileUrl));
    }
  } catch (e) {
    working(null);
    toast(`Couldn't open "${s.title}": ${msg(e)}`, 4500);
    return;
  }
  const ink = await api.ink(s.id).catch(() => ({ pages: {} }) as Ink);
  working(null);
  const replacing = !!stand;
  stand?.pages.destroy();
  const page = Math.min(startPage ?? s.page ?? 0, pages.count - 1);
  stand = { song: s, pages, ink, page: Math.max(0, page), half: 0, setlist, index, startedAt: Date.now() };
  metronome.bpm = s.bpm ?? metronome.bpm;
  syncMetro();
  if (!replacing) {
    show("stand");
    void hideBanner();
    void kit("keep_awake", { on: true }).catch(() => {});
    setChrome(true);
    scheduleChromeHide();
  }
  layoutStand();
}

function closeStand(): void {
  if (!stand) return;
  const used = Date.now() - stand.startedAt;
  void api.opened(stand.song.id, stand.page);
  stand.pages.destroy();
  stand = null;
  metronome.stop();
  syncMetro();
  setInk(null);
  $("metro").hidden = true;
  $("stage").replaceChildren();
  void showBanner();
  void kit("keep_awake", { on: false }).catch(() => {});
  void api.library().then(update);
  if (used > 3 * 60 * 1000) noteGoodMoment();
}

$("stand-back").addEventListener("click", back);

function twoUp(): boolean {
  const st = $("stage");
  return prefs.mode === "page" && !!stand && stand.pages.count > 1 && st.clientWidth > st.clientHeight * 1.05;
}

/** Fits a page of this aspect (h/w) into a box. */
function fit(aspect: number, bw: number, bh: number): [number, number] {
  let w = bw;
  let hh = w * aspect;
  if (hh > bh) {
    hh = bh;
    w = hh / aspect;
  }
  return [Math.floor(w), Math.floor(hh)];
}

const dpr = () => Math.min(window.devicePixelRatio || 1, 2.5);

function pageEl(i: number, w: number, hh: number): HTMLElement {
  const st = stand!;
  const el = h("div", { class: "page", style: `width:${w}px;height:${hh}px`, "data-page": String(i) });
  const ink = h("canvas", { class: "ink" }) as HTMLCanvasElement;
  ink.width = Math.round(w * dpr());
  ink.height = Math.round(hh * dpr());
  el.append(ink);
  const want = st.song.id;
  void st.pages.render(i, w * dpr()).then((c) => {
    if (stand?.song.id !== want) return;
    c.classList.add("music");
    el.prepend(c);
  }).catch((e) => console.warn("render", e));
  drawInk(ink, st.ink.pages[i] ?? []);
  attachInk(ink, i);
  return el;
}

function layoutStand(): void {
  const st = stand;
  if (!st) return;
  const stage = $("stage");
  $("screen-stand").classList.toggle("night", prefs.night);
  stage.classList.toggle("scrolling", prefs.mode === "scroll");
  const W = stage.clientWidth;
  const H = stage.clientHeight;
  const n = st.pages.count;
  if (prefs.mode === "scroll") {
    const wrap = h("div", { class: "scroll-pages" });
    const width = Math.min(W - 8, 1100);
    const els: HTMLElement[] = [];
    for (let i = 0; i < n; i++) {
      const ph = Math.round(width * st.pages.aspect(i));
      const holder = h("div", { class: "page", style: `width:${width}px;height:${ph}px`, "data-page": String(i) });
      els.push(holder);
      wrap.append(holder);
    }
    stage.replaceChildren(wrap);
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const el = e.target as HTMLElement;
        if (e.isIntersecting && !el.dataset.done) {
          el.dataset.done = "1";
          const i = Number(el.dataset.page);
          el.replaceWith(pageEl(i, width, Math.round(width * st.pages.aspect(i))));
        }
      }
    }, { root: stage, rootMargin: "100% 0px" });
    els.forEach((e) => io.observe(e));
    requestAnimationFrame(() => {
      const target = wrap.children[st.page] as HTMLElement | undefined;
      if (target) stage.scrollTop = target.offsetTop - 8;
    });
  } else if (prefs.mode === "half" && st.half === 1 && st.page + 1 < n) {
    const [w, hh] = fit(st.pages.aspect(st.page), W - 8, H - 8);
    const box = h("div", { class: "spread" });
    const inner = h("div", { style: `position:relative;width:${w}px;height:${hh}px` });
    const top = h("div", { class: "half top", style: `height:${Math.round(hh / 2)}px` }, pageEl(st.page + 1, w, hh));
    const bottom = h("div", { class: "half bottom", style: `height:${hh - Math.round(hh / 2)}px` }, pageEl(st.page, w, hh));
    inner.append(top, bottom);
    box.append(inner);
    stage.replaceChildren(box);
  } else {
    const box = h("div", { class: "spread" });
    if (twoUp()) {
      const left = st.page;
      const right = left + 1 < n ? left + 1 : -1;
      const [w, hh] = fit(st.pages.aspect(left), (W - 14) / 2, H - 8);
      box.append(pageEl(left, w, hh));
      if (right >= 0) box.append(pageEl(right, w, hh));
      else box.append(h("div", { style: `width:${w}px;height:${hh}px` }));
    } else {
      const [w, hh] = fit(st.pages.aspect(st.page), W - 8, H - 8);
      box.append(pageEl(st.page, w, hh));
    }
    stage.replaceChildren(box);
  }
  // Get the next pages ready.
  if (prefs.mode !== "scroll") {
    const [w] = fit(st.pages.aspect(st.page), twoUp() ? (W - 14) / 2 : W - 8, H - 8);
    for (const i of [st.page + 1, st.page + 2, st.page + 3, st.page - 1]) {
      if (i >= 0 && i < n) void st.pages.render(i, w * dpr()).catch(() => {});
    }
  }
  updateStandLabels();
}

function updateStandLabels(): void {
  const st = stand;
  if (!st) return;
  const n = st.pages.count;
  $("stand-song").textContent = st.song.title;
  const where = st.setlist ? `${st.setlist.name} · ${st.index + 1} of ${st.setlist.songs.length}` : meta(st.song);
  $("stand-info").textContent = where;
  let label = `Page ${st.page + 1} of ${n}`;
  if (twoUp() && st.page + 1 < n) label = `Pages ${st.page + 1}–${st.page + 2} of ${n}`;
  if (prefs.mode === "half" && st.half === 1) label = `Page ${st.page + 1}½ of ${n}`;
  $("pg-label").textContent = label;
  const nextSong = upcoming(1);
  const btn = $("next-song");
  btn.hidden = !nextSong;
  if (nextSong) btn.textContent = `Next: ${nextSong.song.title} ›`;
}

/** The song `d` places along the setlist, if any. */
function upcoming(d: number): { song: Song; index: number } | null {
  const st = stand;
  if (!st?.setlist) return null;
  const l = setlistById(st.setlist.id) ?? st.setlist;
  for (let i = st.index + d; i >= 0 && i < l.songs.length; i += d) {
    const s = song(l.songs[i]);
    if (s) return { song: s, index: i };
  }
  return null;
}

let pageSaveTimer = 0;
function pageChanged(): void {
  layoutStand();
  clearTimeout(pageSaveTimer);
  const st = stand;
  if (st) pageSaveTimer = window.setTimeout(() => void api.opened(st.song.id, st.page), 1200);
}

function flashEdge(): void {
  const st = $("stage");
  st.animate([{ boxShadow: "inset 0 0 0 0 transparent" }, { boxShadow: "inset 0 0 0 4px #e3b459" }, { boxShadow: "inset 0 0 0 0 transparent" }], { duration: 450 });
}

function nextPage(): void {
  const st = stand;
  if (!st) return;
  const n = st.pages.count;
  if (prefs.mode === "scroll") {
    const stage = $("stage");
    if (stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4) return nextSong();
    stage.scrollBy({ top: stage.clientHeight * 0.85, behavior: "smooth" });
    return;
  }
  if (prefs.mode === "half") {
    if (st.half === 0 && st.page + 1 < n) st.half = 1;
    else if (st.half === 1) {
      st.page++;
      st.half = 0;
    } else return nextSong();
    return pageChanged();
  }
  const step = twoUp() ? 2 : 1;
  if (st.page + step < n) {
    st.page += step;
    pageChanged();
  } else nextSong();
}

function prevPage(): void {
  const st = stand;
  if (!st) return;
  if (prefs.mode === "scroll") {
    const stage = $("stage");
    if (stage.scrollTop <= 4) return prevSong();
    stage.scrollBy({ top: -stage.clientHeight * 0.85, behavior: "smooth" });
    return;
  }
  if (prefs.mode === "half") {
    if (st.half === 1) st.half = 0;
    else if (st.page > 0) {
      st.page--;
      st.half = 1;
    } else return prevSong();
    return pageChanged();
  }
  const step = twoUp() ? 2 : 1;
  if (st.page > 0) {
    st.page = Math.max(0, st.page - step);
    pageChanged();
  } else prevSong();
}

function nextSong(): void {
  const up = upcoming(1);
  if (!up || !stand) {
    flashEdge();
    toast(stand?.setlist ? "That's the end of the setlist" : "Last page", 1400);
    return;
  }
  void openSong(up.song, stand.setlist, up.index, 0);
}

function prevSong(): void {
  const up = upcoming(-1);
  if (!up || !stand) {
    flashEdge();
    return;
  }
  void openSong(up.song, stand.setlist, up.index, up.song.pages - 1);
}

$("pg-next").addEventListener("click", nextPage);
$("pg-prev").addEventListener("click", prevPage);
$("next-song").addEventListener("click", nextSong);

// Taps and swipes on the stage; page turners (Bluetooth pedals) send arrow or page keys.
let down: { x: number; y: number; t: number } | null = null;
$("stage").addEventListener("pointerdown", (e) => {
  if (inkTool) return;
  down = { x: e.clientX, y: e.clientY, t: performance.now() };
});
$("stage").addEventListener("pointerup", (e) => {
  if (inkTool || !down) return;
  const dx = e.clientX - down.x;
  const dy = e.clientY - down.y;
  const quick = performance.now() - down.t < 600;
  down = null;
  if (prefs.mode !== "scroll" && quick && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    if (dx < 0) nextPage();
    else prevPage();
    return;
  }
  if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
  const w = $("stage").clientWidth;
  const x = e.clientX - $("stage").getBoundingClientRect().left;
  if (x < w * 0.3) prevPage();
  else if (x > w * 0.7) nextPage();
  else toggleChrome();
});

document.addEventListener("keydown", (e) => {
  if (screen !== "stand" || sheetOpen()) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
  if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "MediaTrackNext"].includes(e.key)) {
    e.preventDefault();
    nextPage();
  } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "MediaTrackPrevious"].includes(e.key)) {
    e.preventDefault();
    prevPage();
  }
});

let chromeTimer = 0;
function setChrome(on: boolean): void {
  $("screen-stand").classList.toggle("chrome-off", !on);
}
function toggleChrome(): void {
  const off = $("screen-stand").classList.contains("chrome-off");
  setChrome(off);
  if (off) scheduleChromeHide();
}
function scheduleChromeHide(): void {
  clearTimeout(chromeTimer);
  chromeTimer = window.setTimeout(() => {
    if (!inkTool && $("metro").hidden && !sheetOpen()) setChrome(false);
  }, 3500);
}

window.addEventListener("resize", () => {
  if (screen === "stand") layoutStand();
});

// ---- Display options ------------------------------------------------------------------------------

$("btn-view").addEventListener("click", () => {
  const seg = h("div", { class: "seg" });
  const draw = () =>
    seg.replaceChildren(
      ...([["page", "Page"], ["half", "Half page"], ["scroll", "Scroll"]] as [Mode, string][]).map(([m, label]) =>
        h("button", {
          "aria-pressed": String(prefs.mode === m),
          text: label,
          onclick: () => {
            prefs.mode = m;
            if (stand) stand.half = 0;
            savePrefs();
            draw();
            layoutStand();
          },
        }),
      ),
    );
  draw();
  const night = h("div", { class: "seg" });
  const drawNight = () =>
    night.replaceChildren(
      ...([[false, "Paper"], [true, "Night"]] as [boolean, string][]).map(([v, label]) =>
        h("button", {
          "aria-pressed": String(prefs.night === v),
          text: label,
          onclick: () => {
            prefs.night = v;
            savePrefs();
            drawNight();
            layoutStand();
          },
        }),
      ),
    );
  drawNight();
  openSheet(
    h("h2", { text: "Display" }),
    h("div", { class: "group", text: "PAGE TURNS" }),
    seg,
    h("p", {
      text: "Page shows whole pages (two side by side when the screen is wide). Half page turns the top half first, so you can read ahead. Scroll shows one long strip.",
    }),
    h("div", { class: "group", text: "COLOURS" }),
    night,
    h("p", { text: "Tap the left or right edge, swipe, or use a Bluetooth page-turner pedal. Tap the middle to show or hide the controls." }),
  );
});

// ---- Annotations --------------------------------------------------------------------------------

function drawInk(c: HTMLCanvasElement, strokes: Stroke[]): void {
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, c.width, c.height);
  for (const s of strokes) drawStroke(ctx, s, c.width, c.height);
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, w: number, hh: number): void {
  if (!s.points.length) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = Math.max(1, s.width * w);
  if (s.tool === "highlighter") {
    ctx.globalAlpha = 0.35;
    ctx.globalCompositeOperation = "multiply";
  }
  const pts = s.points.map(([x, y]) => [x * w, y * hh]);
  ctx.beginPath();
  if (pts.length === 1) {
    ctx.arc(pts[0][0], pts[0][1], ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2;
      const my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }
  ctx.restore();
}

function redrawInk(): void {
  if (!stand) return;
  document.querySelectorAll<HTMLElement>("#stage .page").forEach((el) => {
    const c = el.querySelector<HTMLCanvasElement>("canvas.ink");
    if (c) drawInk(c, stand!.ink.pages[Number(el.dataset.page)] ?? []);
  });
}

function attachInk(c: HTMLCanvasElement, page: number): void {
  let pts: [number, number][] = [];
  let lastErase = 0;
  const pos = (e: PointerEvent): [number, number] => {
    const r = c.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const erase = async (p: [number, number]) => {
    const st = stand;
    if (!st || performance.now() - lastErase < 60) return;
    lastErase = performance.now();
    const r = c.getBoundingClientRect();
    st.ink = await api.inkErase(st.song.id, page, p[0], p[1], 0.025, r.height / r.width);
    redrawInk();
  };
  c.addEventListener("pointerdown", (e) => {
    if (!inkTool) return;
    e.preventDefault();
    c.setPointerCapture(e.pointerId);
    const p = pos(e);
    if (inkTool.tool === "eraser") {
      void erase(p);
      return;
    }
    pts = [p];
  });
  c.addEventListener("pointermove", (e) => {
    if (!inkTool || !(e.buttons & 1)) return;
    const p = pos(e);
    if (inkTool.tool === "eraser") {
      void erase(p);
      return;
    }
    if (!pts.length) return;
    pts.push(p);
    const ctx = c.getContext("2d")!;
    drawStroke(ctx, { ...strokeStyle(), points: pts.slice(-2) }, c.width, c.height);
  });
  const finish = async () => {
    const st = stand;
    if (!inkTool || inkTool.tool === "eraser" || !st || !pts.length) return;
    const stroke: Stroke = { ...strokeStyle(), points: pts };
    pts = [];
    try {
      st.ink = await api.inkAdd(st.song.id, page, stroke);
    } catch (e) {
      toast(msg(e));
    }
    redrawInk();
  };
  c.addEventListener("pointerup", () => void finish());
  c.addEventListener("pointercancel", () => void finish());
}

function strokeStyle(): Omit<Stroke, "points"> {
  const t = inkTool!;
  return t.tool === "highlighter"
    ? { tool: "highlighter", color: t.color, width: 0.022 }
    : { tool: "pen", color: t.color, width: 0.0035 };
}

function setInk(tool: typeof inkTool): void {
  inkTool = tool;
  $("screen-stand").classList.toggle("inking", !!tool);
  $("stage").classList.toggle("inking", !!tool);
  $("ink-bar").hidden = !tool;
  $("btn-ink").setAttribute("aria-pressed", String(!!tool));
  document.querySelectorAll<HTMLElement>("#ink-bar .tool[data-tool]").forEach((b) => {
    const on = !!tool && b.dataset.tool === tool.tool && (tool.tool === "eraser" || b.dataset.color === tool.color);
    b.setAttribute("aria-pressed", String(on));
  });
  if (tool) {
    setChrome(true);
    $("metro").hidden = true;
  } else scheduleChromeHide();
}

$("btn-ink").addEventListener("click", () => {
  if (inkTool) setInk(null);
  else {
    if (prefs.mode === "half" && stand?.half === 1) {
      stand.half = 0;
      layoutStand();
    }
    setInk({ tool: "pen", color: "#d62828" });
  }
});
document.querySelectorAll<HTMLElement>("#ink-bar .tool[data-tool]").forEach((b) =>
  b.addEventListener("click", () => setInk({ tool: b.dataset.tool as "pen", color: b.dataset.color ?? "" })),
);
$("ink-undo").addEventListener("click", async () => {
  const st = stand;
  if (!st) return;
  // Undo on the last page touched: the rightmost page that has marks.
  const shown = [...document.querySelectorAll<HTMLElement>("#stage .page")].map((e) => Number(e.dataset.page));
  const target = shown.reverse().find((p) => (st.ink.pages[p] ?? []).length > 0);
  if (target === undefined) return;
  st.ink = await api.inkUndo(st.song.id, target);
  redrawInk();
});
$("ink-done").addEventListener("click", () => setInk(null));

// ---- Metronome --------------------------------------------------------------------------------------

const BEATS = [4, 3, 2, 6];
let bpmSaveTimer = 0;

function syncMetro(): void {
  $("m-value").textContent = String(metronome.bpm);
  $("m-beats").textContent = `${metronome.beats}/${metronome.beats === 6 ? 8 : 4}`;
  $("m-play").innerHTML = metronome.running
    ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
    : ICON.play;
  $("m-play").setAttribute("aria-label", metronome.running ? "Stop metronome" : "Start metronome");
  $("btn-metro").setAttribute("aria-pressed", String(metronome.running));
}

function setBpm(v: number): void {
  metronome.bpm = Math.max(20, Math.min(300, Math.round(v)));
  syncMetro();
  clearTimeout(bpmSaveTimer);
  const st = stand;
  if (!st) return;
  bpmSaveTimer = window.setTimeout(async () => {
    st.song.bpm = metronome.bpm;
    lib = await api.edit(st.song.id, { bpm: metronome.bpm });
  }, 900);
}

metronome.onBeat = (beat) => {
  const d = $("m-dot");
  d.classList.add(beat === 0 ? "accent" : "on");
  setTimeout(() => d.classList.remove("on", "accent"), 90);
};

$("btn-metro").addEventListener("click", () => {
  const m = $("metro");
  m.hidden = !m.hidden;
  if (!m.hidden) {
    setInk(null);
    setChrome(true);
  } else scheduleChromeHide();
});
$("m-minus").addEventListener("click", () => setBpm(metronome.bpm - 1));
$("m-plus").addEventListener("click", () => setBpm(metronome.bpm + 1));
$("m-tap").addEventListener("click", () => {
  const v = tapper.tap();
  if (v) setBpm(v);
});
$("m-beats").addEventListener("click", () => {
  metronome.beats = BEATS[(BEATS.indexOf(metronome.beats) + 1) % BEATS.length];
  syncMetro();
});
$("m-play").addEventListener("click", () => {
  metronome.toggle();
  syncMetro();
});

// ---- Start ------------------------------------------------------------------------------------------

document.addEventListener("visibilitychange", () => {
  if (document.hidden && stand) void api.opened(stand.song.id, stand.page);
});

async function main(): Promise<void> {
  await setupChrome("#12141b");
  try {
    update(await api.library());
  } catch (e) {
    console.warn("library", e);
  }
  setTab("songs");
  if (!inApp) {
    const demo = new URLSearchParams(location.search).get("demo");
    if (demo) await import("./demo").then((m) => m.loadDemo(demo, update, openSong, openSetlist, setTab));
  }
}

void main();
