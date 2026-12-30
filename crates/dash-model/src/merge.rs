//! What differs between two states of a dashboard, and how changes from two sides meet.

use std::collections::BTreeSet;

use serde_json::Value;

use crate::{Part, Parts};

/// One step from a state to another.
#[derive(Clone, Debug, PartialEq)]
pub enum Edit {
    /// Gives a field a value, and makes the part when it is not there.
    Set {
        part: String,
        field: String,
        value: Value,
    },
    Unset {
        part: String,
        field: String,
    },
    /// Makes a part with these fields, in the place of one that is there.
    Make {
        part: String,
        fields: Part,
    },
    Remove {
        part: String,
    },
}

impl Edit {
    pub fn part(&self) -> &str {
        match self {
            Self::Set { part, .. }
            | Self::Unset { part, .. }
            | Self::Make { part, .. }
            | Self::Remove { part } => part,
        }
    }
}

pub fn apply(parts: &mut Parts, edits: &[Edit]) {
    for edit in edits.iter().cloned() {
        match edit {
            Edit::Set { part, field, value } => {
                parts.entry(part).or_default().insert(field, value);
            }
            Edit::Unset { part, field } => {
                if let Some(part) = parts.get_mut(&part) {
                    part.remove(&field);
                }
            }
            Edit::Make { part, fields } => {
                parts.insert(part, fields);
            }
            Edit::Remove { part } => {
                parts.remove(&part);
            }
        }
    }
}

/// The steps from `from` to `to`.
pub fn diff(from: &Parts, to: &Parts) -> Vec<Edit> {
    merge(from, to, from).edits
}

#[derive(Debug, Default, PartialEq)]
pub struct Merged {
    /// What to do to the third state.
    pub edits: Vec<Edit>,
    /// What both sides changed, each in its own way: `widgets/revenue place`, or `widgets/revenue` where one
    /// side took the whole part away.
    pub both: Vec<String>,
}

/// Brings what changed from `start` to `new` into `live`, which has changes of its own since `start`. Where
/// both changed one field, `new` wins. A part that one side took away and the other changed stays.
pub fn merge(start: &Parts, new: &Parts, live: &Parts) -> Merged {
    let mut out = Merged::default();
    let names: BTreeSet<&String> = start.keys().chain(new.keys()).collect();
    for name in names {
        let (was, now, here) = (start.get(name), new.get(name), live.get(name));
        if was == now || now == here {
            continue;
        }
        let part = name.clone();
        match (now, here) {
            (None, Some(here)) if was == Some(here) => out.edits.push(Edit::Remove { part }),
            (None, _) => out.both.push(part),
            (Some(now), None) => {
                if was.is_some() {
                    out.both.push(part.clone());
                }
                out.edits.push(Edit::Make { part, fields: now.clone() });
            }
            (Some(now), Some(here)) => {
                let none = Part::new();
                fields(&part, was.unwrap_or(&none), now, here, &mut out);
            }
        }
    }
    out
}

fn fields(part: &str, was: &Part, now: &Part, here: &Part, out: &mut Merged) {
    let keys: BTreeSet<&String> = was.keys().chain(now.keys()).collect();
    for key in keys {
        let (was, now, here) = (was.get(key), now.get(key), here.get(key));
        if was == now || now == here {
            continue;
        }
        if here != was {
            out.both.push(format!("{part} {key}"));
        }
        let (part, field) = (part.to_string(), key.clone());
        out.edits.push(match now {
            Some(value) => Edit::Set { part, field, value: value.clone() },
            None => Edit::Unset { part, field },
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parts(all: Value) -> Parts {
        let part = |v: &Value| v.as_object().unwrap().clone().into_iter().collect();
        all.as_object().unwrap().iter().map(|(name, v)| (name.clone(), part(v))).collect()
    }

    #[test]
    fn the_steps_between_two_states_lead_from_one_to_the_other() {
        let from = parts(json!({ "a": { "x": 1, "y": 2 }, "b": { "x": 1 }, "same": {} }));
        let to = parts(json!({ "a": { "x": 3, "z": null }, "c": {}, "same": {} }));
        let mut state = from.clone();
        let steps = diff(&from, &to);
        assert!(steps.iter().all(|step| step.part() != "same"));
        apply(&mut state, &steps);
        assert_eq!(state, to);
    }

    #[test]
    fn changes_of_two_sides_meet_field_by_field() {
        let start =
            parts(json!({ "a": { "x": 1, "y": 1, "z": 1 }, "b": { "x": 1 }, "c": { "x": 1 },
            "d": { "x": 1 } }));
        let new =
            parts(json!({ "a": { "x": 2, "y": 2, "z": 1 }, "c": { "x": 2 }, "e": { "x": 1 } }));
        let mut live =
            parts(json!({ "a": { "x": 1, "y": 3, "z": 3 }, "b": { "x": 1 }, "d": { "x": 9 },
            "e": { "y": 1 } }));
        let merged = merge(&start, &new, &live);
        apply(&mut live, &merged.edits);
        let expected = parts(json!({ "a": { "x": 2, "y": 2, "z": 3 }, "c": { "x": 2 },
            "d": { "x": 9 }, "e": { "x": 1, "y": 1 } }));
        assert_eq!(live, expected);
        assert_eq!(merged.both, ["a y", "c", "d"]);
    }
}
