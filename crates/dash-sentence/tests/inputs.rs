//! Inputs, which readers move, and scenarios.

mod shops;

use dash_sentence::{Names, change, draw, problems, read, title};
use serde_json::json;
use shops::{after, again, engine, names, names_of, reads};

fn wrong(sentence: &str) -> String {
    problems(&reads(sentence), &names()).remove(0).message
}

#[test]
fn an_input_is_set() {
    assert_eq!(again("set price_rise as slider."), "Set Price rise as a slider");
    assert_eq!(again("Set the Price rise"), "Set Price rise");
    assert_eq!(title(&reads("Set Price rise as a slider"), &names()), "Price rise");
    assert_eq!(wrong("Set Revenue as a slider"), "Revenue is a metric, so nobody can set it.");
    assert_eq!(
        wrong("Set Price rice as a slider"),
        "There is no input called “Price rice”. Did you mean Price rise?"
    );
    assert_eq!(
        wrong("Set Price rise as a dial"),
        "An input cannot be “a dial”. It can be a slider or a number box."
    );
    assert!(read("Set Price rise by Month", &names()).is_err());
    assert_eq!(
        after("Set Price rise as a slider", json!({ "set_chart": "number box" })).0,
        "Set Price rise as a number box"
    );
    let filter = json!({ "set_filter": { "all": "shops" } });
    let filter = serde_json::from_value(filter).unwrap();
    let no = change(&reads("Set Price rise"), &filter, &names()).unwrap_err();
    assert_eq!(no.message, "An input has only its name and how it looks.");
}

#[test]
fn scenarios_are_a_field() {
    let drawing =
        draw(&reads("Show Price rise and Planned by Scenario as a table"), &names()).unwrap();
    let labels: Vec<_> = drawing.columns.iter().map(|column| column.label.as_str()).collect();
    assert_eq!(labels, ["Scenario", "Price rise", "Planned"]);
    let rows = serde_json::to_value(engine().ask(&drawing.question).unwrap().rows).unwrap();
    assert_eq!(rows, json!([["Base", 0, 550], ["Bold", 0.1, 605.0]]));
    let bold =
        draw(&reads("Show Planned as a big number for Scenario \"Bold\""), &names()).unwrap();
    let rows = serde_json::to_value(engine().ask(&bold.question).unwrap().rows).unwrap();
    assert_eq!(rows, json!([[605.0]]));

    assert_eq!(
        wrong("Filter by Scenario as a slider"),
        "Scenarios can be a menu, buttons or a list."
    );
    assert!(wrong("Show Planned by Scenario (top 5)").contains("no top"));
    // Without scenarios there is no such field.
    let none: Names = names_of("revenue = SUM(Sales[Revenue])");
    assert!(none.field("Inputs[Scenario]").is_none());
}
