//! Setlist bundles: one `.stave` file (a zip) with a setlist's songs, their files and
//! annotations, so a bandmate can open the whole set in one go.

use crate::ink::Ink;
use crate::library::{Kind, Song};
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Read, Write};
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

pub const FORMAT: &str = "stave-setlist";
const MAX_SONGS: usize = 300;
const MAX_FILES_PER_SONG: usize = 200;
const MAX_TOTAL_BYTES: u64 = 600 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleSong {
    pub title: String,
    #[serde(default)]
    pub composer: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub bpm: Option<u32>,
    pub kind: Kind,
    pub pages: u32,
    /// Paths inside the zip.
    pub files: Vec<String>,
    #[serde(default)]
    pub ink: Ink,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    version: u32,
    name: String,
    songs: Vec<BundleSong>,
    /// Playing order, as indexes into `songs`.
    order: Vec<usize>,
}

/// A bundle read back: the song details, and each song's file bytes with their extension.
#[derive(Debug, Clone, PartialEq)]
pub struct Imported {
    pub name: String,
    pub songs: Vec<(BundleSong, Vec<(String, Vec<u8>)>)>,
    pub order: Vec<usize>,
}

#[derive(Debug)]
pub enum BundleError {
    NotABundle,
    TooBig,
    Missing(String),
    Io(String),
}

impl std::fmt::Display for BundleError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BundleError::NotABundle => write!(f, "This file is not a Stave setlist."),
            BundleError::TooBig => write!(f, "This setlist is too large to open."),
            BundleError::Missing(p) => write!(f, "The setlist is missing a file ({p})."),
            BundleError::Io(e) => write!(f, "Could not read the setlist: {e}"),
        }
    }
}

impl std::error::Error for BundleError {}

fn io(e: impl std::fmt::Display) -> BundleError {
    BundleError::Io(e.to_string())
}

fn ext_of(path: &str) -> String {
    match path.rsplit_once('.') {
        Some((_, e)) if e.len() <= 5 && e.chars().all(|c| c.is_ascii_alphanumeric()) => e.to_ascii_lowercase(),
        _ => "bin".into(),
    }
}

/// Builds the zip. `order` holds indexes into `songs`; `read` returns a song file's bytes
/// given its path relative to the data folder.
pub fn export(
    name: &str,
    songs: &[(Song, Ink)],
    order: &[usize],
    read: impl Fn(&str) -> std::io::Result<Vec<u8>>,
) -> Result<Vec<u8>, BundleError> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut manifest = Manifest {
        format: FORMAT.into(),
        version: 1,
        name: name.to_string(),
        songs: Vec::new(),
        order: order.iter().copied().filter(|&i| i < songs.len()).collect(),
    };
    for (i, (song, ink)) in songs.iter().enumerate() {
        let mut files = Vec::new();
        for (n, f) in song.files.iter().enumerate() {
            let bytes = read(f).map_err(|e| BundleError::Io(format!("{}: {e}", song.title)))?;
            let path = format!("song-{i}/{n}.{}", ext_of(f));
            zip.start_file(path.as_str(), stored).map_err(io)?;
            zip.write_all(&bytes).map_err(io)?;
            files.push(path);
        }
        manifest.songs.push(BundleSong {
            title: song.title.clone(),
            composer: song.composer.clone(),
            key: song.key.clone(),
            tags: song.tags.clone(),
            bpm: song.bpm,
            kind: song.kind,
            pages: song.pages,
            files,
            ink: ink.clone(),
        });
    }
    zip.start_file("stave.json", deflated).map_err(io)?;
    zip.write_all(&serde_json::to_vec_pretty(&manifest).map_err(io)?).map_err(io)?;
    Ok(zip.finish().map_err(io)?.into_inner())
}

/// Reads a bundle made by [`export`], checking sizes and paths as it goes.
pub fn import(bytes: &[u8]) -> Result<Imported, BundleError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| BundleError::NotABundle)?;
    let manifest: Manifest = {
        let mut f = zip.by_name("stave.json").map_err(|_| BundleError::NotABundle)?;
        if f.size() > 20 * 1024 * 1024 {
            return Err(BundleError::TooBig);
        }
        let mut s = Vec::new();
        f.read_to_end(&mut s).map_err(io)?;
        serde_json::from_slice(&s).map_err(|_| BundleError::NotABundle)?
    };
    if manifest.format != FORMAT {
        return Err(BundleError::NotABundle);
    }
    if manifest.songs.len() > MAX_SONGS {
        return Err(BundleError::TooBig);
    }
    let mut total = 0u64;
    let mut songs = Vec::new();
    for s in manifest.songs {
        if s.files.is_empty() || s.files.len() > MAX_FILES_PER_SONG {
            return Err(BundleError::NotABundle);
        }
        let mut files = Vec::new();
        for p in &s.files {
            let mut f = zip.by_name(p).map_err(|_| BundleError::Missing(p.clone()))?;
            total += f.size();
            if total > MAX_TOTAL_BYTES {
                return Err(BundleError::TooBig);
            }
            let mut b = Vec::with_capacity(f.size() as usize);
            f.read_to_end(&mut b).map_err(io)?;
            files.push((ext_of(p), b));
        }
        songs.push((s, files));
    }
    let order = manifest.order.into_iter().filter(|&i| i < songs.len()).collect();
    Ok(Imported { name: manifest.name, songs, order })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ink::{Stroke, Tool};
    use crate::library::tests::song;

    #[test]
    fn round_trip() {
        let mut ink = Ink::default();
        ink.add(0, Stroke { tool: Tool::Highlighter, color: "#ffd60a".into(), width: 0.02, points: vec![[0.1, 0.1], [0.5, 0.1]] });
        let a = Song { composer: "Kosma".into(), bpm: Some(120), ..song("a", "Autumn Leaves") };
        let b = Song {
            kind: Kind::Images,
            files: vec!["songs/b/0.jpg".into(), "songs/b/1.jpg".into()],
            pages: 2,
            ..song("b", "Blue Bossa")
        };
        let read = |p: &str| -> std::io::Result<Vec<u8>> { Ok(format!("bytes of {p}").into_bytes()) };
        let zip = export("Friday", &[(a, ink.clone()), (b, Ink::default())], &[1, 0, 1, 9], read).unwrap();
        let back = import(&zip).unwrap();
        assert_eq!(back.name, "Friday");
        assert_eq!(back.order, vec![1, 0, 1]);
        assert_eq!(back.songs.len(), 2);
        let (s0, f0) = &back.songs[0];
        assert_eq!((s0.title.as_str(), s0.composer.as_str(), s0.bpm), ("Autumn Leaves", "Kosma", Some(120)));
        assert_eq!(s0.ink, ink);
        assert_eq!(f0[0], ("pdf".to_string(), b"bytes of songs/a.pdf".to_vec()));
        let (s1, f1) = &back.songs[1];
        assert_eq!(s1.kind, Kind::Images);
        assert_eq!(f1.len(), 2);
        assert_eq!(f1[1].0, "jpg");
    }

    #[test]
    fn rejects_other_files() {
        assert!(matches!(import(b"%PDF-1.7 not a zip"), Err(BundleError::NotABundle)));
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("stave.json", SimpleFileOptions::default()).unwrap();
        zip.write_all(br#"{"format":"something-else","version":1,"name":"x","songs":[],"order":[]}"#).unwrap();
        let bytes = zip.finish().unwrap().into_inner();
        assert!(matches!(import(&bytes), Err(BundleError::NotABundle)));
    }

    #[test]
    fn reports_missing_files() {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("stave.json", SimpleFileOptions::default()).unwrap();
        zip.write_all(br#"{"format":"stave-setlist","version":1,"name":"x","songs":[{"title":"A","kind":"pdf","pages":1,"files":["song-0/0.pdf"]}],"order":[0]}"#).unwrap();
        let bytes = zip.finish().unwrap().into_inner();
        assert!(matches!(import(&bytes), Err(BundleError::Missing(p)) if p == "song-0/0.pdf"));
    }
}
