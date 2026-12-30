//! Changing one part.

mod shops;

use dash_sentence::{Change, change, problems, read, text};
use serde_json::{Value as Json, json};
use shops::{after, names, reads};

/// Every change in turn, on what the one before left.
fn steps(from: &str, steps: &[(Json, &str)]) {
    let mut now = from.to_string();
    for (wanted, then) in steps {
        now = after(&now, wanted.clone()).0;
        assert_eq!(now, *then, "{wanted}");
    }
}

/// The charts that are made by hand, in its number of actions, less those that are not in the sentence
/// (a callout and a subtotal are in the chart's file). Dragging a metric to an empty place is the first.
#[test]
fn simple_charts_take_few_steps() {
    let month = json!({ "add_group": { "field": "Calendar[Month]" } });
    let shop = json!({ "add_group": { "field": "Shops[Shop]" } });
    let chart = |name: &str| json!({ "set_chart": name });
    // Waterfall and doughnut: 3.
    steps(
        "Show Profit as a big number",
        &[
            (month.clone(), "Show Profit by Month as lines"),
            (chart("waterfall"), "Show Profit by Month as a waterfall"),
        ],
    );
    steps(
        "Show Revenue as a big number",
        &[
            (shop.clone(), "Show Revenue by Shop as bars"),
            (chart("a doughnut".trim_start_matches("a ")), "Show Revenue by Shop as a doughnut"),
        ],
    );
    // Top five with the rest as one bar: 4, two of them for the menu.
    steps(
        "Show Revenue as a big number",
        &[
            (shop.clone(), "Show Revenue by Shop as bars"),
            (
                json!({ "set_group": [0, { "field": "Shops[Shop]", "top": { "count": 5, "rest": true } }] }),
                "Show Revenue by Shop (top 5 and the rest) as bars",
            ),
        ],
    );
    // Slope: 4.
    steps(
        "Show Revenue as a big number",
        &[
            (
                json!({ "add_group": { "field": "Calendar[Year]" } }),
                "Show Revenue by Year as lines",
            ),
            (shop.clone(), "Show Revenue by Year and Shop as lines"),
            (chart("before and after"), "Show Revenue by Year and Shop as before and after"),
        ],
    );
    // Bars and a line, and bars with a target: 3, and one to choose the picture.
    steps(
        "Show Revenue as a big number",
        &[
            (month, "Show Revenue by Month as lines"),
            (
                json!({ "add_metric": { "metric": "orders" } }),
                "Show Revenue and Orders by Month as lines",
            ),
            (chart("columns and a line"), "Show Revenue and Orders by Month as columns and a line"),
        ],
    );
    steps(
        "Show Revenue as a big number",
        &[
            (shop, "Show Revenue by Shop as bars"),
            (
                json!({ "add_metric": { "metric": "target" } }),
                "Show Revenue and Target by Shop as bars",
            ),
            (chart("bars with a target"), "Show Revenue and Target by Shop as bars with a target"),
        ],
    );
    // Difference from last year: 2, the menu and the choice.
    let how = json!({ "change": { "ago": { "n": 1, "unit": "year" } } });
    steps(
        "Show Revenue by Month as lines",
        &[(
            json!({ "set_metric": [0, { "metric": "revenue", "how": how }] }),
            "Show Revenue (change from last year) by Month as lines",
        )],
    );
}

#[test]
fn the_rest_stays_as_it_is() {
    let whole = "Show Revenue (largest first) and Cost by Region as bars, one for each Year, for Shop not \"Harbor\" and \
                 Opened from 2020-01-01, with a total";
    for (there, back) in [
        (json!({ "add_metric": { "metric": "orders" } }), json!({ "remove_metric": 2 })),
        (
            json!({ "set_chart": "a table".trim_start_matches("a ") }),
            json!({ "set_chart": "bars" }),
        ),
        (json!({ "set_total": false }), json!({ "set_total": true })),
        (json!({ "move_metric": [0, 1] }), json!({ "move_metric": [1, 0] })),
        (
            json!({ "set_filter": { "field": "Shops[Shop]", "is": ["Harbor"] } }),
            json!({ "set_filter": { "field": "Shops[Shop]", "not": ["Harbor"] } }),
        ),
        (
            json!({ "set_filter": { "field": "Calendar[Year]", "is": [2026] } }),
            json!({ "remove_filter": 2 }),
        ),
        (
            json!({ "set_order": { "metric": [1, "smallest_first"] } }),
            json!({ "set_order": { "metric": [0, "largest_first"] } }),
        ),
        (json!({ "set_each": null }), json!({ "set_each": { "field": "Calendar[Year]" } })),
    ] {
        let (changed, _) = after(whole, there.clone());
        assert_ne!(changed, whole);
        assert_eq!(after(&changed, back).0, whole, "{there}");
    }
}

/// A chart that the rule picked follows it. One that a person picked stays for as long as it can.
#[test]
fn the_chart_follows() {
    let shop = json!({ "add_group": { "field": "Shops[Shop]" } });
    let cost = json!({ "add_metric": { "metric": "cost" } });
    assert_eq!(
        after("Show Revenue by Region as bars", shop.clone()).0,
        "Show Revenue by Region and Shop as a cross-tab"
    );
    assert_eq!(
        after("Show Revenue by Region as columns", shop.clone()).0,
        "Show Revenue by Region and Shop as columns"
    );
    let (written, also) = after("Show Revenue by Region as a pie", cost.clone());
    assert_eq!(written, "Show Revenue and Cost by Region as bars");
    assert_eq!(also, ["A pie takes only one metric. It is now shown as bars."]);
    assert_eq!(
        after("Show Revenue by Month as lines", shop.clone()),
        ("Show Revenue by Month and Shop as lines".into(), vec![])
    );
    // None is said, so none is written.
    assert_eq!(after("Show Revenue by Month", shop).0, "Show Revenue by Month and Shop");
    assert_eq!(
        after("Show Revenue by Month as lines", json!({ "remove_group": 0 })).0,
        "Show Revenue as a big number"
    );
}

#[test]
fn a_time_goes_first() {
    let month = json!({ "add_group": { "field": "Month" } });
    assert_eq!(
        after("Show Revenue by Shop as bars", month).0,
        "Show Revenue by Month and Shop as lines"
    );
    let swapped = json!({ "move_group": [0, 1] });
    assert_eq!(
        after("Show Revenue by Month and Shop as a heat table", swapped).0,
        "Show Revenue by Shop and Month as a heat table"
    );
}

#[test]
fn a_filter_takes_the_place_of_the_one_there() {
    let shop = |shops: Json| json!({ "set_filter": { "field": "Shop", "is": shops } });
    steps(
        "Show Revenue by Month as lines for all shops and Year 2026",
        &[
            (
                shop(json!(["Harbor"])),
                "Show Revenue by Month as lines for Shop \"Harbor\" and Year 2026",
            ),
            (
                shop(json!(["Old Mill", null])),
                "Show Revenue by Month as lines for Shop \"Old Mill\" or blank and Year 2026",
            ),
            (
                json!({ "set_filter": { "all": "shops" } }),
                "Show Revenue by Month as lines for all shops and Year 2026",
            ),
            // As an answer gives them.
            (
                json!({ "set_filter": { "field": "Calendar[Year]", "is": [{ "from": "2025-01-01", "to": "2025-12-31", "name": "2025" }] } }),
                "Show Revenue by Month as lines for all shops and Year 2025",
            ),
            (
                json!({ "set_filter": { "field": "Calendar[Month]", "is": [{ "from": "2026-02-01", "to": "2026-02-28", "name": "Feb 2026" }] } }),
                "Show Revenue by Month as lines for all shops, Year 2025 and Month 2026-02",
            ),
            (
                json!({ "replace_filter": [0, { "field": "Calendar[Weekday]", "is": [{ "n": 1, "name": "Monday" }] }] }),
                "Show Revenue by Month as lines for Weekday \"Monday\", Year 2025 and Month 2026-02",
            ),
        ],
    );
    assert_eq!(
        after(
            "Filter by Shop as a menu",
            json!({ "set_filter": { "field": "Region", "is": ["South"] } })
        )
        .0,
        "Filter by Shop as a menu for Region \"South\""
    );
}

#[test]
fn what_cannot_be_done_says_why_and_changes_nothing() {
    for (from, wanted, words) in [
        ("Show Revenue", json!({ "remove_metric": 0 }), "the only metric"),
        ("Show Revenue", json!({ "remove_metric": 4 }), "no such metric"),
        ("Show Revenue", json!({ "move_group": [0, 1] }), "no such field"),
        ("Show Revenue", json!({ "add_metric": { "metric": "revenue" } }), "is there twice"),
        ("Show Revenue", json!({ "add_metric": { "metric": "Sales" } }), "no metric called"),
        ("Show Revenue by Shop", json!({ "add_group": { "field": "Shop" } }), "is there twice"),
        (
            "Show Revenue by Shop",
            json!({ "add_group": { "field": "Shops[Size]" } }),
            "no field called",
        ),
        ("Show Revenue by Shop", json!({ "set_chart": "scatter" }), "takes two metrics"),
        ("Show Revenue by Shop", json!({ "set_chart": "cube" }), "no chart called"),
        (
            "Show Revenue by Month",
            json!({ "set_group": [0, { "field": "Month", "top": { "count": 5 } }] }),
            "is a time",
        ),
        ("Filter by Shop", json!({ "add_metric": { "metric": "revenue" } }), "only its field"),
    ] {
        let wanted: Change = serde_json::from_value(wanted).unwrap();
        let problem = change(&reads(from), &wanted, &names()).unwrap_err();
        assert!(problem.message.contains(words), "{from}: {problem}");
    }
}

/// With a metric and a field gone, each can be put right alone.
#[test]
fn a_broken_sentence_is_mended_part_by_part() {
    let broken = "Show Weight by Size as lines for Color \"red\"";
    let sentence = read(broken, &names()).unwrap();
    assert_eq!(problems(&sentence, &names()).len(), 3);
    steps(
        broken,
        &[
            (
                json!({ "set_group": [0, { "field": "Calendar[Month]" }] }),
                "Show Weight by Month as lines for Color \"red\"",
            ),
            (json!({ "remove_filter": 0 }), "Show Weight by Month as lines"),
            (json!({ "set_metric": [0, { "metric": "profit" }] }), "Show Profit by Month as lines"),
        ],
    );
}

#[test]
fn only_one_order_and_one_top() {
    let sorted = json!({ "set_order": { "group_last_first": 0 } });
    assert_eq!(
        after("Show Revenue (largest first) by Month as a table", sorted).0,
        "Show Revenue by Month (latest first) as a table"
    );
    let top = json!({ "set_group": [1, { "field": "Region", "top": { "count": 1 } }] });
    assert_eq!(
        after("Show Revenue by Shop (top 2) and Region as a table", top).0,
        "Show Revenue by Shop and Region (top 1) as a table"
    );
    // The formula that a top goes by is taken away.
    let own =
        "Show Revenue and {revenue / cost} called \"Yield\" by Shop (top 2 by Yield) as a table";
    let (written, also) = after(own, json!({ "remove_metric": 1 }));
    assert_eq!(written, "Show Revenue by Shop (top 2) as a table");
    assert_eq!(also, ["The top 2 now goes by the first metric."]);
}

/// Whatever is done to a good sentence, it stays one that can be drawn.
#[test]
fn a_change_never_breaks_a_sentence() {
    let names = names();
    let changes: Vec<Change> = [
        json!({ "add_metric": { "metric": "cost" } }),
        json!({ "add_metric": { "metric": "revenue", "how": "share", "order": "largest_first" } }),
        json!({ "add_metric": { "metric": "gap", "change": true } }),
        json!({ "set_chart": "big number" }),
        json!({ "remove_metric": 0 }),
        json!({ "move_metric": [0, 1] }),
        json!({ "add_group": { "field": "Calendar[Month]" } }),
        json!({ "add_group": { "field": "Shops[Region]", "top": { "count": 1, "rest": true } } }),
        json!({ "add_group": { "field": "Shops[Shop]", "last_first": true } }),
        json!({ "remove_group": 0 }),
        json!({ "move_group": [1, 0] }),
        json!({ "set_each": { "field": "Calendar[Year]" } }),
        json!({ "set_each": null }),
        json!({ "set_chart": "table" }),
        json!({ "set_chart": "stacked columns" }),
        json!({ "set_chart": "scatter" }),
        json!({ "set_chart": "pie" }),
        json!({ "set_chart": null }),
        json!({ "set_filter": { "field": "Shops[Shop]", "not": ["Harbor"] } }),
        json!({ "remove_filter": 0 }),
        json!({ "set_order": { "metric": [0, "smallest_first"] } }),
    ]
    .into_iter()
    .map(|change| serde_json::from_value(change).unwrap())
    .collect();
    let mut engine = shops::engine();
    let mut all = vec![reads("Show Revenue as a big number")];
    let mut next = 0;
    while next < all.len() && all.len() < 1500 {
        for wanted in &changes {
            let Ok(done) = change(&all[next], wanted, &names) else { continue };
            assert_eq!(problems(&done.sentence, &names), []);
            if !all.contains(&done.sentence) {
                let drawing = dash_sentence::draw(&done.sentence, &names).unwrap();
                let written = text(&done.sentence, &names).unwrap();
                let answer =
                    engine.ask(&drawing.question).unwrap_or_else(|p| panic!("{written}: {p}"));
                assert_eq!(answer.columns.len(), drawing.columns.len());
                all.push(done.sentence);
            }
        }
        next += 1;
    }
    assert!(all.len() >= 1500);
}

#[test]
fn a_histogram_keeps_its_ranges_as_another_chart() {
    steps(
        "Show Orders by Cost as a histogram",
        &[
            (json!({ "set_chart": "lines" }), "Show Orders by Cost (in ranges) as lines"),
            (
                json!({ "set_group": [0, { "field": "Sales[Cost]", "ranges": { "width": 50, "to": 500 } }] }),
                "Show Orders by Cost (in ranges of 50 to 500) as lines",
            ),
            (
                json!({ "set_chart": "histogram" }),
                "Show Orders by Cost (in ranges of 50 to 500) as a histogram",
            ),
            (
                json!({ "set_group": [0, { "field": "Shops[Shop]" }] }),
                "Show Orders by Shop as bars",
            ),
        ],
    );
}
