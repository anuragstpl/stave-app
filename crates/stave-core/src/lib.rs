//! Stave core, shared by the Android and iOS apps:
//!
//! - [`library`]: songs, setlists, the page you were on, tempo per song
//! - [`ink`]: pen and highlighter annotations kept apart from the sheet music
//! - [`names`]: tidy titles, composers and keys from file names
//! - [`bundle`]: sharing a whole setlist as one `.stave` file

pub mod bundle;
pub mod ink;
pub mod library;
pub mod names;

pub use ink::{Ink, Stroke, Tool};
pub use library::{Kind, Library, LibraryError, Setlist, Song, SongEdit};
