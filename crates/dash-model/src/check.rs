//! What is wrong in a dashboard whose files can all be read.

use serde_json::Value;

use crate::{MAIN, Parts, Place, Standing, changes, split, standing};

/// The types of widgets that this version can show.
const TYPES: [&str; 3] = ["data", "filter", "words"];

/// A line for each thing that is wrong, which names the file. Nothing of it keeps the dashboard from opening.
/// What a sentence or a setting of its chart says is not looked at here.
pub fn problems(parts: &Parts) -> Vec<String> {
    let mut found = Vec::new();
    for (name, part) in parts {
        let mut say = |what: String| found.push(format!("{name}.json: {what}."));
        let text = |key: &str| part.get(key).and_then(Value::as_str);
        let odd = |key: &str| part.get(key).is_some_and(|value| !value.is_string());
        match split(name).0 {
            MAIN | "pages" if odd("title") => say("the title is not text".into()),
            "pages" if part.get("order").is_some_and(|order| !order.is_number()) => {
                say("the order is not a number".into());
            }
            "pages" if odd("about") => say("what the page is about is not a field".into()),
            "widgets" => {
                match text("page") {
                    None => say("the widget names no page".into()),
                    Some(page) if !parts.contains_key(&format!("pages/{page}")) => {
                        say(format!("the widget is on the page `{page}`, which is not there"));
                    }
                    Some(_) => {}
                }
                if let Err(why) = Place::read(part.get("place")) {
                    say(format!("the widget {why}"));
                }
                match text("type") {
                    None => say("the widget has no type".into()),
                    Some(of) if !TYPES.contains(&of) => {
                        say(format!("this version cannot show a widget of the type `{of}`"));
                    }
                    Some(_) => {}
                }
                for key in ["title", "sentence", "words", "look", "group"] {
                    if odd(key) {
                        say(format!("the {key} is not text"));
                    }
                }
                if part.contains_key("start") && text("type") != Some("filter") {
                    say("only a filter has a value to start with".into());
                }
                if let Some(ignores) = part.get("ignores") {
                    if text("type") == Some("filter") {
                        say("a filter has nothing to ignore".into());
                    } else if !ignores
                        .as_array()
                        .is_some_and(|all| all.iter().all(Value::is_string))
                    {
                        say("what the widget ignores is not a list of fields".into());
                    }
                }
                if part.get("chart").is_some_and(|chart| !chart.is_object()) {
                    say("the chart has no names for its settings".into());
                }
            }
            "suggestions" => {
                let all = changes(part);
                if all.is_empty() {
                    say("the suggestion changes nothing".into());
                }
                for (at, change) in all.iter().enumerate() {
                    if standing(parts, change) == Standing::Unknown {
                        say(format!("change {} cannot be read", at + 1));
                    }
                }
            }
            _ => {}
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Part, flatten};
    use serde_json::json;

    fn widget(file: Value) -> Part {
        flatten("widgets", file.as_object().unwrap())
    }

    #[test]
    fn what_is_wrong_is_said_with_the_file() {
        let good = json!({ "page": "a", "type": "data", "sentence": "Show x",
            "chart": { "later": { "deep": 1 } },
            "place": { "x": 33.5, "y": 0, "w": 14.5, "h": 4, "free": true } });
        let mut parts = Parts::from([
            ("pages/a".into(), Part::new()),
            ("widgets/good".into(), widget(good.clone())),
        ]);
        assert_eq!(problems(&parts), [""; 0]);
        for (key, value, words) in [
            ("page", json!("b"), "the page `b`"),
            ("type", json!("globe"), "the type `globe`"),
            ("place", json!({ "x": 40, "y": 0, "w": 9, "h": 4 }), "outside its page"),
            ("place", json!({ "x": 0.5, "y": 0, "w": 9, "h": 4 }), "between the lines"),
            ("place", json!({ "x": 0, "y": 0, "w": 3, "h": 4 }), "smaller"),
            ("place", json!({ "x": 0, "y": null, "w": 9, "h": 4 }), "no number for `y`"),
            ("sentence", json!(7), "the sentence is not text"),
            ("chart", json!(["line"]), "no names"),
            ("start", json!([2026]), "only a filter"),
            ("ignores", json!("Shops[Region]"), "not a list of fields"),
        ] {
            let mut bad = good.clone();
            bad[key] = value;
            parts.insert("widgets/bad".into(), widget(bad));
            let found = problems(&parts);
            assert!(found.len() == 1 && found[0].contains(words), "{found:?}");
            assert!(found[0].starts_with("widgets/bad.json: "));
        }
    }
}
