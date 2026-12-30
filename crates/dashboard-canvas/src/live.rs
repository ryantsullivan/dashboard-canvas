//! A dashboard in its live document. `docs/FORMAT.md` says how it lies there: a root map for the dashboard's own
//! fields and one for each kind of part, with a map of fields for each id.

use std::sync::Arc;

use canvas_engine::yrs::types::ToJson;
use canvas_engine::yrs::{
    Any, Doc, Map, MapPrelim, MapRef, Number, Origin, Out, ReadTxn, Transact, TransactionMut,
};
use dash_model::{Edit, KINDS, MAIN, Part, Parts, flatten, is_id, plain, split, spread};
use serde_json::Value;

/// The origin of what the engine changes because a person asked for it in the page.
pub const ORIGIN_PERSON: &str = "person";

fn to_json(any: &Any) -> Value {
    match any {
        Any::Null | Any::Undefined => Value::Null,
        Any::Bool(b) => (*b).into(),
        Any::Number(Number::Int(n)) => (*n).into(),
        Any::Number(Number::Float(n)) => plain((*n).into()),
        Any::String(text) => text.as_ref().into(),
        Any::Buffer(bytes) => bytes.iter().copied().collect(),
        Any::Array(items) => items.iter().map(to_json).collect(),
        Any::Map(fields) => {
            Value::Object(fields.iter().map(|(k, v)| (k.clone(), to_json(v))).collect())
        }
    }
}

fn to_any(value: &Value) -> Any {
    match value {
        Value::Null => Any::Null,
        Value::Bool(b) => Any::Bool(*b),
        Value::Number(n) => Any::Number(match n.as_i64() {
            Some(n) => Number::Int(n),
            None => Number::Float(n.as_f64().unwrap_or(f64::NAN)),
        }),
        Value::String(text) => Any::String(text.as_str().into()),
        Value::Array(items) => Any::Array(items.iter().map(to_any).collect::<Vec<_>>().into()),
        Value::Object(fields) => {
            Any::Map(Arc::new(fields.iter().map(|(k, v)| (k.clone(), to_any(v))).collect()))
        }
    }
}

/// The root maps, the dashboard's own first. They cannot be asked for within a transaction.
fn maps(doc: &Doc) -> Vec<(&'static str, MapRef)> {
    [MAIN].into_iter().chain(KINDS).map(|kind| (kind, doc.get_or_insert_map(kind))).collect()
}

fn fields(map: &MapRef, txn: &impl ReadTxn) -> Part {
    let values = map.iter(txn).map(|(key, out)| (key.to_string(), out.to_json(txn)));
    values
        .filter(|(_, any)| *any != Any::Undefined)
        .map(|(key, any)| (key, to_json(&any)))
        .collect()
}

/// What the document holds, and the entries in it that no file can hold, by their names.
pub fn read(doc: &Doc) -> (Parts, Vec<String>) {
    let maps = maps(doc);
    let txn = doc.transact();
    let (mut parts, mut odd) = (Parts::new(), Vec::new());
    for (kind, map) in maps {
        if kind == MAIN {
            parts.insert(MAIN.into(), spread(kind, &fields(&map, &txn)));
            continue;
        }
        for (id, out) in map.iter(&txn) {
            let part = match out {
                Out::YMap(map) => Some(spread(kind, &fields(&map, &txn))),
                // Somebody set the whole of it as one value.
                Out::Any(any) => to_json(&any).as_object().map(|file| flatten(kind, file)),
                _ => None,
            };
            let name = format!("{kind}/{id}");
            match part.filter(|_| is_id(id)) {
                Some(part) => {
                    parts.insert(name, part);
                }
                None => odd.push(name),
            }
        }
    }
    odd.sort();
    (parts, odd)
}

/// Writes the edits as one step.
pub fn write(doc: &Doc, origin: impl Into<Origin>, edits: &[Edit]) {
    if edits.is_empty() {
        return;
    }
    let maps = maps(doc);
    let mut txn = doc.transact_mut_with(origin);
    for edit in edits {
        let (kind, id) = split(edit.part());
        let Some((_, root)) = maps.iter().find(|(of, _)| *of == kind) else { continue };
        if let (false, Edit::Remove { .. }) = (id.is_empty(), edit) {
            root.remove(&mut txn, id);
            continue;
        }
        let map = match (id, root.get(&txn, id)) {
            ("", _) => root.clone(),
            (_, Some(Out::YMap(map))) => map,
            (_, there) => {
                let there = match there {
                    Some(Out::Any(any)) => to_json(&any).as_object().map(|f| flatten(kind, f)),
                    _ => None,
                };
                let map = root.insert(&mut txn, id, MapPrelim::default());
                for (key, value) in there.unwrap_or_default() {
                    map.insert(&mut txn, key, to_any(&value));
                }
                map
            }
        };
        one(&mut txn, kind, &map, edit);
    }
}

fn one(txn: &mut TransactionMut, kind: &str, map: &MapRef, edit: &Edit) {
    // Entries that somebody set as one value become fields first, or an entry could not be taken away.
    let was = fields(map, txn);
    let as_fields = spread(kind, &was);
    let to = match edit {
        Edit::Make { fields, .. } => fields.clone(),
        Edit::Set { field, value, .. } => {
            let mut to = as_fields;
            to.insert(field.clone(), value.clone());
            to
        }
        Edit::Unset { field, .. } => {
            let mut to = as_fields;
            to.remove(field);
            to
        }
        Edit::Remove { .. } => Part::new(),
    };
    for key in was.keys().filter(|key| !to.contains_key(*key)) {
        map.remove(txn, key);
    }
    for (key, value) in to.iter().filter(|(key, value)| was.get(*key) != Some(value)) {
        map.insert(txn, key.as_str(), to_any(value));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_a_page_wrote_in_its_own_way_is_read_and_changed_field_by_field() {
        let doc = Doc::new();
        let widgets = doc.get_or_insert_map("widgets");
        let whole = json!({ "page": "a", "place": { "x": 4.0 }, "chart": { "marks": { "a": "1", "b": "2" } } });
        {
            let mut txn = doc.transact_mut();
            widgets.insert(&mut txn, "whole", to_any(&whole));
            let map = widgets.insert(&mut txn, "fields", MapPrelim::default());
            map.insert(&mut txn, "chart.marks", to_any(&whole["chart"]["marks"]));
            map.insert(&mut txn, "gone", Any::Undefined);
            widgets.insert(&mut txn, "../up", MapPrelim::default());
            widgets.insert(&mut txn, "text", "text");
        }
        let (parts, odd) = read(&doc);
        assert_eq!(odd, ["widgets/../up", "widgets/text"]);
        assert_eq!(parts["widgets/whole"]["place"], json!({ "x": 4 }));
        assert_eq!(parts["widgets/fields"].len(), 2);
        let unset = |part: &str| Edit::Unset { part: part.into(), field: "chart.marks.a".into() };
        write(&doc, "test", &[unset("widgets/whole"), unset("widgets/fields")]);
        let (parts, _) = read(&doc);
        for name in ["widgets/whole", "widgets/fields"] {
            let marks: Vec<_> =
                parts[name].iter().filter(|(key, _)| key.starts_with("chart.")).collect();
            assert_eq!(marks, [(&"chart.marks.b".to_string(), &json!("2"))], "{name}");
        }
        assert_eq!(parts["widgets/whole"]["page"], "a");
    }

    #[test]
    fn a_change_of_one_field_leaves_the_others_to_whoever_changes_them() {
        use canvas_engine::yrs::updates::decoder::Decode;
        use canvas_engine::yrs::{StateVector, Update};
        let (one, two) = (Doc::new(), Doc::new());
        let part = "widgets/w".to_string();
        let fields = Part::from([("page".into(), json!("a")), ("title".into(), json!("Old"))]);
        write(&one, "test", &[Edit::Make { part: part.clone(), fields }]);
        let send = |from: &Doc, to: &Doc| {
            let update = from.transact().encode_state_as_update_v1(&StateVector::default());
            to.transact_mut().apply_update(Update::decode_v1(&update).unwrap()).unwrap();
        };
        send(&one, &two);
        let set = |field: &str, value: Value| {
            [Edit::Set { part: part.clone(), field: field.into(), value }]
        };
        write(&one, "test", &set("place", json!({ "x": 1 })));
        write(&two, "test", &set("title", json!("New")));
        write(&two, "test", &set("chart.marks.m", json!("line")));
        write(&one, "test", &set("chart.marks.n", json!("band")));
        send(&one, &two);
        send(&two, &one);
        assert_eq!(read(&one), read(&two));
        assert_eq!(read(&one).0[&part].len(), 5);
    }
}
