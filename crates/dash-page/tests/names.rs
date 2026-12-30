//! The names of a sentence follow the model and the tables of the metrics engine.

use dash_page::Session;
use serde_json::{Value as Json, json};

fn metrics(session: &mut Session, request: Json) -> Json {
    serde_json::from_str(&session.metrics(&request.to_string())).unwrap()
}

fn sentence(session: &mut Session, request: Json) -> Json {
    serde_json::from_str(&session.sentence(&request.to_string())).unwrap()
}

const MODEL: &str = "revenue = SUM(Sales[Revenue]) \"Revenue\" currency";
const SAID: &str = "Show Revenue by Shop as bars";

fn table(column: &str) -> Json {
    json!({ "op": "table", "table": { "name": "Sales", "columns": [
        { "name": column, "kind": "text", "values": ["Harbor", "Old Mill", "Harbor"] },
        { "name": "Revenue", "kind": "decimal", "values": [10.5, 20, 30] },
    ]}})
}

/// The rows that a sentence gives, or what is wrong.
fn rows(session: &mut Session, said: &str) -> Json {
    let drawing = sentence(session, json!({ "op": "draw", "text": said }));
    if let Some(problem) = drawing.get("error") {
        return problem["code"].clone();
    }
    let question = &drawing["ok"]["question"];
    metrics(session, json!({ "op": "ask", "question": question }))["ok"]["rows"].clone()
}

#[test]
fn a_sentence_becomes_numbers() {
    let mut session = Session::default();
    assert!(metrics(&mut session, json!({ "op": "model", "text": MODEL })).get("ok").is_some());
    assert_eq!(rows(&mut session, SAID), "unknown_field");
    metrics(&mut session, table("Shop"));
    assert_eq!(rows(&mut session, SAID), json!([["Harbor", 40.5], ["Old Mill", 20.0]]));
}

#[test]
fn the_names_change_with_the_tables_and_the_model() {
    let mut session = Session::default();
    // The tables can come first.
    metrics(&mut session, table("Shop"));
    assert_eq!(rows(&mut session, SAID), "unknown_metric");
    metrics(&mut session, json!({ "op": "model", "text": MODEL }));
    assert!(rows(&mut session, SAID).is_array());

    metrics(&mut session, table("Store"));
    assert_eq!(rows(&mut session, SAID), "unknown_field");
    assert!(rows(&mut session, "Show Revenue by Store as bars").is_array());

    // Another label: read with the old names, and write with the new ones.
    let read = sentence(&mut session, json!({ "op": "read", "text": "Show Revenue by Store" }));
    let model = MODEL.replace("\"Revenue\"", "\"Sold\"");
    metrics(&mut session, json!({ "op": "model", "text": model }));
    let parts = &read["ok"]["sentence"];
    let written = sentence(&mut session, json!({ "op": "write", "sentence": parts }));
    assert_eq!(written["ok"]["text"], "Show Sold by Store");

    metrics(&mut session, json!({ "op": "drop", "name": "sales" }));
    assert_eq!(rows(&mut session, "Show Sold by Store"), "unknown_field");
}

#[test]
fn what_is_refused_changes_no_names() {
    let mut session = Session::default();
    metrics(&mut session, json!({ "op": "model", "text": MODEL }));
    metrics(&mut session, table("Shop"));
    let refused = metrics(&mut session, json!({ "op": "model", "text": "revenue = SUM(" }));
    assert!(refused.get("error").is_some());
    let mut short = table("Store");
    short["table"]["columns"][0]["values"] = json!(["Harbor"]);
    assert!(metrics(&mut session, short).get("error").is_some());
    assert!(rows(&mut session, SAID).is_array());
}

#[test]
fn a_table_as_bytes_brings_its_names() {
    let mut session = Session::default();
    metrics(&mut session, json!({ "op": "model", "text": MODEL }));
    let head = json!({ "name": "Sales", "rows": 2, "columns": [
        { "name": "Shop", "kind": "text", "values": "text", "words": ["Harbor", "Old Mill"], "blank": false },
        { "name": "Revenue", "kind": "decimal", "places": 2, "values": "i64", "blank": false },
    ]})
    .to_string();
    let mut bytes = (head.len() as u32).to_le_bytes().to_vec();
    bytes.extend(head.as_bytes());
    bytes.extend([1u32, 0].iter().flat_map(|code| code.to_le_bytes()));
    bytes.extend([1050i64, 250].iter().flat_map(|cents| cents.to_le_bytes()));
    assert!(session.load(&bytes[..bytes.len() - 1]).starts_with("{\"error\""));
    assert_eq!(rows(&mut session, SAID), "unknown_field");
    assert!(session.load(&bytes).starts_with("{\"ok\""));
    assert_eq!(rows(&mut session, SAID), json!([["Harbor", 2.5], ["Old Mill", 10.5]]));
}

#[test]
fn a_menu_gets_what_a_sentence_can_speak_of() {
    let mut session = Session::default();
    metrics(&mut session, json!({ "op": "model", "text": MODEL }));
    metrics(&mut session, table("Shop"));
    let listed = sentence(&mut session, json!({ "op": "list" }));
    let fields = listed["ok"]["fields"].as_array().unwrap();
    let shop = json!({ "field": "Sales[Shop]", "label": "Shop", "kind": "text" });
    assert!(fields.contains(&shop), "{listed}");
    assert!(fields.iter().any(|one| one["field"] == "Calendar[Month]"));
    for metric in listed["ok"]["metrics"].as_array().unwrap() {
        let said = format!("Show {}", metric["label"].as_str().unwrap());
        assert!(rows(&mut session, &said).is_array(), "{said}");
    }
}

#[test]
fn fields_that_the_model_works_out_are_names_too() {
    let mut session = Session::default();
    let model = r#"
table Runs from runs.csv
Runs[Hour] = HOUR(Runs[Planned])
Runs[Size] = IF(Runs[Hour] < 9, "Early", "Later")
Runs[Is early] = Runs[Hour] < 9
Runs[Next day] = Runs[Day] + 1
Runs[Again] = Runs[Day]
Runs[Left on] = DAY(Runs[Left at])
Runs[Same time] = Runs[Left at]
Runs[Wrong] = HOUR(Runs[Gone])
runs = COUNT(Runs) "Runs""#;
    metrics(&mut session, json!({ "op": "model", "text": model }));
    metrics(
        &mut session,
        json!({ "op": "table", "table": { "name": "Runs", "columns": [
            { "name": "Planned", "kind": "text", "values": ["07:45", "9:10", "08:00"] },
            { "name": "Day", "kind": "date", "values": ["2026-11-02", "2026-11-02", "2026-11-03"] },
            { "name": "Left at", "kind": "datetime",
              "values": ["2026-11-02T07:46:00", "2026-11-02T09:10:00", "2026-11-03T08:01:00"] },
        ]}}),
    );
    let list = sentence(&mut session, json!({ "op": "list" }));
    let fields = list["ok"]["fields"].as_array().unwrap();
    let kind = |name: &str| {
        let own = fields.iter().find(|one| one["field"] == format!("Runs[{name}]"));
        own.map(|one| one["kind"].as_str().unwrap().to_string())
    };
    for (name, is) in [
        ("Hour", "number"),
        ("Size", "text"),
        ("Is early", "bool"),
        ("Again", "date"),
        ("Left on", "date"),
        ("Same time", "datetime"),
    ] {
        assert_eq!(kind(name).as_deref(), Some(is), "{name}");
    }
    assert_eq!(kind("Wrong"), None);
    assert_eq!(
        rows(&mut session, "Show Runs by Size as bars"),
        json!([["Early", 2], ["Later", 1]])
    );
    let filtered = "Show Runs as a big number for Hour 7";
    assert_eq!(rows(&mut session, filtered), json!([[1]]));
}
