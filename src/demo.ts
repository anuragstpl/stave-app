// Browser-only demo content for designing the screens (npm run dev, ?demo=...). Never
// loaded in the app.
import { api, type LibraryView, type Setlist, type Song } from "./data";
import { countPdfPages } from "./pages";

const SONGS: [string, string, string, string[], number][] = [
  ["Ode to Joy - Beethoven (D).pdf", "Ode to Joy", "Beethoven", ["classical"], 108],
  ["Greensleeves - Traditional (Am).pdf", "Greensleeves", "Traditional", ["folk"], 84],
  ["Amazing Grace - Newton (G).pdf", "Amazing Grace", "John Newton", ["hymn"], 72],
  ["Scarborough Fair - Traditional (Dm).pdf", "Scarborough Fair", "Traditional", ["folk"], 96],
  ["Minuet in G - Petzold (G).pdf", "Minuet in G", "Christian Petzold", ["classical", "piano"], 116],
  ["Danny Boy - Weatherly (C).pdf", "Danny Boy", "Frederic Weatherly", ["ballad"], 66],
];

export async function loadDemo(
  which: string,
  update: (v: LibraryView) => void,
  openSong: (s: Song, l?: Setlist | null, i?: number, p?: number) => Promise<void>,
  openSetlist: (id: string) => void,
  setTab: (t: "songs" | "setlists") => void,
): Promise<void> {
  let view: LibraryView | null = null;
  for (const [file, , , tags, bpm] of SONGS) {
    const res = await fetch(`/demo/${encodeURIComponent(file)}`);
    if (!res.ok) continue;
    const blob = await res.blob();
    const f = new File([blob], file, { type: "application/pdf" });
    const pages = await countPdfPages(new Uint8Array(await blob.arrayBuffer()));
    view = await api.importSong([f], "pdf", pages);
    const s = view.songs.find((x) => x.title === SONGS.find((d) => d[0] === file)![1]);
    if (s) view = await api.edit(s.id, { tags, bpm });
  }
  if (!view) return;
  const byTitle = (t: string) => view!.songs.find((s) => s.title === t)!;
  for (const t of ["Amazing Grace", "Ode to Joy", "Danny Boy"]) {
    const s = byTitle(t);
    await api.opened(s.id, 0);
  }
  const gig = await api.createSetlist("Sunday service", ["Amazing Grace", "Danny Boy", "Ode to Joy"].map((t) => byTitle(t).id));
  const lesson = await api.createSetlist("Piano lesson", ["Minuet in G", "Greensleeves"].map((t) => byTitle(t).id));
  view = await api.library();
  update(view);
  void lesson;
  if (which === "setlists") setTab("setlists");
  if (which === "setlist") openSetlist(gig.id);
  if (which === "stand") await openSong(byTitle("Ode to Joy"), gig.view.setlists.find((l) => l.id === gig.id) ?? null, 2, 0);
  if (which === "stand-solo") await openSong(byTitle("Greensleeves"));
}
