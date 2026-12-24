//! Stave: the app's commands. The screens (src/) render the sheet music with pdf.js and
//! draw the annotations; this side keeps the library, setlists and annotations, stores the
//! imported files untouched, and builds and reads setlist bundles.

use serde::{Deserialize, Serialize};
use stave_core::bundle;
use stave_core::ink::{Ink, Stroke};
use stave_core::library::{Kind, Library, Setlist, Song, SongEdit};
use stave_core::names;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, State};

struct App {
    lib: Mutex<Library>,
    data: PathBuf,
    cache: PathBuf,
}

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

impl App {
    fn lib_path(&self) -> PathBuf {
        self.data.join("library.json")
    }

    fn save(&self, l: &Library) -> Res<()> {
        l.save(&self.lib_path()).map_err(|e| format!("Could not save your library: {e}"))
    }

    fn ink_path(&self, id: &str) -> PathBuf {
        self.data.join("ink").join(format!("{id}.json"))
    }

    fn song_dir(&self, id: &str) -> PathBuf {
        self.data.join("songs").join(id)
    }

    fn view(&self, l: &Library) -> LibraryView {
        LibraryView {
            songs: l.sorted().into_iter().cloned().collect(),
            setlists: l.setlists.clone(),
            data_dir: self.data.to_string_lossy().into_owned(),
        }
    }

    fn share_dir(&self) -> Res<PathBuf> {
        let dir = self.cache.join("share");
        std::fs::create_dir_all(&dir).map_err(err)?;
        Ok(dir)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LibraryView {
    songs: Vec<Song>,
    setlists: Vec<Setlist>,
    /// Absolute folder the song `files` are relative to.
    data_dir: String,
}

/// Ids come from the screens; keep them to safe file-name characters.
fn safe_id(id: &str) -> Res<&str> {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(id)
    } else {
        Err("bad id".into())
    }
}

/// File names for the share sheet: letters, digits, spaces and a few safe marks.
fn safe_name(s: &str) -> String {
    let n: String = s
        .chars()
        .map(|c| if c.is_alphanumeric() || " -_.,()".contains(c) { c } else { ' ' })
        .collect();
    let n = n.split_whitespace().collect::<Vec<_>>().join(" ");
    let n: String = n.chars().take(80).collect();
    if n.trim().is_empty() { "Stave".into() } else { n }
}


/// The request body as bytes. Desktop and iOS send it raw; Android's WebView cannot hand a
/// request body to the app, so there the page sends `{ "base64": "..." }` as JSON instead.
fn body_bytes<'a>(request: &'a Request<'_>) -> Option<std::borrow::Cow<'a, [u8]>> {
    use base64::Engine;
    use std::borrow::Cow;
    match request.body() {
        InvokeBody::Raw(b) => Some(Cow::Borrowed(b.as_slice())),
        InvokeBody::Json(v) => match v.get("base64").and_then(|s| s.as_str()) {
            Some(s) => base64::engine::general_purpose::STANDARD.decode(s).ok().map(Cow::Owned),
            None => v
                .as_array()?
                .iter()
                .map(|n| n.as_u64().and_then(|n| u8::try_from(n).ok()))
                .collect::<Option<Vec<u8>>>()
                .map(Cow::Owned),
        },
    }
}

const EXTS: [&str; 6] = ["pdf", "jpg", "jpeg", "png", "webp", "gif"];

#[tauri::command]
fn library(state: State<App>) -> LibraryView {
    let _ = std::fs::remove_dir_all(state.cache.join("share"));
    let l = state.lib.lock().unwrap();
    state.view(&l)
}

/// Writes one file of a song being imported. Body: the bytes. Headers: `x-id`, `x-index`
/// (page number for photos, 0 for a PDF), `x-ext`.
#[tauri::command]
fn song_file(state: State<App>, request: Request<'_>) -> Res<String> {
    let Some(bytes) = body_bytes(&request) else {
        return Err("expected the file's bytes".into());
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let id = header("x-id");
    let id = safe_id(&id)?;
    let index: u32 = header("x-index").parse().map_err(|_| "bad index")?;
    let ext = header("x-ext").to_ascii_lowercase();
    if !EXTS.contains(&ext.as_str()) {
        return Err("Stave opens PDF files and photos (JPEG, PNG, WebP).".into());
    }
    let dir = state.song_dir(id);
    std::fs::create_dir_all(&dir).map_err(err)?;
    let rel = format!("songs/{id}/{index}.{ext}");
    std::fs::write(state.data.join(&rel), &*bytes).map_err(|e| format!("Could not save the file: {e}"))?;
    Ok(rel)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewSong {
    id: String,
    /// The original file name, for the title guess.
    file_name: String,
    kind: Kind,
    files: Vec<String>,
    pages: u32,
    now: i64,
}

#[tauri::command]
fn song_commit(state: State<App>, song: NewSong) -> Res<LibraryView> {
    let id = safe_id(&song.id)?.to_string();
    let prefix = format!("songs/{id}/");
    if song.files.is_empty() || song.files.iter().any(|f| !f.starts_with(&prefix) || f.contains("..")) {
        return Err("bad files".into());
    }
    let g = names::guess(&song.file_name);
    let mut l = state.lib.lock().unwrap();
    l.add_song(Song {
        id,
        title: g.title,
        composer: g.composer,
        key: g.key,
        tags: vec![],
        bpm: None,
        kind: song.kind,
        files: song.files,
        pages: song.pages.max(1),
        added_ms: song.now,
        opened_ms: 0,
        page: 0,
    });
    state.save(&l)?;
    Ok(state.view(&l))
}

/// Removes a half-imported song's files.
#[tauri::command]
fn song_discard(state: State<App>, id: String) -> Res<()> {
    let id = safe_id(&id)?;
    let _ = std::fs::remove_dir_all(state.song_dir(id));
    Ok(())
}

#[tauri::command]
fn song_edit(state: State<App>, id: String, edit: SongEdit) -> Res<LibraryView> {
    let mut l = state.lib.lock().unwrap();
    l.edit_song(&id, &edit).map_err(err)?;
    state.save(&l)?;
    Ok(state.view(&l))
}

#[tauri::command]
fn song_opened(state: State<App>, id: String, page: u32, now: i64) -> Res<()> {
    let mut l = state.lib.lock().unwrap();
    l.opened(&id, page, now).map_err(err)?;
    state.save(&l)
}

#[tauri::command]
fn song_pages(state: State<App>, id: String, pages: u32) -> Res<()> {
    let mut l = state.lib.lock().unwrap();
    l.set_pages(&id, pages).map_err(err)?;
    state.save(&l)
}

#[tauri::command]
fn song_delete(state: State<App>, id: String) -> Res<LibraryView> {
    let id = safe_id(&id)?.to_string();
    let mut l = state.lib.lock().unwrap();
    l.delete_song(&id).map_err(err)?;
    state.save(&l)?;
    let _ = std::fs::remove_dir_all(state.song_dir(&id));
    let _ = std::fs::remove_file(state.ink_path(&id));
    Ok(state.view(&l))
}

/// Copies a song's files to the share folder with readable names; returns their paths.
#[tauri::command]
fn song_share(state: State<App>, id: String) -> Res<Vec<String>> {
    let song = {
        let l = state.lib.lock().unwrap();
        l.song(&id).map_err(err)?.clone()
    };
    let dir = state.share_dir()?;
    let base = safe_name(&song.title);
    let mut out = Vec::new();
    for (i, f) in song.files.iter().enumerate() {
        let ext = f.rsplit('.').next().unwrap_or("pdf");
        let name = if song.files.len() == 1 { format!("{base}.{ext}") } else { format!("{base} {}.{ext}", i + 1) };
        let dest = dir.join(name);
        std::fs::copy(state.data.join(f), &dest).map_err(|e| format!("Could not prepare the file: {e}"))?;
        out.push(dest.to_string_lossy().into_owned());
    }
    Ok(out)
}

// ---- Annotations -------------------------------------------------------------------------

#[tauri::command]
fn ink_get(state: State<App>, id: String) -> Res<Ink> {
    let id = safe_id(&id)?;
    Ok(Ink::load(&state.ink_path(id)))
}

fn with_ink(state: &App, id: &str, f: impl FnOnce(&mut Ink) -> bool) -> Res<Ink> {
    let id = safe_id(id)?;
    let path = state.ink_path(id);
    let mut ink = Ink::load(&path);
    if f(&mut ink) {
        ink.save(&path).map_err(|e| format!("Could not save the annotations: {e}"))?;
    }
    Ok(ink)
}

#[tauri::command]
fn ink_add(state: State<App>, id: String, page: u32, stroke: Stroke) -> Res<Ink> {
    with_ink(&state, &id, |ink| ink.add(page, stroke))
}

#[tauri::command]
fn ink_erase(state: State<App>, id: String, page: u32, x: f32, y: f32, radius: f32, aspect: f32) -> Res<Ink> {
    with_ink(&state, &id, |ink| ink.erase(page, x, y, radius, aspect) > 0)
}

#[tauri::command]
fn ink_undo(state: State<App>, id: String, page: u32) -> Res<Ink> {
    with_ink(&state, &id, |ink| ink.undo(page))
}

#[tauri::command]
fn ink_clear(state: State<App>, id: String, page: u32) -> Res<Ink> {
    with_ink(&state, &id, |ink| ink.clear(page))
}

// ---- Setlists ----------------------------------------------------------------------------

#[tauri::command]
fn setlist_create(state: State<App>, id: String, name: String, songs: Vec<String>, now: i64) -> Res<LibraryView> {
    let id = safe_id(&id)?.to_string();
    let mut l = state.lib.lock().unwrap();
    l.create_setlist(&id, &name, now).map_err(err)?;
    l.set_setlist_songs(&id, &songs).map_err(err)?;
    state.save(&l)?;
    Ok(state.view(&l))
}

#[tauri::command]
fn setlist_rename(state: State<App>, id: String, name: String) -> Res<LibraryView> {
    let mut l = state.lib.lock().unwrap();
    l.rename_setlist(&id, &name).map_err(err)?;
    state.save(&l)?;
    Ok(state.view(&l))
}

#[tauri::command]
fn setlist_songs(state: State<App>, id: String, songs: Vec<String>) -> Res<LibraryView> {
    let mut l = state.lib.lock().unwrap();
    l.set_setlist_songs(&id, &songs).map_err(err)?;
    state.save(&l)?;
    Ok(state.view(&l))
}

#[tauri::command]
fn setlist_delete(state: State<App>, id: String) -> Res<LibraryView> {
    let mut l = state.lib.lock().unwrap();
    l.delete_setlist(&id).map_err(err)?;
    state.save(&l)?;
    Ok(state.view(&l))
}

/// Builds `<name>.stave` in the share folder and returns its path.
#[tauri::command]
fn setlist_export(state: State<App>, id: String) -> Res<String> {
    let (list, songs) = {
        let l = state.lib.lock().unwrap();
        let list = l.setlist(&id).map_err(err)?.clone();
        let mut unique: Vec<Song> = Vec::new();
        for sid in &list.songs {
            if !unique.iter().any(|s| &s.id == sid) {
                unique.push(l.song(sid).map_err(err)?.clone());
            }
        }
        (list, unique)
    };
    if songs.is_empty() {
        return Err("Add some songs to the setlist first.".into());
    }
    let order: Vec<usize> =
        list.songs.iter().filter_map(|sid| songs.iter().position(|s| &s.id == sid)).collect();
    let with_ink: Vec<(Song, Ink)> = songs.into_iter().map(|s| {
        let ink = Ink::load(&state.ink_path(&s.id));
        (s, ink)
    }).collect();
    let data = state.data.clone();
    let bytes = bundle::export(&list.name, &with_ink, &order, |rel| std::fs::read(data.join(rel))).map_err(err)?;
    let path = state.share_dir()?.join(format!("{}.stave", safe_name(&list.name)));
    std::fs::write(&path, bytes).map_err(|e| format!("Could not write the setlist file: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportedSetlist {
    library: LibraryView,
    setlist: String,
    songs: usize,
}

/// Opens a `.stave` bundle: adds its songs to the library and its setlist.
/// Body: the bundle's bytes. Headers: `x-now`, `x-id` (a fresh id prefix).
#[tauri::command]
fn setlist_import(state: State<App>, request: Request<'_>) -> Res<ImportedSetlist> {
    let Some(bytes) = body_bytes(&request) else {
        return Err("expected the file's bytes".into());
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let now: i64 = header("x-now").parse().unwrap_or(0);
    let prefix = header("x-id");
    let prefix = safe_id(&prefix)?;
    let b = bundle::import(&bytes).map_err(err)?;
    let mut ids = Vec::new();
    let mut new_songs = Vec::new();
    for (i, (s, files)) in b.songs.into_iter().enumerate() {
        let id = format!("{prefix}-{i}");
        let dir = state.song_dir(&id);
        std::fs::create_dir_all(&dir).map_err(err)?;
        let mut rels = Vec::new();
        for (n, (ext, data)) in files.iter().enumerate() {
            let ext = if EXTS.contains(&ext.as_str()) { ext.as_str() } else { "bin" };
            let rel = format!("songs/{id}/{n}.{ext}");
            std::fs::write(state.data.join(&rel), data).map_err(|e| format!("Could not save the file: {e}"))?;
            rels.push(rel);
        }
        if s.ink.count() > 0 {
            s.ink.save(&state.ink_path(&id)).map_err(err)?;
        }
        new_songs.push(Song {
            id: id.clone(),
            title: s.title,
            composer: s.composer,
            key: s.key,
            tags: s.tags,
            bpm: s.bpm,
            kind: s.kind,
            files: rels,
            pages: s.pages.max(1),
            added_ms: now,
            opened_ms: 0,
            page: 0,
        });
        ids.push(id);
    }
    let count = new_songs.len();
    let setlist_id = format!("{prefix}-set");
    let order: Vec<String> = b.order.iter().map(|&i| ids[i].clone()).collect();
    let mut l = state.lib.lock().unwrap();
    for s in new_songs {
        l.add_song(s);
    }
    let name = if b.name.trim().is_empty() { "Shared setlist".to_string() } else { b.name };
    l.create_setlist(&setlist_id, &name, now).map_err(err)?;
    l.set_setlist_songs(&setlist_id, &order).map_err(err)?;
    state.save(&l)?;
    Ok(ImportedSetlist { library: state.view(&l), setlist: setlist_id, songs: count })
}

fn app_dirs(app: &tauri::App) -> (PathBuf, PathBuf) {
    let data = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("stave"));
    let cache = app.path().app_cache_dir().unwrap_or_else(|_| data.join("cache"));
    (data, cache)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_mobilekit::init())
        .setup(|app| {
            let (data, cache) = app_dirs(app);
            let _ = std::fs::create_dir_all(&data);
            let _ = std::fs::create_dir_all(&cache);
            let lib = Library::load(&data.join("library.json"));
            app.manage(App { lib: Mutex::new(lib), data, cache });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library,
            song_file,
            song_commit,
            song_discard,
            song_edit,
            song_opened,
            song_pages,
            song_delete,
            song_share,
            ink_get,
            ink_add,
            ink_erase,
            ink_undo,
            ink_clear,
            setlist_create,
            setlist_rename,
            setlist_songs,
            setlist_delete,
            setlist_export,
            setlist_import,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Stave");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_ids() {
        assert!(safe_id("m2x9-ab_1").is_ok());
        assert!(safe_id("../etc").is_err());
        assert_eq!(safe_name("Friday / gig: set 1?"), "Friday gig set 1");
        assert_eq!(safe_name("***"), "Stave");
    }
}
