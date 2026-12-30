//! The requests in `evals/`, with the answers that the metrics engine gave to their questions. `expect.json` says
//! what a good page has to answer, and was written before the rules were.
//!
//! After a change to a rule: `UPDATE_DRAFTS=1 cargo test -p dash-draft --test evals`, and look at what changed.

mod common;

use std::collections::BTreeSet;
use std::path::PathBuf;

use dash_draft::{Draft, Widget, draft};
use dash_model::Place;
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Expect {
    answers: Vec<Expected>,
    filters: Filters,
    /// The most widgets that are data.
    most: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Expected {
    asks: String,
    metrics: Vec<String>,
    by: Vec<String>,
    /// Any of these is a good answer.
    charts: Vec<String>,
    /// `first` when it has to show without scrolling.
    #[serde(default)]
    screen: Option<String>,
    /// Nothing comes after it.
    #[serde(default)]
    last: bool,
    #[serde(default)]
    lowest_first: bool,
    #[serde(default)]
    at_most_parts: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Filters {
    must: Vec<String>,
    never: Vec<String>,
}

/// How many rows of 16 pixels an ordinary laptop shows under the bars at the top.
const SCREEN: f64 = 44.0;

fn folders() -> Vec<PathBuf> {
    let evals = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../evals");
    let all = std::fs::read_dir(evals).unwrap().flatten().map(|entry| entry.path());
    let mut all: Vec<_> = all.filter(|path| path.join("asked.json").exists()).collect();
    all.sort();
    all
}

fn read<T: serde::de::DeserializeOwned>(path: PathBuf) -> T {
    let text = std::fs::read_to_string(&path).unwrap_or_else(|err| panic!("{path:?}: {err}"));
    serde_json::from_str(&text).unwrap_or_else(|err| panic!("{path:?}: {err}"))
}

fn answers(widget: &Widget, expected: &Expected) -> bool {
    let Some(question) = &widget.question else { return false };
    let has = |list: &[Value], name: &String| list.iter().any(|one| one == name);
    expected.metrics.iter().all(|metric| has(&question.metrics, metric))
        && question.by.len() == expected.by.len()
        && expected.by.iter().all(|field| has(&question.by, field))
        && widget.shown.is_some_and(|shown| expected.charts.iter().any(|chart| chart == shown))
}

/// What is wrong with a draft, each as a sentence.
fn wrong(draft: &Draft, expect: &Expect) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let bottom = |widget: &Widget| {
        let place = Place::read(Some(&widget.place)).unwrap();
        place.y + place.h
    };
    let first_page = &draft.pages[0].id;
    let end = draft.widgets.iter().map(bottom).fold(0.0, f64::max);
    for expected in &expect.answers {
        let asks = &expected.asks;
        let Some(widget) = draft.widgets.iter().find(|widget| answers(widget, expected)) else {
            out.push(format!("\"{asks}\" has no good answer"));
            continue;
        };
        if expected.screen.as_deref() == Some("first")
            && (widget.page != *first_page || bottom(widget) > SCREEN)
        {
            out.push(format!("\"{asks}\" is not on the first screen"));
        }
        if expected.last && bottom(widget) < end {
            out.push(format!("\"{asks}\" is not at the end"));
        }
        let question = widget.question.as_ref().unwrap();
        if expected.lowest_first && question.order.first().is_none_or(|order| order.down) {
            out.push(format!("\"{asks}\" does not start with the lowest"));
        }
        let parts = question.top.as_ref().map_or(usize::MAX, |top| top.count + 1);
        if expected.at_most_parts.is_some_and(|most| parts > most) {
            out.push(format!("\"{asks}\" has too many parts"));
        }
    }
    let fields: BTreeSet<&str> =
        draft.widgets.iter().filter_map(|widget| widget.field.as_deref()).collect();
    for field in expect.filters.must.iter().filter(|field| !fields.contains(field.as_str())) {
        out.push(format!("There is no filter for {field}"));
    }
    for field in expect.filters.never.iter().filter(|field| fields.contains(field.as_str())) {
        out.push(format!("There is a filter for {field}"));
    }
    let data = draft.widgets.iter().filter(|widget| widget.kind == "data").count();
    if data > expect.most {
        out.push(format!("There are {data} charts and numbers, more than {}", expect.most));
    }
    out.extend(
        draft.left_out.iter().map(|one| format!("\"{}\" is left out: {}", one.asks, one.why)),
    );
    out
}

#[test]
fn every_request_gets_a_good_page() {
    let mut all = Vec::new();
    for folder in folders() {
        let name = folder.file_name().unwrap().to_string_lossy().into_owned();
        let draft = draft(&read(folder.join("input.json")));
        common::is_tidy(&draft);
        let expect = read(folder.join("expect.json"));
        all.extend(wrong(&draft, &expect).into_iter().map(|one| format!("{name}: {one}")));
    }
    assert!(folders().len() >= 10);
    assert!(all.is_empty(), "{}", all.join("\n"));
}

#[test]
fn the_drafts_are_as_they_were() {
    for folder in folders() {
        let request = read(folder.join("input.json"));
        let one = draft(&request);
        assert_eq!(one, draft(&request), "the same request gives the same page");
        let text = format!("{}\n", serde_json::to_string_pretty(&one).unwrap());
        let path = folder.join("draft.json");
        if std::env::var_os("UPDATE_DRAFTS").is_some() {
            std::fs::write(path, text).unwrap();
        } else {
            let kept = std::fs::read_to_string(&path).unwrap_or_default().replace("\r\n", "\n");
            assert!(kept == text, "{path:?} is another draft now. See the top of this file.");
        }
    }
}
