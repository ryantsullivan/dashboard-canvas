//! Three made-up shops, small enough to add up by hand.
#![allow(dead_code)] // Each test takes what it needs.

use canvas_metrics::{Engine, Kind, Model, TableData};
use dash_sentence::{Change, Names, Sentence, change, read, text};
use serde_json::{Value as Json, json};

pub const MODEL: &str = r#"
table Sales from sales date:Date
link Sales[Shop] -> Shops[Shop]
link Targets[Shop] -> Shops[Shop]
revenue = SUM(Sales[Revenue]) "Revenue" currency good:up
cost = SUM(Sales[Cost]) "Cost" currency good:down
profit = revenue - cost "Profit" currency good:up
target = SUM(Targets[Target]) "Target" currency
gap = revenue - target "Against target" currency good:up
orders = COUNT(Sales) "Orders"
input price_rise = 0 from -0.2 to 0.3 step 0.01 "Price rise" percent
scenario "Bold" price_rise 0.1
planned = revenue * (1 + price_rise) "Planned" currency
"#;

fn tables() -> Vec<Json> {
    vec![
        json!({ "name": "Shops", "columns": [
            { "name": "Shop", "kind": "text", "values": ["Old Mill", "Harbor", "Station"] },
            { "name": "Region", "kind": "text", "values": ["North", "South", "South"] },
            { "name": "Opened", "kind": "date", "values": ["2020-03-01", "2021-06-15", null] },
            { "name": "Open late", "kind": "bool", "values": [true, false, false] },
        ]}),
        json!({ "name": "Sales", "columns": [
            { "name": "Date", "kind": "date", "values":
                ["2025-01-10", "2025-02-05", "2026-01-10", "2026-01-31", "2026-02-05", "2026-04-14"] },
            { "name": "Shop", "kind": "text", "values":
                ["Old Mill", "Harbor", "Old Mill", "Harbor", "Old Mill", "Station"] },
            { "name": "Revenue", "kind": "decimal", "values": [100, 50, 120, 180, 80, 20] },
            { "name": "Cost", "kind": "decimal", "values": [60, 40, 70, 90, 100, 5] },
        ]}),
        json!({ "name": "Targets", "columns": [
            { "name": "Month", "kind": "date", "values": ["2026-01-01", "2026-01-01", "2026-02-01", "2026-04-01"] },
            { "name": "Shop", "kind": "text", "values": ["Old Mill", "Harbor", "Old Mill", "Station"] },
            { "name": "Target", "kind": "decimal", "values": [110, 200, 90, 25] },
        ]}),
    ]
}

/// The names of these tables, with other lines of a model.
pub fn names_of(model: &str) -> Names {
    let mut names = Names::new(&Model::read(model).unwrap());
    for table in tables() {
        let columns = table["columns"].as_array().unwrap();
        let kind = |c: &Json| serde_json::from_value::<Kind>(c["kind"].clone()).unwrap();
        let columns: Vec<_> =
            columns.iter().map(|c| (c["name"].as_str().unwrap(), kind(c))).collect();
        names = names.with(table["name"].as_str().unwrap(), &columns);
    }
    names
}

pub fn names() -> Names {
    names_of(MODEL)
}

pub fn engine() -> Engine {
    let mut engine = Engine::new();
    engine.set_model(Model::read(MODEL).unwrap()).unwrap();
    for table in tables() {
        engine.set_table(serde_json::from_value::<TableData>(table).unwrap()).unwrap();
    }
    engine
}

pub fn reads(sentence: &str) -> Sentence {
    read(sentence, &names()).unwrap_or_else(|p| panic!("{sentence}: {p}"))
}

/// How a sentence is written after it was read.
pub fn again(sentence: &str) -> String {
    text(&reads(sentence), &names()).unwrap()
}

/// The sentence after a change, and what else changed.
pub fn after(sentence: &str, wanted: Json) -> (String, Vec<String>) {
    let wanted: Change = serde_json::from_value(wanted).unwrap();
    let done =
        change(&reads(sentence), &wanted, &names()).unwrap_or_else(|p| panic!("{sentence}: {p}"));
    (text(&done.sentence, &names()).unwrap(), done.also)
}
