//! Suggestions: whether each change still fits, and what accepting or rejecting it does.

use std::collections::BTreeSet;

use serde_json::Value;

use crate::{Edit, MAIN, Part, Parts, apply, flatten, is_id, split, spread};

/// How a change stands against the dashboard as it is now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Standing {
    /// It can be accepted.
    Open,
    /// The dashboard has it already.
    Done,
    /// Somebody changed that place since.
    Stale,
    /// It is not a change that this version can read.
    Unknown,
}

impl Standing {
    pub fn name(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Done => "done",
            Self::Stale | Self::Unknown => "stale",
        }
    }
}

/// A change that stays, and why, as a sentence for the person.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refused {
    pub change: usize,
    pub why: String,
}

#[derive(Debug, Default, PartialEq)]
pub struct Settled {
    /// What to do to the dashboard, the suggestion itself included.
    pub edits: Vec<Edit>,
    /// The changes that are settled now, by their numbers.
    pub settled: Vec<usize>,
    pub refused: Vec<Refused>,
}

/// The changes of a suggestion.
pub fn changes(suggestion: &Part) -> &[Value] {
    suggestion.get("changes").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default()
}

/// What a change says a place had, or will have: a value, or the fields of a whole part.
fn side(change: &Value, key: &str) -> Option<Part> {
    let value = change.get(key)?;
    if let Some(field) = change["field"].as_str() {
        return Some(Part::from([(field.to_string(), crate::plain(value.clone()))]));
    }
    Some(flatten(split(change["part"].as_str()?).0, value.as_object()?))
}

/// What that place has now.
fn now(parts: &Parts, change: &Value) -> Option<Part> {
    let part = parts.get(change["part"].as_str()?)?;
    match change["field"].as_str() {
        Some(field) => Some(Part::from([(field.to_string(), part.get(field)?.clone())])),
        None => Some(part.clone()),
    }
}

fn can_be_read(change: &Value) -> bool {
    let Some(name) = change["part"].as_str() else { return false };
    let (kind, id) = split(name);
    let whole = change.get("field").is_none();
    let known = match kind {
        MAIN => !whole && name == MAIN && change["field"] != "format",
        "pages" | "widgets" => is_id(id),
        _ => false,
    };
    let sides: Vec<&Value> = ["before", "after"].iter().filter_map(|key| change.get(key)).collect();
    known
        && !sides.is_empty()
        && match change["field"].as_str() {
            None => whole && sides.iter().all(|side| side.is_object()),
            // Each entry of a chart is a field of its own, so a change names one.
            Some(field) => sides.iter().all(|side| {
                let one = Part::from([(field.to_string(), crate::plain((*side).clone()))]);
                spread(kind, &one) == one
            }),
        }
}

pub fn standing(parts: &Parts, change: &Value) -> Standing {
    if !can_be_read(change) {
        return Standing::Unknown;
    }
    let part = change["part"].as_str().unwrap_or_default();
    // A field of something that is gone has no place any more.
    if change["field"].is_string() && !parts.contains_key(part) {
        return Standing::Stale;
    }
    let now = now(parts, change);
    if now == side(change, "after") {
        Standing::Done
    } else if now == side(change, "before") {
        Standing::Open
    } else {
        Standing::Stale
    }
}

/// What accepting a change does.
fn edit(change: &Value) -> Edit {
    let part = change["part"].as_str().unwrap_or_default().to_string();
    match (change["field"].as_str(), side(change, "after")) {
        (Some(field), Some(mut after)) => {
            let value = after.remove(field).unwrap_or_default();
            Edit::Set { part, field: field.into(), value }
        }
        (Some(field), None) => Edit::Unset { part, field: field.into() },
        (None, Some(fields)) => Edit::Make { part, fields },
        (None, None) => Edit::Remove { part },
    }
}

/// The page that a change puts a widget on.
fn page_of(change: &Value) -> Option<&str> {
    match change["field"].as_str() {
        Some("page") => change["after"].as_str(),
        Some(_) => None,
        None => change["after"]["page"].as_str(),
    }
    .filter(|_| change["part"].as_str().is_some_and(|part| part.starts_with("widgets/")))
}

/// Accepts or rejects changes of the suggestion `id`, all of them without `picked`. `None` when it is not there.
pub fn settle(parts: &Parts, id: &str, accept: bool, picked: Option<&[usize]>) -> Option<Settled> {
    let name = format!("suggestions/{id}");
    let suggestion = parts.get(&name)?;
    let all = changes(suggestion);
    let mut picked: BTreeSet<usize> = match picked {
        Some(picked) => picked.iter().copied().filter(|at| *at < all.len()).collect(),
        None => (0..all.len()).collect(),
    };
    let mut out = Settled::default();
    if accept {
        let makes = |page: &str| {
            let page = format!("pages/{page}");
            all.iter().position(|c| {
                c["part"] == page.as_str() && c.get("field").is_none() && c["after"].is_object()
            })
        };
        let pages: Vec<usize> =
            picked.iter().filter_map(|at| page_of(&all[*at])).filter_map(makes).collect();
        picked.extend(pages);
        // New pages come before what is on them, and pages go after it.
        let mut in_turn: Vec<usize> = picked.iter().copied().collect();
        in_turn.sort_by_key(|at| {
            let change = &all[*at];
            let page = change["part"].as_str().is_some_and(|part| part.starts_with("pages/"));
            match (page, change.get("after")) {
                (true, Some(_)) => 0,
                (true, None) if change.get("field").is_none() => 2,
                _ => 1,
            }
        });
        let mut then = parts.clone();
        for at in in_turn {
            match accepted(&then, &all[at]) {
                Ok(edits) => {
                    apply(&mut then, &edits);
                    out.edits.extend(edits);
                    out.settled.push(at);
                }
                Err(why) => out.refused.push(Refused { change: at, why: why.into() }),
            }
        }
        out.settled.sort_unstable();
        out.refused.sort_by_key(|refused| refused.change);
    } else {
        out.settled = picked.into_iter().collect();
    }
    if out.settled.is_empty() && !all.is_empty() {
        return Some(out);
    }
    let left = all.iter().enumerate().filter(|(at, _)| !out.settled.contains(at));
    let left: Vec<Value> = left.map(|(_, change)| change.clone()).collect();
    out.edits.push(match left.is_empty() {
        true => Edit::Remove { part: name },
        false => Edit::Set { part: name, field: "changes".into(), value: left.into() },
    });
    Some(out)
}

fn accepted(parts: &Parts, change: &Value) -> Result<Vec<Edit>, &'static str> {
    match standing(parts, change) {
        Standing::Done => return Ok(Vec::new()),
        Standing::Stale => return Err("This was changed since the suggestion was made."),
        Standing::Unknown => return Err("This version cannot read the change."),
        Standing::Open => {}
    }
    if page_of(change).is_some_and(|page| !parts.contains_key(&format!("pages/{page}"))) {
        return Err("Its page is not there.");
    }
    let edit = edit(change);
    if let Edit::Remove { part } = &edit
        && let Some(page) = part.strip_prefix("pages/")
        && parts.iter().any(|(name, part)| {
            name.starts_with("widgets/") && part.get("page").and_then(Value::as_str) == Some(page)
        })
    {
        return Err("The page still has widgets.");
    }
    Ok(vec![edit])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dashboard(changes: Value) -> Parts {
        let widget =
            json!({ "page": "a", "title": "Old", "chart": { "marks": { "m": "line 4" } } });
        Parts::from([
            ("dashboard".into(), Part::from([("title".into(), json!("Shops"))])),
            ("pages/a".into(), Part::new()),
            ("widgets/w".into(), flatten("widgets", widget.as_object().unwrap())),
            ("suggestions/s".into(), Part::from([("changes".into(), changes)])),
        ])
    }

    fn after(parts: &Parts, settled: &Settled) -> Parts {
        let mut parts = parts.clone();
        apply(&mut parts, &settled.edits);
        parts
    }

    #[test]
    fn changes_are_settled_one_by_one_and_the_file_goes_with_the_last() {
        let parts = dashboard(json!([
            { "part": "widgets/w", "field": "title", "before": "Old", "after": "New" },
            { "part": "widgets/w", "field": "chart.marks.m", "before": "line 4" },
            { "part": "dashboard", "field": "title", "before": "Shops", "after": "All shops" },
        ]));
        let one = settle(&parts, "s", true, Some(&[1, 9])).unwrap();
        assert_eq!((one.settled.as_slice(), one.refused.len()), (&[1][..], 0));
        let parts = after(&parts, &one);
        assert!(!parts["widgets/w"].contains_key("chart.marks.m"));
        assert_eq!(changes(&parts["suggestions/s"]).len(), 2);
        let parts = after(&parts, &settle(&parts, "s", false, Some(&[1])).unwrap());
        assert_eq!(parts["dashboard"]["title"], "Shops");
        let parts = after(&parts, &settle(&parts, "s", true, None).unwrap());
        assert_eq!(parts["widgets/w"]["title"], "New");
        assert!(settle(&parts, "s", true, None).is_none());
    }

    #[test]
    fn a_change_whose_place_was_changed_since_is_refused_and_stays() {
        let mut parts = dashboard(json!([
            { "part": "widgets/w", "field": "title", "before": "Old", "after": "New" },
        ]));
        parts.get_mut("widgets/w").unwrap().insert("title".into(), json!("Mine"));
        let tried = settle(&parts, "s", true, None).unwrap();
        assert!(tried.edits.is_empty() && tried.refused.len() == 1);
        assert_eq!(standing(&parts, &changes(&parts["suggestions/s"])[0]), Standing::Stale);
        // A save that stopped after the change and before the suggestion went leaves this.
        parts.get_mut("widgets/w").unwrap().insert("title".into(), json!("New"));
        assert_eq!(standing(&parts, &changes(&parts["suggestions/s"])[0]), Standing::Done);
        let again = settle(&parts, "s", true, None).unwrap();
        assert_eq!(again.edits, [Edit::Remove { part: "suggestions/s".into() }]);
        parts.remove("widgets/w");
        assert_eq!(standing(&parts, &changes(&parts["suggestions/s"])[0]), Standing::Stale);
    }

    #[test]
    fn a_widget_brings_its_new_page_and_a_page_with_widgets_stays() {
        let parts = dashboard(json!([
            { "part": "widgets/n", "after": { "page": "b", "chart": { "o": 1.0 } } },
            { "part": "pages/b", "after": { "title": "B" } },
            { "part": "widgets/x", "after": { "page": "nowhere" } },
            { "part": "pages/a", "before": {} },
        ]));
        let one = settle(&parts, "s", true, Some(&[0])).unwrap();
        assert_eq!(one.settled, [0, 1]);
        let then = after(&parts, &one);
        assert_eq!(then["widgets/n"]["chart.o"], 1);
        assert!(then.contains_key("pages/b"));
        let rest = settle(&then, "s", true, None).unwrap();
        assert_eq!(rest.refused.len(), 2, "{rest:?}");
    }

    #[test]
    fn a_suggestion_reaches_only_what_the_dashboard_shows() {
        for change in [
            json!({ "part": "comments/c", "after": {} }),
            json!({ "part": "widgets/../../x", "after": {} }),
            json!({ "part": "dashboard", "field": "format", "after": "x" }),
            json!({ "part": "dashboard", "after": {} }),
            json!({ "part": "widgets/w", "field": "chart", "after": { "a": 1 } }),
            json!({ "part": "widgets/w" }),
            json!("odd"),
        ] {
            let parts = dashboard(json!([change.clone()]));
            assert_eq!(standing(&parts, &change), Standing::Unknown, "{change}");
            assert_eq!(settle(&parts, "s", true, None).unwrap().refused.len(), 1);
        }
    }
}
