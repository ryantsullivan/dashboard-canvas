//! The parts of a dashboard and their fields.

use std::collections::BTreeMap;

use serde_json::{Map, Value};

use crate::MAIN;

/// A JSON object, as a file has it.
pub type Fields = Map<String, Value>;
/// One file's fields by their keys in the live document, such as `place` and `marks.best`.
pub type Part = BTreeMap<String, Value>;
/// Every part by its name: `dashboard`, `pages/<id>`, `widgets/<id>` and so on. The file is the name with
/// `.json` behind it.
pub type Parts = BTreeMap<String, Part>;

/// The kinds of parts with an id. Each has a folder and a root map of this name.
pub const KINDS: [&str; 4] = ["pages", "widgets", "comments", "suggestions"];

/// The kind of a part and its id, which is empty for the dashboard itself.
pub fn split(name: &str) -> (&str, &str) {
    name.split_once('/').unwrap_or((name, ""))
}

/// How deep the entries of a field are fields of their own: `look.kit` is one deep, `chart.axis.max` two.
fn depth(kind: &str, field: &str) -> usize {
    match (kind, field) {
        (MAIN, "look") | ("comments", "comments") => 1,
        ("widgets", "chart") => 2,
        _ => 0,
    }
}

/// Whether `id` can name a file on every system.
pub fn is_id(id: &str) -> bool {
    let word = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    let numbered =
        |of: &str| id.strip_prefix(of).is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9']));
    (1..=64).contains(&id.len())
        && id.bytes().all(|b| word(b) || b == b'-')
        && id.bytes().next().is_some_and(word)
        && !["con", "prn", "aux", "nul"].contains(&id)
        && !numbered("com")
        && !numbered("lpt")
}

/// A value with its whole numbers written as such. A page has only one kind of number.
pub fn plain(value: Value) -> Value {
    match value {
        Value::Number(n) if n.is_f64() => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 => (f as i64).into(),
            _ => Value::Number(n),
        },
        Value::Array(items) => items.into_iter().map(plain).collect(),
        Value::Object(fields) => fields.into_iter().map(|(key, v)| (key, plain(v))).collect(),
        other => other,
    }
}

/// The fields of a file as the live document has them.
pub fn flatten(kind: &str, file: &Fields) -> Part {
    let mut part = Part::new();
    for (key, value) in file {
        let depth = depth(kind, key);
        match value {
            Value::Array(items) if depth > 0 && items.iter().all(|item| item["id"].is_string()) => {
                for item in items {
                    let mut item = item.clone();
                    let id = item.as_object_mut().and_then(|item| item.shift_remove("id"));
                    let id = id.as_ref().and_then(Value::as_str).unwrap_or_default();
                    part.insert(format!("{key}.{id}"), plain(item));
                }
            }
            value => entries(key.clone(), value, depth, &mut part),
        }
    }
    part
}

fn entries(key: String, value: &Value, depth: usize, part: &mut Part) {
    match value {
        // A name with a dot could not be told from an entry of an entry, so what it is in stays whole.
        Value::Object(fields)
            if depth > 0
                && !fields.is_empty()
                && fields.keys().all(|name| !name.is_empty() && !name.contains('.')) =>
        {
            for (name, value) in fields {
                entries(format!("{key}.{name}"), value, depth - 1, part);
            }
        }
        value => {
            part.insert(key, plain(value.clone()));
        }
    }
}

/// The file of a part. The order of its fields is [`file_text`](crate::file_text)'s work.
pub fn unflatten(kind: &str, part: &Part) -> Fields {
    let mut file = Fields::new();
    // An entry comes after the whole that it is in, so it wins.
    for (key, value) in part {
        let depth = depth(kind, key.split('.').next().unwrap_or_default());
        let mut names: Vec<&str> = key.splitn(depth + 1, '.').collect();
        if kind == "comments" && names.len() == 2 {
            let list = file.entry(names[0].to_string()).or_insert_with(|| Value::Array(Vec::new()));
            let item = match value {
                Value::Object(fields) => {
                    let id = Fields::from_iter([("id".to_string(), names[1].into())]);
                    let rest = fields.clone().into_iter().filter(|(key, _)| key != "id");
                    Value::Object(id.into_iter().chain(rest).collect())
                }
                // No comment, and whoever reads the thread says so.
                odd => odd.clone(),
            };
            if let Value::Array(items) = list {
                items.push(item);
            }
            continue;
        }
        let last = names.pop().unwrap_or_default();
        let mut into = &mut file;
        for name in names {
            let inner = into.entry(name.to_string()).or_insert(Value::Null);
            if !inner.is_object() {
                *inner = Value::Object(Fields::new());
            }
            into = inner.as_object_mut().expect("it was just made one");
        }
        into.insert(last.to_string(), value.clone());
    }
    file
}

/// The part with every entry as a field of its own, also where somebody set several as one value.
pub fn spread(kind: &str, part: &Part) -> Part {
    flatten(kind, &unflatten(kind, part))
}

/// What the dashboard shows: what a version, a draft and a copy are made of. How Claude's changes arrive,
/// whether somebody approved it, and what people say about it are not in it.
pub fn content(parts: &Parts) -> Parts {
    let shown =
        parts.iter().filter(|(name, _)| matches!(split(name).0, MAIN | "pages" | "widgets"));
    let mut out: Parts = shown.map(|(name, part)| (name.clone(), part.clone())).collect();
    if let Some(main) = out.get_mut(MAIN) {
        main.retain(|key, _| !["format", "mode", "state"].contains(&key.as_str()));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn both_ways(kind: &str, file: Value) -> Part {
        let part = flatten(kind, file.as_object().unwrap());
        assert_eq!(Value::Object(unflatten(kind, &part)), file, "{kind}");
        part
    }

    #[test]
    fn a_file_comes_back_from_its_fields() {
        let widget = both_ways(
            "widgets",
            json!({ "page": "a", "later": { "chart": { "deep": 1.5 } },
                "chart": { "sort": [1, null], "axis": { "max": 4, "at": { "x": 1 } }, "odd": { "a.b": 1 },
                    "none": {} } }),
        );
        let keys: Vec<_> = widget.keys().map(String::as_str).collect();
        let entries = ["chart.axis.at", "chart.axis.max", "chart.none", "chart.odd", "chart.sort"];
        assert_eq!(keys, [&entries[..], &["later", "page"]].concat());
        both_ways("widgets", json!({ "chart": "odd" }));
        both_ways("widgets", json!({ "chart": {} }));
        both_ways("dashboard", json!({ "look": { "kit": "neutral" }, "chart": { "x": 1 } }));
        let thread = both_ways(
            "comments",
            json!({ "comments": [{ "id": "c-1", "body": "a" }, { "id": "c-2" }] }),
        );
        assert_eq!(thread["comments.c-1"], json!({ "body": "a" }));
    }

    #[test]
    fn entries_that_were_set_as_one_value_become_fields_and_a_field_of_its_own_wins() {
        let part = Part::from([
            ("chart".into(), json!({ "sort": "up", "axis": { "min": 0, "max": 4 } })),
            ("chart.axis.max".into(), json!(9)),
        ]);
        let expected = [
            ("chart.axis.max", 9.into()),
            ("chart.axis.min", 0.into()),
            ("chart.sort", "up".into()),
        ];
        assert_eq!(spread("widgets", &part), expected.map(|(k, v)| (k.to_string(), v)).into());
    }

    #[test]
    fn a_whole_number_is_the_same_however_it_came() {
        let part =
            flatten("widgets", json!({ "place": { "x": 4.0, "y": 4.25 } }).as_object().unwrap());
        assert_eq!(part["place"], json!({ "x": 4, "y": 4.25 }));
    }

    #[test]
    fn an_id_is_a_name_on_every_system() {
        for id in ["a", "7", "revenue-by-month", "com10", "console"] {
            assert!(is_id(id), "{id}");
        }
        let long = "a".repeat(65);
        for id in ["", "-a", "A", "a.b", "a/b", "..", "con", "lpt1", "a b", "ä", &long] {
            assert!(!is_id(id), "{id}");
        }
    }
}
