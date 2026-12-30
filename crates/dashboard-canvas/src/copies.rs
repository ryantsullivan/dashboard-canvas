//! A saved file that a reader rearranged, coming back. The page reads the copy (`canvas/file/copies.ts`), and this makes
//! suggestions of what the reader moved, one for each page. The copy was in other hands, so nothing in it is trusted:
//! only places are taken, and what cannot be one is refused.

use std::collections::{BTreeMap, BTreeSet};

use dash_model::{Edit, MAIN, Part, Parts, Place, changes, split};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::asked::{page_title, pages, random};
use crate::text;

/// The most letters of a reader's name and of what they wrote.
const NAME: usize = 80;
const NOTE: usize = 500;
const UNREADABLE: &str = "This copy cannot be read. Ask for it again.";

#[derive(Debug, Deserialize)]
pub struct Copied {
    pub path: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    note: String,
    moves: Vec<Move>,
}

/// A widget that a reader moved: where the file had it first, and where it is in the copy.
#[derive(Debug, Deserialize)]
struct Move {
    widget: String,
    before: Value,
    after: Value,
}

/// What came of a copy, in numbers of widgets.
#[derive(Debug, Default, PartialEq)]
pub struct Taken {
    pub edits: Vec<Edit>,
    pub suggested: usize,
    /// They are there already, or in an open suggestion.
    pub had: usize,
    /// Somebody moved them here since the file was saved.
    pub moved: usize,
    /// They are not in the dashboard any more.
    pub gone: usize,
}

/// On one line, and no longer than it may be.
fn line(text: &str, most: usize) -> String {
    let words: Vec<&str> = text
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|w| !w.is_empty())
        .collect();
    words.join(" ").chars().take(most).collect()
}

/// Only what a place has, in the numbers that a file keeps.
fn plain(place: &Place) -> Value {
    let mut out = json!({ "x": place.x, "y": place.y, "w": place.w, "h": place.h });
    if place.free {
        out["free"] = true.into();
        if place.layer != 0.0 {
            out["layer"] = place.layer.into();
        }
    }
    dash_model::plain(out)
}

pub fn take(parts: &Parts, copied: &Copied, now: &str) -> Result<Taken, String> {
    if parts.get(MAIN).is_some_and(|main| text(main, "state") == "approved") {
        return Err("This dashboard is approved. Reopen it under Review first.".into());
    }
    let mut taken = Taken::default();
    let open: Vec<&Value> = parts
        .iter()
        .filter(|(name, _)| split(name).0 == "suggestions")
        .flat_map(|(_, one)| changes(one))
        .collect();
    let mut seen = BTreeSet::new();
    let mut on: BTreeMap<&str, Vec<Value>> = BTreeMap::new();
    for one in &copied.moves {
        let read = |place| Place::read(Some(place)).map_err(|_| UNREADABLE.to_string());
        let (before, after) = (read(&one.before)?, read(&one.after)?);
        if !seen.insert(&one.widget) {
            return Err(UNREADABLE.into());
        }
        let part = format!("widgets/{}", one.widget);
        let Some(widget) = parts.get(&part) else {
            taken.gone += 1;
            continue;
        };
        let here = widget.get("place");
        let is = Place::read(here).ok();
        let to = plain(&after);
        let suggested = |change: &&Value| {
            change["part"] == part.as_str() && change["field"] == "place" && change["after"] == to
        };
        if is == Some(after) || open.iter().any(suggested) {
            taken.had += 1;
        } else if is != Some(before) {
            taken.moved += 1;
        } else {
            taken.suggested += 1;
            let change = json!({ "part": part, "field": "place", "before": here, "after": to });
            on.entry(text(widget, "page")).or_default().push(change);
        }
    }
    let name = Some(line(&copied.name, NAME)).filter(|name| !name.is_empty());
    let name = name.unwrap_or_else(|| "A reader".into());
    let note = line(&copied.note, NOTE);
    let batch = format!("copy-{}{}", random(), random());
    let known = pages(parts).into_iter().filter_map(|page| Some((page, on.remove(page)?)));
    for (page, all) in known.collect::<Vec<_>>() {
        let reason = match note.is_empty() {
            true => format!("Another arrangement of {}", page_title(parts, page)),
            false => note.clone(),
        };
        let fields = Part::from([
            ("author".into(), json!({ "kind": "person", "name": name })),
            ("createdAt".into(), now.into()),
            ("reason".into(), reason.into()),
            ("changes".into(), all.into()),
            ("batch".into(), batch.clone().into()),
        ]);
        let part = format!("suggestions/s-{}{}", random(), random());
        taken.edits.push(Edit::Make { part, fields });
    }
    Ok(taken)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parts() -> Parts {
        let widget = |page: &str, x: i64| {
            Part::from([
                ("page".into(), page.into()),
                ("place".into(), json!({ "x": x, "y": 0, "w": 12, "h": 6 })),
            ])
        };
        Parts::from([
            (MAIN.into(), Part::new()),
            (
                "pages/b".into(),
                Part::from([("title".into(), "First".into()), ("order".into(), 1.into())]),
            ),
            (
                "pages/a".into(),
                Part::from([("title".into(), "Second".into()), ("order".into(), 2.into())]),
            ),
            ("widgets/one".into(), widget("a", 0)),
            ("widgets/two".into(), widget("a", 12)),
            ("widgets/three".into(), widget("b", 0)),
        ])
    }

    fn at(x: f64) -> Value {
        json!({ "x": x, "y": 0, "w": 12, "h": 6 })
    }

    fn copied(moves: Value) -> Copied {
        let copy = json!({ "path": "", "name": " Ana\n Ruiz ", "moves": moves });
        serde_json::from_value(copy).unwrap()
    }

    #[test]
    fn each_page_gets_one_suggestion_and_a_second_time_none() {
        let mut parts = parts();
        let moves = json!([
            { "widget": "one", "before": at(0.0), "after": at(12.0) },
            { "widget": "two", "before": at(12.0), "after": at(0.0) },
            { "widget": "three", "before": at(0.0), "after": at(30.0) },
        ]);
        let taken = take(&parts, &copied(moves.clone()), "2026-12-30T00:00:00Z").unwrap();
        assert_eq!((taken.suggested, taken.had, taken.moved, taken.gone), (3, 0, 0, 0));
        let made: Vec<&Part> = taken
            .edits
            .iter()
            .map(|edit| match edit {
                Edit::Make { fields, .. } => fields,
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(made[0]["reason"], "Another arrangement of First");
        assert_eq!(made[1]["changes"].as_array().unwrap().len(), 2);
        assert_eq!(made[1]["author"], json!({ "kind": "person", "name": "Ana Ruiz" }));
        dash_model::apply(&mut parts, &taken.edits);
        let again = take(&parts, &copied(moves), "").unwrap();
        assert_eq!((again.suggested, again.had, again.edits.len()), (0, 3, 0));
    }

    #[test]
    fn what_was_moved_here_since_stays_and_what_is_no_place_is_refused() {
        let parts = parts();
        let moves = json!([
            { "widget": "one", "before": at(4.0), "after": at(12.0) },
            { "widget": "two", "before": at(4.0), "after": at(12.0) },
            { "widget": "nine", "before": at(4.0), "after": at(12.0) },
        ]);
        let taken = take(&parts, &copied(moves), "").unwrap();
        assert_eq!((taken.suggested, taken.had, taken.moved, taken.gone), (0, 1, 1, 1));
        for wrong in [at(40.0), at(0.5), json!("left"), json!(null)] {
            let moves = json!([{ "widget": "one", "before": at(0.0), "after": wrong }]);
            assert_eq!(take(&parts, &copied(moves), "").unwrap_err(), UNREADABLE);
        }
        let mut approved = parts.clone();
        approved.insert(MAIN.into(), Part::from([("state".into(), "approved".into())]));
        assert!(take(&approved, &copied(json!([])), "").unwrap_err().contains("approved"));
    }
}
