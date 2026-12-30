//! The text of a file, laid out for people and for Git.

use serde_json::Value;

use crate::Fields;

/// The order of the fields that this version knows, wherever they are. Others follow by their names.
const ORDER: &[&str] = &[
    "format",
    "version",
    "anchor",
    "id",
    "kind",
    "name",
    "page",
    "place",
    "x",
    "y",
    "w",
    "h",
    "free",
    "layer",
    "type",
    "title",
    "aiTitle",
    "about",
    "sentence",
    "words",
    "ignores",
    "chart",
    "group",
    "locked",
    "order",
    "model",
    "look",
    "mode",
    "state",
    "widget",
    "point",
    "status",
    "author",
    "body",
    "createdAt",
    "editedAt",
    "toClaude",
    "via",
    "batch",
    "reason",
    "changes",
    "comments",
    "part",
    "field",
    "before",
    "after",
    "parts",
];

/// The objects whose entries have a line each, and how deep.
const LINES: [(&str, usize); 3] = [("chart", 2), ("look", 1), ("parts", 1)];

/// The text of a file. Fields stay in the order that `previous`, the file as it is now, has them, and so do its line
/// ends.
pub fn file_text(file: &Fields, previous: Option<&str>) -> String {
    let had: Option<Value> = previous.and_then(|text| serde_json::from_str(text).ok());
    let mut out = String::new();
    let had = had.unwrap_or_default();
    open(&arranged(&Value::Object(file.clone()), &had), 0, 0, &mut out);
    out.push('\n');
    if previous.is_some_and(|text| text.contains("\r\n")) {
        out = out.replace('\n', "\r\n");
    }
    out
}

/// The value with the fields of its objects in order.
fn arranged(value: &Value, had: &Value) -> Value {
    match value {
        Value::Object(fields) => {
            let place = |key: &String| {
                let before = had.as_object().and_then(|had| had.keys().position(|k| k == key));
                let known = ORDER.iter().position(|k| k == key).unwrap_or(ORDER.len());
                (before.unwrap_or(usize::MAX), known, key.clone())
            };
            let mut keys: Vec<&String> = fields.keys().collect();
            keys.sort_by_cached_key(|key| place(key));
            let in_order = keys.into_iter().map(|key| {
                (key.clone(), arranged(&fields[key], had.get(key).unwrap_or(&Value::Null)))
            });
            Value::Object(in_order.collect())
        }
        Value::Array(items) => {
            let at = |i: usize| had.get(i).unwrap_or(&Value::Null);
            items.iter().enumerate().map(|(i, item)| arranged(item, at(i))).collect()
        }
        other => other.clone(),
    }
}

/// An object with a line for each field, and `deep` times more for the objects in it.
fn open(value: &Value, depth: usize, deep: usize, out: &mut String) {
    let Some(fields) = value.as_object().filter(|fields| !fields.is_empty()) else {
        return line(value, out);
    };
    let indent = "  ".repeat(depth + 1);
    out.push('{');
    for (i, (key, value)) in fields.iter().enumerate() {
        out.push_str(if i == 0 { "\n" } else { ",\n" });
        out.push_str(&indent);
        out.push_str(&Value::from(key.as_str()).to_string());
        out.push_str(": ");
        match value {
            Value::Object(_) if deep > 0 => open(value, depth + 1, deep - 1, out),
            Value::Object(_) if depth == 0 && LINES.iter().any(|(of, _)| of == key) => {
                let deep = LINES.iter().find(|(of, _)| of == key).map_or(0, |(_, deep)| deep - 1);
                open(value, 1, deep, out);
            }
            Value::Array(items) if depth == 0 && items.iter().any(Value::is_object) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    out.push_str(if i == 0 { "\n    " } else { ",\n    " });
                    open(item, depth + 2, 0, out);
                }
                out.push_str("\n  ]");
            }
            value => line(value, out),
        }
    }
    out.push('\n');
    out.push_str(&"  ".repeat(depth));
    out.push('}');
}

/// A value on one line.
fn line(value: &Value, out: &mut String) {
    match value {
        Value::Object(fields) if !fields.is_empty() => {
            for (i, (key, value)) in fields.iter().enumerate() {
                out.push_str(if i == 0 { "{ " } else { ", " });
                out.push_str(&Value::from(key.as_str()).to_string());
                out.push_str(": ");
                line(value, out);
            }
            out.push_str(" }");
        }
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                line(item, out);
            }
            out.push(']');
        }
        plain => out.push_str(&plain.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{flatten, split, unflatten};
    use serde_json::json;
    use std::path::Path;

    #[test]
    fn the_example_is_written_as_it_is() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/harbour-shops.dash");
        let mut seen = 0;
        for name in ["dashboard", "pages", "widgets", "comments", "suggestions"] {
            let files: Vec<_> = match std::fs::read_dir(root.join(name)) {
                Ok(files) => files.map(|file| file.unwrap().path()).collect(),
                Err(_) => vec![root.join(format!("{name}.json"))],
            };
            for file in files {
                let text = std::fs::read_to_string(&file).unwrap().replace("\r\n", "\n");
                let fields: Fields = serde_json::from_str(&text).unwrap();
                let again = unflatten(split(name).0, &flatten(split(name).0, &fields));
                assert_eq!(file_text(&again, None), text, "{}", file.display());
                seen += 1;
            }
        }
        assert_eq!(seen, 12);
    }

    #[test]
    fn fields_stay_where_somebody_put_them() {
        let before = "{\r\n  \"zeal\": 1,\r\n  \"place\": { \"h\": 4, \"w\": 4 },\r\n  \"page\": \"a\"\r\n}\r\n";
        let file =
            json!({ "page": "b", "type": "data", "zeal": 1, "place": { "w": 5, "h": 4, "x": 0 } });
        assert_eq!(
            file_text(file.as_object().unwrap(), Some(before)),
            "{\r\n  \"zeal\": 1,\r\n  \"place\": { \"h\": 4, \"w\": 5, \"x\": 0 },\r\n  \"page\": \"b\",\r\n  \"type\": \"data\"\r\n}\r\n"
        );
    }
}
