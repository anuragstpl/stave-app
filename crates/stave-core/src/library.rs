//! The library: songs (a PDF or a set of photographed pages each) and setlists.
//!
//! A song's files are never changed after import: page order, annotations and the last
//! page you were on are stored alongside, so the original sheet music is always intact.

use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// One PDF file.
    Pdf,
    /// One image per page.
    Images,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub composer: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub tags: Vec<String>,
    /// Metronome tempo for this song, if set.
    #[serde(default)]
    pub bpm: Option<u32>,
    pub kind: Kind,
    /// Files relative to the app's data folder: one PDF, or one image per page.
    pub files: Vec<String>,
    pub pages: u32,
    pub added_ms: i64,
    #[serde(default)]
    pub opened_ms: i64,
    /// Last page shown, from 0.
    #[serde(default)]
    pub page: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setlist {
    pub id: String,
    pub name: String,
    /// Song ids in playing order (a song may appear more than once).
    pub songs: Vec<String>,
    pub created_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Library {
    pub songs: Vec<Song>,
    pub setlists: Vec<Setlist>,
}

/// Fields of a song the user can edit.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SongEdit {
    pub title: Option<String>,
    pub composer: Option<String>,
    pub key: Option<String>,
    pub tags: Option<Vec<String>>,
    /// `Some(0)` clears the tempo.
    pub bpm: Option<u32>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum LibraryError {
    NoSong,
    NoSetlist,
    BadName,
}

impl std::fmt::Display for LibraryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LibraryError::NoSong => write!(f, "That song is no longer in your library."),
            LibraryError::NoSetlist => write!(f, "That setlist no longer exists."),
            LibraryError::BadName => write!(f, "Give it a name first."),
        }
    }
}

impl std::error::Error for LibraryError {}

fn tidy(s: &str, max: usize) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

fn tidy_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t = tidy(t, 30);
        if !t.is_empty() && !out.iter().any(|o| o.eq_ignore_ascii_case(&t)) {
            out.push(t);
        }
    }
    out.truncate(12);
    out
}

/// Sort key: case-insensitive, ignoring a leading "The " or "A ".
pub fn sort_key(title: &str) -> String {
    let t = title.trim().to_lowercase();
    for p in ["the ", "a ", "an "] {
        if let Some(rest) = t.strip_prefix(p) {
            if !rest.is_empty() {
                return rest.to_string();
            }
        }
    }
    t
}

impl Library {
    pub fn load(path: &Path) -> Library {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    /// Writes to a temporary file first, so a crash never leaves half a library.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec(self).unwrap_or_default())?;
        std::fs::rename(&tmp, path)
    }

    pub fn song(&self, id: &str) -> Result<&Song, LibraryError> {
        self.songs.iter().find(|s| s.id == id).ok_or(LibraryError::NoSong)
    }

    fn song_mut(&mut self, id: &str) -> Result<&mut Song, LibraryError> {
        self.songs.iter_mut().find(|s| s.id == id).ok_or(LibraryError::NoSong)
    }

    pub fn setlist(&self, id: &str) -> Result<&Setlist, LibraryError> {
        self.setlists.iter().find(|s| s.id == id).ok_or(LibraryError::NoSetlist)
    }

    fn setlist_mut(&mut self, id: &str) -> Result<&mut Setlist, LibraryError> {
        self.setlists.iter_mut().find(|s| s.id == id).ok_or(LibraryError::NoSetlist)
    }

    pub fn add_song(&mut self, mut song: Song) -> &Song {
        song.title = tidy(&song.title, 120);
        if song.title.is_empty() {
            song.title = "Untitled".into();
        }
        song.composer = tidy(&song.composer, 80);
        song.key = tidy(&song.key, 12);
        song.tags = tidy_tags(&song.tags);
        self.songs.retain(|s| s.id != song.id);
        self.songs.push(song);
        self.songs.last().unwrap()
    }

    pub fn edit_song(&mut self, id: &str, e: &SongEdit) -> Result<&Song, LibraryError> {
        let s = self.song_mut(id)?;
        if let Some(t) = &e.title {
            let t = tidy(t, 120);
            if t.is_empty() {
                return Err(LibraryError::BadName);
            }
            s.title = t;
        }
        if let Some(c) = &e.composer {
            s.composer = tidy(c, 80);
        }
        if let Some(k) = &e.key {
            s.key = tidy(k, 12);
        }
        if let Some(t) = &e.tags {
            s.tags = tidy_tags(t);
        }
        if let Some(b) = e.bpm {
            s.bpm = if b == 0 { None } else { Some(b.clamp(20, 300)) };
        }
        Ok(s)
    }

    /// Remembers that the song was opened and on which page.
    pub fn opened(&mut self, id: &str, page: u32, now_ms: i64) -> Result<(), LibraryError> {
        let s = self.song_mut(id)?;
        s.page = page.min(s.pages.saturating_sub(1));
        s.opened_ms = now_ms;
        Ok(())
    }

    /// Sets the page count once the screens have read the PDF.
    pub fn set_pages(&mut self, id: &str, pages: u32) -> Result<(), LibraryError> {
        let s = self.song_mut(id)?;
        s.pages = pages.max(1);
        Ok(())
    }

    /// Removes a song (and every place it appears in a setlist). Returns it so its files
    /// can be deleted.
    pub fn delete_song(&mut self, id: &str) -> Result<Song, LibraryError> {
        let i = self.songs.iter().position(|s| s.id == id).ok_or(LibraryError::NoSong)?;
        for l in &mut self.setlists {
            l.songs.retain(|s| s != id);
        }
        Ok(self.songs.remove(i))
    }

    /// Songs in title order.
    pub fn sorted(&self) -> Vec<&Song> {
        let mut v: Vec<&Song> = self.songs.iter().collect();
        v.sort_by(|a, b| sort_key(&a.title).cmp(&sort_key(&b.title)).then(a.added_ms.cmp(&b.added_ms)));
        v
    }

    /// Songs whose title, composer, key or a tag contains every word of `query`.
    pub fn search(&self, query: &str) -> Vec<&Song> {
        let words: Vec<String> = query.split_whitespace().map(|w| w.to_lowercase()).collect();
        self.sorted()
            .into_iter()
            .filter(|s| {
                let hay = format!("{} {} {} {}", s.title, s.composer, s.key, s.tags.join(" ")).to_lowercase();
                words.iter().all(|w| hay.contains(w.as_str()))
            })
            .collect()
    }

    pub fn create_setlist(&mut self, id: &str, name: &str, now_ms: i64) -> Result<&Setlist, LibraryError> {
        let name = tidy(name, 80);
        if name.is_empty() {
            return Err(LibraryError::BadName);
        }
        self.setlists.push(Setlist { id: id.to_string(), name, songs: Vec::new(), created_ms: now_ms });
        Ok(self.setlists.last().unwrap())
    }

    pub fn rename_setlist(&mut self, id: &str, name: &str) -> Result<(), LibraryError> {
        let name = tidy(name, 80);
        if name.is_empty() {
            return Err(LibraryError::BadName);
        }
        self.setlist_mut(id)?.name = name;
        Ok(())
    }

    pub fn delete_setlist(&mut self, id: &str) -> Result<(), LibraryError> {
        let i = self.setlists.iter().position(|s| s.id == id).ok_or(LibraryError::NoSetlist)?;
        self.setlists.remove(i);
        Ok(())
    }

    /// Replaces a setlist's songs (after adding, removing or reordering). Unknown ids are
    /// dropped.
    pub fn set_setlist_songs(&mut self, id: &str, songs: &[String]) -> Result<&Setlist, LibraryError> {
        let known: Vec<String> = songs.iter().filter(|s| self.songs.iter().any(|x| &x.id == *s)).cloned().collect();
        let l = self.setlist_mut(id)?;
        l.songs = known;
        Ok(l)
    }

    /// Setlists that contain this song.
    pub fn setlists_with(&self, song: &str) -> Vec<&Setlist> {
        self.setlists.iter().filter(|l| l.songs.iter().any(|s| s == song)).collect()
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn song(id: &str, title: &str) -> Song {
        Song {
            id: id.into(),
            title: title.into(),
            composer: String::new(),
            key: String::new(),
            tags: vec![],
            bpm: None,
            kind: Kind::Pdf,
            files: vec![format!("songs/{id}.pdf")],
            pages: 3,
            added_ms: 1,
            opened_ms: 0,
            page: 0,
        }
    }

    #[test]
    fn adds_edits_and_sorts() {
        let mut l = Library::default();
        l.add_song(Song { tags: vec!["jazz".into(), " Jazz ".into(), "  ".into()], ..song("a", "  The   Girl from Ipanema ") });
        l.add_song(song("b", "Autumn Leaves"));
        l.add_song(song("c", "Blue Bossa"));
        assert_eq!(l.song("a").unwrap().title, "The Girl from Ipanema");
        assert_eq!(l.song("a").unwrap().tags, vec!["jazz"]);
        let order: Vec<&str> = l.sorted().iter().map(|s| s.id.as_str()).collect();
        assert_eq!(order, ["b", "c", "a"]);

        let e = SongEdit { composer: Some("Kosma".into()), key: Some("Gm".into()), bpm: Some(500), ..Default::default() };
        let s = l.edit_song("b", &e).unwrap();
        assert_eq!((s.composer.as_str(), s.key.as_str(), s.bpm), ("Kosma", "Gm", Some(300)));
        assert_eq!(l.edit_song("b", &SongEdit { bpm: Some(0), ..Default::default() }).unwrap().bpm, None);
        assert_eq!(l.edit_song("b", &SongEdit { title: Some("  ".into()), ..Default::default() }).unwrap_err(), LibraryError::BadName);
        assert_eq!(l.edit_song("zz", &SongEdit::default()).unwrap_err(), LibraryError::NoSong);
    }

    #[test]
    fn searches_every_word() {
        let mut l = Library::default();
        l.add_song(Song { composer: "Kosma".into(), key: "Gm".into(), ..song("b", "Autumn Leaves") });
        l.add_song(Song { tags: vec!["latin".into()], ..song("c", "Blue Bossa") });
        assert_eq!(l.search("autumn kosma").len(), 1);
        assert_eq!(l.search("LATIN")[0].id, "c");
        assert_eq!(l.search("").len(), 2);
        assert!(l.search("autumn latin").is_empty());
    }

    #[test]
    fn setlists_follow_songs() {
        let mut l = Library::default();
        l.add_song(song("a", "One"));
        l.add_song(song("b", "Two"));
        l.create_setlist("s1", " Friday gig ", 5).unwrap();
        assert_eq!(l.create_setlist("s2", "   ", 5).unwrap_err(), LibraryError::BadName);
        let ids = vec!["b".to_string(), "a".to_string(), "ghost".to_string(), "b".to_string()];
        assert_eq!(l.set_setlist_songs("s1", &ids).unwrap().songs, vec!["b", "a", "b"]);
        assert_eq!(l.setlists_with("a").len(), 1);
        l.delete_song("b").unwrap();
        assert_eq!(l.setlist("s1").unwrap().songs, vec!["a"]);
        l.rename_setlist("s1", "Saturday").unwrap();
        assert_eq!(l.setlist("s1").unwrap().name, "Saturday");
        l.delete_setlist("s1").unwrap();
        assert_eq!(l.setlist("s1").unwrap_err(), LibraryError::NoSetlist);
    }

    #[test]
    fn page_memory_and_round_trip() {
        let dir = std::env::temp_dir().join(format!("stave-lib-{}", std::process::id()));
        let path = dir.join("library.json");
        let mut l = Library::default();
        l.add_song(song("a", "One"));
        l.opened("a", 99, 7).unwrap();
        assert_eq!(l.song("a").unwrap().page, 2);
        l.set_pages("a", 0).unwrap();
        assert_eq!(l.song("a").unwrap().pages, 1);
        l.save(&path).unwrap();
        assert_eq!(Library::load(&path), l);
        std::fs::write(&path, b"nonsense").unwrap();
        assert_eq!(Library::load(&path), Library::default());
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn sort_keys() {
        assert_eq!(sort_key("The Entertainer"), "entertainer");
        assert_eq!(sort_key("A"), "a");
        assert_eq!(sort_key("An Affair"), "affair");
    }
}
