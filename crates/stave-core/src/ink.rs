//! Annotations: pen and highlighter strokes drawn over a song's pages. They are kept in
//! their own file per song and drawn on top of the page, so the sheet music itself is never
//! changed and every mark can be erased.
//!
//! Points are fractions of the page (0..1 across, 0..1 down), so marks stay in place at any
//! zoom, on any screen.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tool {
    Pen,
    Highlighter,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stroke {
    pub tool: Tool,
    /// "#rrggbb".
    pub color: String,
    /// Line width as a fraction of the page width.
    pub width: f32,
    pub points: Vec<[f32; 2]>,
}

/// Every annotated page of one song, by page number (from 0).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Ink {
    pub pages: BTreeMap<u32, Vec<Stroke>>,
}

const MAX_POINTS: usize = 4000;
const MAX_STROKES_PER_PAGE: usize = 2000;

fn valid_color(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|h| h.is_ascii_hexdigit())
}

/// Distance from `p` to the segment `a`-`b`, with y scaled by the page's height/width.
fn seg_dist(p: [f32; 2], a: [f32; 2], b: [f32; 2], aspect: f32) -> f32 {
    let (px, py) = (p[0], p[1] * aspect);
    let (ax, ay) = (a[0], a[1] * aspect);
    let (bx, by) = (b[0], b[1] * aspect);
    let (dx, dy) = (bx - ax, by - ay);
    let len2 = dx * dx + dy * dy;
    let t = if len2 > 0.0 { (((px - ax) * dx + (py - ay) * dy) / len2).clamp(0.0, 1.0) } else { 0.0 };
    let (cx, cy) = (ax + t * dx, ay + t * dy);
    ((px - cx).powi(2) + (py - cy).powi(2)).sqrt()
}

/// Ramer-Douglas-Peucker: drops points that lie within `tol` of the line, so a long
/// stroke is stored with a fraction of the points the finger produced.
pub fn simplify(points: &[[f32; 2]], tol: f32) -> Vec<[f32; 2]> {
    if points.len() < 3 {
        return points.to_vec();
    }
    let mut keep = vec![false; points.len()];
    keep[0] = true;
    keep[points.len() - 1] = true;
    let mut stack = vec![(0usize, points.len() - 1)];
    while let Some((s, e)) = stack.pop() {
        let mut best = 0.0;
        let mut at = 0;
        for i in s + 1..e {
            let d = seg_dist(points[i], points[s], points[e], 1.0);
            if d > best {
                best = d;
                at = i;
            }
        }
        if best > tol {
            keep[at] = true;
            stack.push((s, at));
            stack.push((at, e));
        }
    }
    points.iter().zip(keep).filter(|(_, k)| *k).map(|(p, _)| *p).collect()
}

impl Ink {
    pub fn load(path: &Path) -> Ink {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if self.pages.is_empty() {
            return match std::fs::remove_file(path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            };
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec(self).unwrap_or_default())?;
        std::fs::rename(&tmp, path)
    }

    pub fn page(&self, page: u32) -> &[Stroke] {
        self.pages.get(&page).map(|v| v.as_slice()).unwrap_or(&[])
    }

    /// Adds a stroke after checking it; returns false if it was rejected.
    pub fn add(&mut self, page: u32, mut stroke: Stroke) -> bool {
        if stroke.points.is_empty() || !valid_color(&stroke.color) || !(0.0005..=0.2).contains(&stroke.width) {
            return false;
        }
        if stroke.points.iter().any(|p| !p[0].is_finite() || !p[1].is_finite()) {
            return false;
        }
        for p in &mut stroke.points {
            p[0] = p[0].clamp(-0.05, 1.05);
            p[1] = p[1].clamp(-0.05, 1.05);
        }
        stroke.points = simplify(&stroke.points, stroke.width * 0.15);
        stroke.points.truncate(MAX_POINTS);
        let list = self.pages.entry(page).or_default();
        if list.len() >= MAX_STROKES_PER_PAGE {
            return false;
        }
        list.push(stroke);
        true
    }

    /// Removes every stroke passing within `radius` (fraction of page width) of the point.
    /// `aspect` is the page's height divided by its width. Returns how many were removed.
    pub fn erase(&mut self, page: u32, x: f32, y: f32, radius: f32, aspect: f32) -> usize {
        let Some(list) = self.pages.get_mut(&page) else { return 0 };
        let before = list.len();
        list.retain(|s| {
            let reach = radius + s.width / 2.0;
            let hit = if s.points.len() == 1 {
                seg_dist([x, y], s.points[0], s.points[0], aspect) <= reach
            } else {
                s.points.windows(2).any(|w| seg_dist([x, y], w[0], w[1], aspect) <= reach)
            };
            !hit
        });
        let removed = before - list.len();
        if list.is_empty() {
            self.pages.remove(&page);
        }
        removed
    }

    /// Takes back the last stroke on the page.
    pub fn undo(&mut self, page: u32) -> bool {
        let Some(list) = self.pages.get_mut(&page) else { return false };
        let popped = list.pop().is_some();
        if list.is_empty() {
            self.pages.remove(&page);
        }
        popped
    }

    pub fn clear(&mut self, page: u32) -> bool {
        self.pages.remove(&page).is_some()
    }

    pub fn count(&self) -> usize {
        self.pages.values().map(|v| v.len()).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(x0: f32, y0: f32, x1: f32, y1: f32) -> Stroke {
        let pts = (0..=20).map(|i| {
            let t = i as f32 / 20.0;
            [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]
        });
        Stroke { tool: Tool::Pen, color: "#d62828".into(), width: 0.004, points: pts.collect() }
    }

    #[test]
    fn straight_lines_simplify_to_two_points() {
        let s = line(0.1, 0.1, 0.9, 0.5);
        assert_eq!(simplify(&s.points, 0.001).len(), 2);
        let bent = vec![[0.0, 0.0], [0.5, 0.3], [1.0, 0.0]];
        assert_eq!(simplify(&bent, 0.01).len(), 3);
    }

    #[test]
    fn add_validates() {
        let mut ink = Ink::default();
        assert!(ink.add(0, line(0.1, 0.1, 0.9, 0.1)));
        assert!(!ink.add(0, Stroke { color: "red".into(), ..line(0.0, 0.0, 1.0, 1.0) }));
        assert!(!ink.add(0, Stroke { width: 5.0, ..line(0.0, 0.0, 1.0, 1.0) }));
        assert!(!ink.add(0, Stroke { points: vec![[f32::NAN, 0.0]], ..line(0.0, 0.0, 1.0, 1.0) }));
        assert!(!ink.add(0, Stroke { points: vec![], ..line(0.0, 0.0, 1.0, 1.0) }));
        assert_eq!(ink.count(), 1);
        assert_eq!(ink.page(0)[0].points.len(), 2);
        assert!(ink.page(3).is_empty());
    }

    #[test]
    fn erases_only_what_it_touches() {
        let mut ink = Ink::default();
        ink.add(1, line(0.1, 0.2, 0.9, 0.2));
        ink.add(1, line(0.1, 0.6, 0.9, 0.6));
        // On a tall page (aspect 1.4) the y distance counts for more.
        assert_eq!(ink.erase(1, 0.5, 0.25, 0.02, 1.4), 0);
        assert_eq!(ink.erase(1, 0.5, 0.21, 0.02, 1.4), 1);
        assert_eq!(ink.page(1).len(), 1);
        assert_eq!(ink.erase(1, 0.95, 0.6, 0.06, 1.4), 1);
        assert!(ink.pages.is_empty());
    }

    #[test]
    fn undo_clear_and_files() {
        let dir = std::env::temp_dir().join(format!("stave-ink-{}", std::process::id()));
        let path = dir.join("a.json");
        let mut ink = Ink::default();
        ink.add(0, line(0.1, 0.1, 0.2, 0.2));
        ink.add(0, line(0.3, 0.3, 0.4, 0.4));
        ink.add(2, line(0.3, 0.3, 0.4, 0.4));
        assert!(ink.undo(0));
        assert_eq!(ink.page(0).len(), 1);
        ink.save(&path).unwrap();
        assert_eq!(Ink::load(&path), ink);
        assert!(ink.clear(2));
        assert!(ink.undo(0));
        assert!(!ink.undo(0));
        ink.save(&path).unwrap();
        assert!(!path.exists(), "an empty set of annotations leaves no file");
        std::fs::remove_dir_all(dir).ok();
    }
}
