//! Guessing a song's title, composer and key from its file name, so an imported library
//! is tidy without typing: "Autumn_Leaves - Kosma (Gm).pdf" becomes title "Autumn Leaves",
//! composer "Kosma", key "Gm".

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Guess {
    pub title: String,
    pub composer: String,
    pub key: String,
}

const KEY_WORDS: [&str; 4] = ["major", "minor", "maj", "min"];

/// Whether `s` reads like a musical key: "C", "Bb", "F#m", "Eb major", "G minor".
pub fn looks_like_key(s: &str) -> bool {
    let s = s.trim();
    let mut parts = s.split_whitespace();
    let Some(first) = parts.next() else { return false };
    let rest: Vec<&str> = parts.collect();
    if rest.len() > 1 || (rest.len() == 1 && !KEY_WORDS.contains(&rest[0].to_lowercase().as_str())) {
        return false;
    }
    let mut ch = first.chars();
    let Some(letter) = ch.next() else { return false };
    if !matches!(letter.to_ascii_uppercase(), 'A'..='G') || !letter.is_ascii_uppercase() {
        return false;
    }
    let tail: String = ch.collect();
    matches!(tail.as_str(), "" | "b" | "#" | "m" | "bm" | "#m" | "♭" | "♯" | "♭m" | "♯m")
}

fn clean(s: &str) -> String {
    let s: String = s.chars().map(|c| if c == '_' { ' ' } else { c }).collect();
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Splits a file name (with or without its extension) into title, composer and key.
pub fn guess(file_name: &str) -> Guess {
    let stem = match file_name.rsplit_once('.') {
        Some((a, ext)) if !a.is_empty() && ext.len() <= 5 && ext.chars().all(|c| c.is_ascii_alphanumeric()) => a,
        _ => file_name,
    };
    let mut text = clean(stem);
    let mut key = String::new();

    // A key in brackets anywhere: "(Gm)", "[Bb]".
    for (open, close) in [('(', ')'), ('[', ']')] {
        let mut out = String::new();
        let mut rest = text.as_str();
        while let Some(i) = rest.find(open) {
            let Some(j) = rest[i..].find(close) else { break };
            let inner = &rest[i + 1..i + j];
            out.push_str(&rest[..i]);
            if key.is_empty() && looks_like_key(inner) {
                key = inner.trim().to_string();
            } else {
                out.push_str(&rest[i..i + j + 1]);
            }
            rest = &rest[i + j + 1..];
        }
        out.push_str(rest);
        text = clean(&out);
    }

    // "Title - Composer" (or the other way round when the first part is shorter and
    // looks like a name is hard to tell, so the first part is always the title).
    let (mut title, mut composer) = match text.split_once(" - ") {
        Some((a, b)) => (a.trim().to_string(), b.trim().to_string()),
        None => (text.clone(), String::new()),
    };
    // A trailing key with a dash: "Blue Bossa - Cm".
    if key.is_empty() && looks_like_key(&composer) {
        key = std::mem::take(&mut composer);
    }
    if let Some((c, k)) = composer.rsplit_once(" - ") {
        if key.is_empty() && looks_like_key(k) {
            key = k.trim().to_string();
            composer = c.trim().to_string();
        }
    }
    if title.is_empty() {
        title = if composer.is_empty() { "Untitled".into() } else { std::mem::take(&mut composer) };
    }
    Guess { title, composer, key }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn g(t: &str, c: &str, k: &str) -> Guess {
        Guess { title: t.into(), composer: c.into(), key: k.into() }
    }

    #[test]
    fn keys() {
        for k in ["C", "Bb", "F#m", "Eb major", "G minor", "Am", "C#"] {
            assert!(looks_like_key(k), "{k}");
        }
        for k in ["H", "Cmaj7", "piano", "Bbb", "Opus 3", "", "c"] {
            assert!(!looks_like_key(k), "{k}");
        }
    }

    #[test]
    fn file_names() {
        assert_eq!(guess("Autumn_Leaves - Kosma (Gm).pdf"), g("Autumn Leaves", "Kosma", "Gm"));
        assert_eq!(guess("Blue Bossa - Cm.pdf"), g("Blue Bossa", "", "Cm"));
        assert_eq!(guess("Clair de Lune - Debussy - Db.PDF"), g("Clair de Lune", "Debussy", "Db"));
        assert_eq!(guess("hallelujah.pdf"), g("hallelujah", "", ""));
        assert_eq!(guess("Moon River [Bb] (vocal).pdf"), g("Moon River (vocal)", "", "Bb"));
        assert_eq!(guess("  Take   Five  .pdf"), g("Take Five", "", ""));
        assert_eq!(guess(".pdf"), g(".pdf", "", ""));
        assert_eq!(guess("Song.v2.final"), g("Song.v2", "", ""));
    }
}
