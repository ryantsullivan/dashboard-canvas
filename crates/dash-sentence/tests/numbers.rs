//! From a sentence to numbers of the metrics engine, which are worked out by hand here.

mod shops;

use dash_sentence::{Drawing, Role, draw, pictures};
use serde_json::{Value as Json, json};
use shops::{engine, names, reads};

fn drawn(said: &str) -> Drawing {
    draw(&reads(said), &names()).unwrap_or_else(|p| panic!("{said}: {p}"))
}

/// `550.0` and `550` are one number, but not one JSON.
fn whole(value: &mut Json) {
    if let Some(number) = value.as_f64().filter(|n| n.fract() == 0.0) {
        *value = json!(number as i64);
    }
}

/// The rows of the answer, with a period as its name.
fn rows(said: &str) -> Json {
    let answer = engine().ask(&drawn(said).question).unwrap_or_else(|p| panic!("{said}: {p}"));
    let mut rows = serde_json::to_value(answer.rows).unwrap();
    for value in rows.as_array_mut().unwrap().iter_mut().flat_map(|row| row.as_array_mut().unwrap())
    {
        if let Some(name) = value.get("name").cloned() {
            *value = name;
        }
        whole(value);
    }
    rows
}

#[test]
fn the_numbers_are_right() {
    for (said, expected) in [
        ("Show Revenue as a big number", json!([[550]])),
        // March has no sales, and a line shows a gap there.
        (
            "Show Against target by Month as bars above and below for all shops and Year 2026",
            json!([["Jan 2026", -10], ["Feb 2026", -10], ["Mar 2026", null], ["Apr 2026", -5]]),
        ),
        (
            "Show Revenue and Profit by Shop as a table",
            json!([["Harbor", 230, 100], ["Old Mill", 300, 70], ["Station", 20, 15]]),
        ),
        (
            "Show Revenue (largest first) by Shop as bars",
            json!([["Old Mill", 300], ["Harbor", 230], ["Station", 20]]),
        ),
        (
            "Show Revenue by Shop (top 1 and the rest) as bars",
            json!([["Old Mill", 300], [{ "rest": 2 }, 250]]),
        ),
        ("Show Revenue (median per Shop) as a big number", json!([[230]])),
        (
            "Show Revenue (largest per Month) by Region as bars",
            json!([["North", 120], ["South", 180]]),
        ),
        (
            "Show Revenue (average per Shop, change from last year) by Year as a table for Year 2026",
            json!([["2026", 58.33333333333334]]),
        ),
        ("Show Revenue and Orders as a table for Shop with Orders over 1", json!([[530, 5]])),
        ("Show Revenue as a big number for Shop with Orders over 1 and Year 2026", json!([[200]])),
        ("Show Revenue by Shop (bottom 2) as bars", json!([["Station", 20], ["Harbor", 230]])),
        ("Show Revenue by Shop (top 1 by Profit) as bars", json!([["Harbor", 230]])),
        ("Show Revenue by Year (latest first) as a table", json!([["2026", 400], ["2025", 150]])),
        (
            "Show Revenue (share of total) by Region as a doughnut",
            json!([["North", 0.5454545454545454], ["South", 0.45454545454545453]]),
        ),
        (
            "Show Revenue (change from last year) by Year as a table for Year 2026",
            json!([["2026", 250]]),
        ),
        (
            "Show {revenue / cost} called \"Yield\" as a big number for Shop \"Station\"",
            json!([[4]]),
        ),
        (
            "Show {target UP TO Sales} called \"Target so far\" as a big number for Year 2026",
            json!([[425]]),
        ),
        ("Show Revenue as a big number for Region \"South\" and Year 2026", json!([[200]])),
        ("Show Revenue as a big number for Shop not \"Harbor\"", json!([[320]])),
        ("Show Revenue as a big number for Shop \"Harbor\" or \"Station\"", json!([[250]])),
        ("Show Revenue as a big number for Month 2025-01 or 2026-02", json!([[180]])),
        ("Show Revenue as a big number for Quarter 2026-01", json!([[380]])),
        ("Show Revenue as a big number for Date from 2026-01-31 to 2026-02-05", json!([[260]])),
        ("Show Revenue as a big number for Date after 2026-01-31", json!([[100]])),
        ("Show Revenue as a big number for Date up to 2025-02", json!([[150]])),
        ("Show Revenue as a big number for Opened (year) 2020-01-01", json!([[300]])),
        ("Show Revenue as a big number for Opened blank", json!([[20]])),
        ("Show Revenue as a big number for Opened not blank", json!([[530]])),
        ("Show Revenue as a big number for Opened 2020-03 or blank", json!([[320]])),
        (
            "Show Revenue as a big number for Shop containing \"o\" and Shop not \"Harbor\"",
            json!([[320]]),
        ),
        ("Show Revenue as a big number for Shop starting with \"old\"", json!([[300]])),
        ("Show Revenue as a big number for Open late true", json!([[300]])),
        ("Show Revenue as a big number for {Sales[Revenue] < Sales[Cost]}", json!([[80]])),
        (
            "Show Orders by Opened (year) as columns for Year 2026",
            json!([["2020", 2], ["2021", 1], [null, 1]]),
        ),
        ("Show Revenue (running total) by Year as lines", json!([["2025", 150], ["2026", 550]])),
    ] {
        assert_eq!(rows(said), expected, "{said}");
    }
}

#[test]
fn a_total_is_asked_for() {
    let question = drawn("Show Revenue by Shop as a table, with a total").question;
    let answer = engine().ask(&question).unwrap();
    assert_eq!(serde_json::to_value(answer.total).unwrap()[0].as_f64(), Some(550.0));
}

#[test]
fn the_columns_say_what_they_are() {
    let drawing =
        drawn("Show Revenue, Cost and Orders by Shop and Region as bubbles, one for each Year");
    let roles: Vec<Role> = drawing.columns.iter().map(|column| column.role).collect();
    assert_eq!(roles, [Role::Label, Role::Series, Role::Each, Role::Across, Role::Up, Role::Size]);

    let drawing = drawn(
        "Show Cost, Cost (growth from last year) and Revenue (share of total) by Shop as a table",
    );
    assert_eq!(
        serde_json::to_value(&drawing.columns[1..]).unwrap(),
        json!([
            { "role": "value", "label": "Cost", "format": { "kind": "currency" }, "good": "down" },
            { "role": "value", "label": "Cost, growth from last year", "format": { "kind": "percent" }, "good": "down" },
            { "role": "value", "label": "Revenue, share of total", "format": { "kind": "percent" } },
        ])
    );
}

/// Beside a big number, a metric is the target unless it says that it is the change.
#[test]
fn a_big_number_has_a_target_and_a_change() {
    use Role::{Change, Target, Value};
    for (said, expected) in [
        ("Show Revenue and Target as a big number", vec![Value, Target]),
        ("Show Revenue and Against target (as the change) as a big number", vec![Value, Change]),
        ("Show Revenue and Revenue (growth from last year) as a big number", vec![Value, Change]),
        ("Show Revenue and Revenue (change from last year)", vec![Value, Change]),
        (
            "Show Revenue, Revenue (growth from last year) and Target as a big number",
            vec![Value, Change, Target],
        ),
        ("Show Revenue (growth from last year) as a big number", vec![Value]),
        // Elsewhere it is a number like the others.
        ("Show Revenue and Against target (as the change) by Shop as bars", vec![Value, Value]),
    ] {
        let drawing = drawn(said);
        let roles: Vec<Role> = drawing.columns.iter().map(|column| column.role).collect();
        assert_eq!(roles[roles.len() - expected.len()..], expected, "{said}");
    }
    let said = "Show Revenue, Target and {(revenue - cost) / cost} called \"Growth\" (as the change) as a big number for Year 2026";
    assert_eq!(rows(said), json!([[400, 425, 0.5094339622641509]]));
    assert_eq!(drawn(said).title, "Revenue, Year 2026");
    for (said, why) in [
        ("Show Revenue, Target and Profit as a big number", "only one target"),
        (
            "Show Revenue, Revenue (growth from last year) and Profit (as the change) as a big number",
            "only one change",
        ),
    ] {
        let problems = dash_sentence::problems(&reads(said), &names());
        assert!(problems.len() == 1 && problems[0].message.contains(why), "{problems:?}");
    }
}

/// Nothing has grown from a year without any sales, and it is not -100% either.
#[test]
fn growth_from_nothing_is_blank() {
    assert_eq!(
        rows("Show Revenue (growth from last year) by Year as a table"),
        json!([["2025", null], ["2026", 1.6666666666666667]])
    );
    // What was sold before and not now is down by 100%.
    assert_eq!(
        rows("Show Revenue (growth from last year) by Shop as a table for Month 2026-02"),
        json!([["Harbor", -1], ["Old Mill", null]])
    );
}

/// The settings lie under those of the chart's file, by the names of the shared chart code.
#[test]
fn the_chart_is_named_as_in_the_shared_code() {
    let settings = |said: &str| {
        let drawing = drawn(said);
        (drawing.id, drawing.kind, Json::Object(drawing.settings))
    };
    assert_eq!(settings("Show Profit by Month"), ("line", "line", json!({})));
    assert_eq!(
        settings("Show Cost by Month as bars above and below"),
        ("columns", "column", json!({ "good.*": "down" }))
    );
    assert_eq!(
        settings("Show Revenue by Region and Shop as stacked bars"),
        ("stacked", "bar", json!({ "stack": "stacked" }))
    );
    // The rows cannot be in the order of whole bars, so the chart does that.
    let stacked = "Show Revenue (largest first) by Shop and Region as stacked bars";
    assert_eq!(settings(stacked).2, json!({ "stack": "stacked", "sort": "down" }));
    assert!(drawn(stacked).question.order.is_empty());
    // With one bar for each, the rows are in order already.
    assert_eq!(settings("Show Revenue by Shop as a Pareto").2, json!({ "running": "share" }));
    assert_eq!(rows("Show Revenue by Shop as a Pareto")[0][0], "Old Mill");
}

#[test]
fn a_title_says_what_is_left_out() {
    for (said, title) in [
        (
            "Show Against target by Month as bars above and below for all shops",
            "Against target by Month",
        ),
        (
            "Show Revenue and Cost by Shop (top 5 and the rest) as a table",
            "Revenue and Cost by Shop (top 5)",
        ),
        (
            "Show Revenue (last year) by Month as lines for Region \"North\" and Year not 2025",
            "Revenue, last year by Month, Region North, Year not 2025",
        ),
        ("Show Revenue by Month as a big number for Region \"North\"", "Revenue, Region North"),
        ("Filter by Year as a menu", "Year"),
        // The table of a field is named only where two fields of the widget have the same name.
        ("Show Revenue by Sales[Shop] as a table", "Revenue by Shop"),
        ("Show Revenue by Shop and Sales[Shop] as a table", "Revenue by Shop and Sales[Shop]"),
    ] {
        assert_eq!(dash_sentence::title(&reads(said), &names()), title);
    }
}

#[test]
fn a_column_is_called_as_in_its_table() {
    let labels = |said| drawn(said).columns.into_iter().map(|c| c.label).collect::<Vec<_>>();
    assert_eq!(labels("Show Revenue by Sales[Shop] as a table"), ["Shop", "Revenue"]);
}

#[test]
fn the_pictures_to_pick_from() {
    let dash_sentence::Sentence::Show(show) = reads("Show Profit by Month as a waterfall") else {
        panic!()
    };
    let all = pictures(&show, &names());
    let find = |name: &str| all.iter().find(|picture| picture.name == name).unwrap();
    assert!(find("waterfall").chosen && find("waterfall").why_not.is_none());
    assert!(!find("lines").chosen && find("lines").why_not.is_none());
    assert_eq!(
        find("scatter").why_not.as_deref(),
        Some("A scatter takes two metrics, and there is one metric.")
    );
    assert_eq!(all.iter().filter(|picture| picture.chosen).count(), 1);
}

/// What the page says to the WebAssembly build, and what it hears.
#[test]
fn the_page_speaks_json() {
    let mut session = dash_sentence::wire::Session::default();
    let mut say = |request: Json| -> Json {
        serde_json::from_str(&session.answer(&request.to_string())).unwrap()
    };
    let columns = json!([{ "name": "Shop", "kind": "text" }, { "name": "Date", "kind": "date" }]);
    let model = "revenue = SUM(Sales[Revenue]) \"Revenue\"";
    assert_eq!(
        say(
            json!({ "op": "names", "model": model, "tables": [{ "name": "Sales", "columns": columns }] })
        ),
        json!({ "ok": null })
    );
    let view = say(
        json!({ "op": "change", "text": "show revenue as a big number", "change": { "add_group": { "field": "Shop" } } }),
    );
    assert_eq!(
        view["ok"],
        json!({
            "text": "Show Revenue by Shop as bars",
            "pieces": [
                { "text": "Show " }, { "text": "Revenue", "part": { "metric": 0 } }, { "text": " by " },
                { "text": "Shop", "part": { "group": 0 } }, { "text": " as " }, { "text": "bars", "part": "chart" },
            ],
            "sentence": { "show": { "metrics": [{ "metric": "revenue" }], "by": [{ "field": "Sales[Shop]" }], "chart": "bars" } },
            "title": "Revenue by Shop",
            "problems": [],
            "also": ["It is now shown as bars."],
        })
    );
    assert_eq!(
        say(json!({ "op": "write", "sentence": view["ok"]["sentence"] }))["ok"]["text"],
        "Show Revenue by Shop as bars"
    );
    assert_eq!(say(json!({ "op": "draw", "text": "Show Revenue by Shop" }))["ok"]["kind"], "bar");
    assert_eq!(
        say(json!({ "op": "pictures", "text": "Show Revenue" }))["ok"][0]["words"],
        "columns"
    );
    let wrong = say(json!({ "op": "read", "text": "Show Revenue by" }));
    assert_eq!((&wrong["error"]["code"], &wrong["error"]["at"]), (&json!("syntax"), &json!(15)));
    assert_eq!(say(json!({ "op": "sing" }))["error"]["code"], "syntax");
}

/// The parts of the calendar are those of the engine.
#[test]
fn the_calendar_is_the_engines() {
    let mut engine = engine();
    let metric = engine.model().metrics[0].clone();
    let fields = engine.describe(&metric).fields;
    let calendar: Vec<&String> =
        fields.iter().filter(|field| field.starts_with("Calendar[")).collect();
    assert_eq!(calendar.len(), 9);
    for field in fields {
        assert!(names().field(&field).is_some(), "{field}");
    }
}

#[test]
fn numbers_stand_in_ranges() {
    let ranges = |said: &str| {
        let answer = engine().ask(&drawn(said).question).unwrap_or_else(|p| panic!("{said}: {p}"));
        serde_json::to_value(answer).unwrap()
    };
    let all = ranges("Show Orders by Cost (in ranges of 100) as a histogram");
    assert_eq!(all["rows"][0], json!([{ "least": 0, "below": 100 }, 5]), "{all}");
    // A histogram needs no words for it, and its bars stand close together.
    let own = drawn("Show Orders by Cost as a histogram");
    assert_eq!(serde_json::to_value(&own.question.by).unwrap()[0]["ranges"], "auto");
    assert_eq!((own.settings["bars.gap"].clone(), own.kind), (json!(4), "column"));
    // An amount is written as the metric that sums it.
    assert_eq!(serde_json::to_value(&own.columns[0]).unwrap()["format"]["kind"], "currency");
    assert_eq!(drawn("Show Orders by Cost").columns[0].format, None);
    assert_eq!(drawn("Show Orders by Cost (in ranges)").chart, "histogram");
    assert!(
        ranges("Show Orders by Cost as a histogram")["columns"][0]["field"]["ranges"].is_object()
    );
}
