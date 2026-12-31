//! The rules one by one, on small made-up answers.

mod common;

use dash_draft::{Draft, Question, Request, Widget, draft};
use serde_json::{Value, json};

/// A question by shops, whose answer has these values.
fn by_shop(metric: &str, values: &[f64]) -> Value {
    let rows: Vec<Value> =
        values.iter().enumerate().map(|(n, value)| json!([format!("Shop {n}"), value])).collect();
    json!({
        "asks": format!("{metric} by shop?"),
        "question": { "metrics": [metric], "by": ["Sales[Shop]"] },
        "fields": ["Sales[Shop]", "Calendar[Year]"],
        "answer": {
            "columns": [{ "field": { "name": "Sales[Shop]" } }, { "metric": { "name": metric } }],
            "rows": rows,
            "total": [values.iter().sum::<f64>()]
        }
    })
}

fn number(metric: &str, value: Value) -> Value {
    json!({
        "asks": format!("{metric}?"),
        "question": { "metrics": [metric] },
        "fields": ["Sales[Shop]", "Calendar[Year]"],
        "answer": { "columns": [{ "metric": { "name": metric } }], "rows": [[value]], "total": [value] }
    })
}

fn with(mut question: Value, key: &str, value: Value) -> Value {
    question[key] = value;
    question
}

fn page(questions: Vec<Value>) -> Draft {
    asked(json!({ "title": "Shops", "questions": questions }))
}

fn asked(request: Value) -> Draft {
    let request: Request = serde_json::from_value(request).unwrap();
    let draft = draft(&request);
    common::is_tidy(&draft);
    draft
}

fn chart(draft: &Draft) -> &Widget {
    draft.widgets.iter().find(|widget| widget.kind == "data").unwrap()
}

#[test]
fn a_question_is_asked_with_what_the_rules_need() {
    let question: Question = serde_json::from_value(
        json!({ "metrics": ["revenue"], "by": ["Calendar[Month]"], "as_of": "2026-06-30" }),
    )
    .unwrap();
    let ask = question.to_ask();
    assert!(ask.total && ask.every_period);
    assert_eq!(ask.more["as_of"], "2026-06-30", "what the rules do not know is kept");
}

#[test]
fn a_chart_that_was_asked_for_is_there_unless_it_would_mislead() {
    let pie = |values: &[f64]| page(vec![with(by_shop("revenue", values), "as", json!("pie"))]);
    assert_eq!(chart(&pie(&[5.0, 3.0, 2.0])).shown, Some("pie"));

    let many = pie(&[9.0, 8.0, 7.0, 6.0, 5.0, 4.0, 3.0, 2.0]);
    let top = chart(&many).question.as_ref().unwrap().top.clone().unwrap();
    assert_eq!((chart(&many).shown, top.count, top.rest), (Some("pie"), 5, true));

    let below = pie(&[5.0, -3.0, 2.0]);
    assert_eq!(chart(&below).shown, Some("columns"));
    assert_eq!(below.notes, ["Some values are below zero, so it is columns and not a pie."]);

    let later = page(vec![with(by_shop("revenue", &[1.0, 2.0]), "as", json!("treemap"))]);
    assert!(later.notes[0].contains("not drawn yet"), "{:?}", later.notes);
}

#[test]
fn averages_are_never_parts_of_a_whole() {
    let mut average = with(by_shop("price", &[5.0, 3.0]), "for", json!("parts"));
    average["answer"]["total"] = json!([4.2]);
    assert_eq!(chart(&page(vec![average])).shown, Some("columns"));
}

#[test]
fn many_bars_are_cut_to_the_largest_and_the_rest() {
    let values: Vec<f64> = (1..=30).map(f64::from).collect();
    let one = page(vec![by_shop("revenue", &values)]);
    let question = chart(&one).question.as_ref().unwrap();
    let top = question.top.as_ref().unwrap();
    assert_eq!((chart(&one).shown, top.count, top.rest), (Some("bars"), 10, true));
    assert!(question.order[0].down);

    // Averages have no rest that they could be added up to, so the title says that these are not all.
    let mut average = by_shop("price", &values);
    average["answer"]["total"] = json!([15.5]);
    let one = page(vec![average]);
    assert!(!chart(&one).question.as_ref().unwrap().top.as_ref().unwrap().rest);
    assert_eq!(chart(&one).title.as_deref(), Some("Price by shop, top 10"));
}

#[test]
fn a_title_that_was_written_is_kept_and_looked_at() {
    let called = |title: &str, question: Value| {
        let one = page(vec![with(question, "title", json!(title)), number("orders", json!(2))]);
        assert!(one.widgets.iter().any(|widget| widget.title.as_deref() == Some(title)));
        one.notes
    };
    let shops = || by_shop("revenue", &[5.0, 3.0]);
    assert!(called("Shops against each other, last 12 weeks", shops()).is_empty());
    assert!(called("Revenue is up 14%", shops())[0].contains("has the number 14"));
    let long = "How much each of the shops took in, week by week and month by month";
    assert!(called(long, shops())[0].contains("fewer words"));

    let mut bikes = shops();
    bikes["question"]["where"] = json!(["Sales[Line] = \"Bikes\""]);
    assert!(called("Bikes by shop", bikes.clone()).is_empty());
    assert!(called("What sells", bikes)[0].contains("may not say so"));

    let values: Vec<f64> = (1..=30).map(f64::from).collect();
    let mut average = by_shop("price", &values);
    average["answer"]["total"] = json!([15.5]);
    assert!(called("The 10 dearest shops", average.clone()).is_empty());
    assert!(called("Every shop", average)[0].contains("shows only 10"));
}

#[test]
fn what_has_no_answer_is_said_and_not_shown() {
    let empty = with(number("lost", json!(null)), "asks", json!("How many left?"));
    let broken =
        json!({ "asks": "Why?", "question": { "metrics": ["x"] }, "problem": "No such metric." });
    let one = page(vec![empty, broken, number("revenue", json!(5))]);
    let why: Vec<_> = one.left_out.iter().map(|one| one.why.as_str()).collect();
    assert_eq!(why, ["The files have nothing for this.", "No such metric."]);
    assert_eq!(one.widgets.len(), 1);

    let error = page(vec![number("average", json!({ "error": "divided_by_zero" }))]);
    assert_eq!(error.notes, ["Average cannot be worked out: it would divide by zero."]);
}

#[test]
fn each_thing_is_there_once() {
    let one = page(vec![by_shop("revenue", &[1.0, 2.0]), by_shop("revenue", &[1.0, 2.0])]);
    assert_eq!((one.widgets.len(), one.left_out.len()), (1, 1));
}

#[test]
fn a_growth_starts_with_the_last_year() {
    let years =
        json!([{ "from": "2025-01-01", "name": "2025" }, { "from": "2026-01-01", "name": "2026" }]);
    let growth = number("growth", json!({ "error": "needs_period" }));
    let one = asked(json!({
        "title": "Shops",
        "questions": [growth],
        "fields": [{ "field": "Calendar[Year]", "count": 2, "values": years }]
    }));
    let filter = one.widgets.iter().find(|widget| widget.kind == "filter").unwrap();
    assert_eq!(filter.set.as_ref().unwrap()["name"], "2026");
    assert!(one.notes.is_empty(), "{:?}", one.notes);
}

#[test]
fn a_condition_that_all_share_becomes_a_filter() {
    let fields = json!([{ "field": "Sales[Shop]", "count": 2, "values": ["Harbor", "Old Mill"] }]);
    let only = |mut question: Value| {
        question["question"]["where"] = json!(["Sales[Shop] = \"Harbor\""]);
        question
    };
    let questions = vec![only(number("revenue", json!(5))), only(number("orders", json!(2)))];
    let one = asked(json!({ "title": "Shops", "questions": questions, "fields": fields }));
    assert_eq!(one.widgets[0].set, Some(json!("Harbor")));
    assert!(
        one.widgets.iter().filter_map(|one| one.question.as_ref()).all(|q| q.filters.is_empty())
    );

    // When only one of them has it, it stays there, and a filter for shops would empty it.
    let questions = vec![only(number("revenue", json!(5))), number("orders", json!(2))];
    let one = asked(json!({ "title": "Shops", "questions": questions, "fields": fields }));
    assert!(one.widgets.iter().all(|widget| widget.kind == "data"));
    assert_eq!(one.widgets[0].title.as_deref(), Some("Revenue, Harbor"));
}

#[test]
fn a_headline_only_has_numbers_that_are_on_the_page() {
    let say = |words: &str| {
        asked(json!({
            "title": "Shops",
            "headline": words,
            "questions": [number("revenue", json!(5)), number("orders", json!(2))]
        }))
    };
    assert_eq!(say("We sold {revenue}.").widgets[0].words.as_deref(), Some("We sold {revenue}."));
    for wrong in ["We made {profit}.", "We sold {revenue"] {
        let one = say(wrong);
        assert!(one.widgets.iter().all(|widget| widget.words.is_none()), "{wrong}");
        assert_eq!(one.notes.len(), 1, "{wrong}");
    }
    assert_eq!(say("We sold 500 today, {revenue}.").notes.len(), 1);
}

#[test]
fn the_answer_opens_the_page_and_each_chart_says_its_own() {
    let own = |says: Value| {
        let shops = with(by_shop("gap", &[5.0, -2.0]), "says", says);
        let mut shops = with(shops, "title", json!("Shops against their target"));
        shops["answer"]["columns"][1]["metric"]["good"] = json!("up");
        asked(json!({
            "title": "Shops",
            "headline": "We are {IF(gap < 0, \"behind\", \"ahead\")}.",
            "summary": "Look at\n{LOWEST(Sales[Shop], gap)}.",
            "questions": [number("revenue", json!(5)), number("orders", json!(2)), shops]
        }))
    };
    let draft = own(json!("{LOWEST(Sales[Shop], gap)} is last."));
    let first = &draft.widgets[0];
    assert_eq!(first.look, Some("answer"));
    assert_eq!(
        first.words.as_deref(),
        Some("We are {IF(gap < 0, \"behind\", \"ahead\")}.\nLook at {LOWEST(Sales[Shop], gap)}.")
    );
    assert_eq!((&first.place["y"], &first.place["w"]), (&json!(0), &json!(48)));
    let last = draft.widgets.last().unwrap();
    assert_eq!(last.words.as_deref(), Some("{LOWEST(Sales[Shop], gap)} is last."));
    // Below nothing it has another color, as somebody said which way is good.
    assert_eq!(last.chart["good"], json!({ "*": "up" }));
    // The line has room of its own.
    let bare = own(Value::Null);
    let height = |draft: &Draft| draft.widgets.last().unwrap().place["h"].as_u64().unwrap();
    assert_eq!(height(&draft), height(&bare) + 2);
    assert_eq!(bare.widgets.last().unwrap().words, None);
}

#[test]
fn columns_with_long_names_get_room_for_them() {
    let beside = |last: &str| {
        let mut one = by_shop("orders", &[6.0, 5.0, 4.0, 3.0, 2.0, 1.0]);
        one["answer"]["rows"][5][0] = json!(last);
        let other = by_shop("refunds", &[2.0, 1.0]);
        let draft = page(vec![number("days", json!(3)), one, other]);
        let own = draft.widgets.iter().find(|widget| widget.id.starts_with("orders")).unwrap();
        (own.shown, own.place["w"].as_u64())
    };
    assert_eq!(beside("Shop 5"), (Some("columns"), Some(16)));
    assert_eq!(beside("Interview"), (Some("columns"), Some(36)));
}

#[test]
fn a_number_that_a_table_has_as_its_total_is_left_out() {
    let table = || with(by_shop("orders", &[5.0, 3.0, 2.0]), "for", json!("exact"));
    let numbers = |one: Value| {
        let draft = page(vec![one, table()]);
        let shown = draft.widgets.iter().filter(|widget| widget.shown == Some("number")).count();
        (shown, draft.left_out)
    };
    let (shown, left_out) = numbers(number("orders", json!(10)));
    assert_eq!(shown, 0);
    assert!(left_out[0].why.contains("Orders is the total of a table"), "{left_out:?}");

    // Another number, other rows, one that the person named, and one with a target.
    let mut north = number("orders", json!(4));
    north["question"]["where"] = json!(["Sales[Region] = \"North\""]);
    let mut target = with(number("orders", json!(10)), "for", json!("target"));
    target["question"]["metrics"] = json!(["orders", "goal"]);
    target["answer"] = json!({
        "columns": [{ "metric": { "name": "orders" } }, { "metric": { "name": "goal" } }],
        "rows": [[10, 12]], "total": [10, 12]
    });
    let named = with(number("orders", json!(10)), "as", json!("number"));
    for kept in [number("refunds", json!(1)), north, named, target] {
        let (shown, left_out) = numbers(kept);
        assert_eq!((shown, left_out.len()), (1, 0));
    }
}

#[test]
fn every_mix_of_questions_makes_a_tidy_page() {
    // All pages of up to 9 numbers and 11 charts, with charts of many sizes.
    let sizes = [2, 5, 9, 30, 3, 14, 1];
    let aims = [None, Some("parts"), Some("exact"), Some("steps"), None, Some("stages")];
    for numbers in 0..10 {
        for charts in 0..12 {
            for turn in 0..sizes.len() {
                let mut all: Vec<Value> =
                    (0..numbers).map(|n| number(&format!("n{n}"), json!(n))).collect();
                for n in 0..charts {
                    let count = sizes[(n + turn) % sizes.len()];
                    let values: Vec<f64> = (0..count).map(|value| f64::from(value) + 1.0).collect();
                    let mut one = by_shop(&format!("c{n}"), &values);
                    if let Some(aim) = aims[(n * 2 + turn) % aims.len()] {
                        one["for"] = json!(aim);
                    }
                    all.push(one);
                }
                let one = page(all);
                let data = one.widgets.iter().filter(|widget| widget.kind == "data").count();
                assert_eq!(data, numbers + charts, "nothing is lost");
            }
        }
    }
}

#[test]
fn a_target_ends_with_the_data() {
    let mut question = number("revenue", json!(5));
    question["for"] = json!("target");
    question["question"]["metrics"] = json!(["revenue", "target"]);
    question["answer"]["columns"] =
        json!([{ "metric": { "name": "revenue" } }, { "metric": { "name": "target" } }]);
    question["answer"]["rows"] = json!([[5, 12]]);
    let until = |target: &str| {
        asked(json!({
            "title": "Shops",
            "questions": [question],
            "lastDay": { "revenue": "2026-06-28", "target": target }
        }))
    };
    let filters = |draft: &Draft| chart(draft).question.as_ref().unwrap().filters.clone();
    let longer = until("2026-12-01");
    assert_eq!(filters(&longer), ["Calendar[Date] <= 2026-06-28"]);
    assert_eq!(longer.notes.len(), 1);

    let same = until("2026-06-01");
    assert!(filters(&same).is_empty() && same.notes.is_empty());
}

/// Each of `names` once, with a value of its own and one that says more of it.
fn listed(names: usize, more: usize) -> Value {
    let rows: Vec<Value> = (0..names)
        .map(|n| json!([format!("Pupil {n:02}"), format!("Class {}", n % more), n + 1]))
        .collect();
    json!({
        "asks": "Who?", "question": { "metrics": ["score"], "by": ["Pupils[Pupil]", "Pupils[Class]"] },
        "fields": ["Pupils[Pupil]", "Pupils[Class]"],
        "answer": {
            "columns": [
                { "field": { "name": "Pupils[Pupil]" } }, { "field": { "name": "Pupils[Class]" } },
                { "metric": { "name": "score", "label": "Score" } }
            ],
            "rows": rows
        }
    })
}

#[test]
fn only_what_the_page_is_divided_by_becomes_a_filter() {
    let mut one = by_shop("revenue", &[3.0, 2.0, 1.0]);
    let shop = one["question"]["by"][0].as_str().unwrap().to_string();
    one["fields"] =
        json!([shop, "Sales[Written by]", "Shops[Region]", "Calendar[Year]", "Calendar[Month]"]);
    let year = |n: u32| json!({ "name": n.to_string(), "from": format!("{n}-01-01") });
    let request = json!({
        "title": "Shops", "questions": [one],
        "fields": [
            { "field": shop, "count": 3, "values": ["A", "B", "C"] },
            { "field": "Sales[Written by]", "count": 3, "values": ["Jo", "Kim", "Lee"] },
            { "field": "Shops[Region]", "count": 2, "values": ["North", "South"], "sorts": true },
            { "field": "Calendar[Year]", "count": 2, "values": [year(2025), year(2026)] }
        ]
    });
    let fields = |request: &Value| -> Vec<String> {
        asked(request.clone()).widgets.into_iter().filter_map(|widget| widget.field).collect()
    };
    assert_eq!(fields(&request), [shop.as_str(), "Shops[Region]"]);

    // One field that only sorts the shops is enough, and none when somebody said by what they filter.
    let mut two = request.clone();
    two["questions"][0]["fields"].as_array_mut().unwrap().push(json!("Shops[Owner]"));
    let owners = json!({ "field": "Shops[Owner]", "count": 3, "values": ["Jo", "Kim", "Lee"], "sorts": true });
    two["fields"].as_array_mut().unwrap().push(owners);
    assert_eq!(fields(&two), [shop.as_str(), "Shops[Region]"]);
    two["filters"] = json!([shop]);
    assert_eq!(fields(&two), [shop.as_str()]);
    two["filters"] = json!([]);
    two["noFilters"] = json!(["*"]);
    assert!(fields(&two).is_empty());
}

#[test]
fn long_lists_stand_side_by_side_and_leave_room_for_the_rest() {
    let mut between = by_shop("revenue", &[3.0, 2.0, 1.0]);
    between["title"] = "Between".into();
    let (mut one, mut two) = (listed(30, 4), listed(20, 3));
    (one["for"], two["for"]) = ("exact".into(), "exact".into());
    two["question"]["where"] = json!(["Pupils[Mock] = \"Sat\""]);
    let draft = page(vec![one, between, two]);
    let places: Vec<(&str, u64, u64)> = draft
        .widgets
        .iter()
        .filter(|widget| widget.kind == "data")
        .map(|widget| {
            let of = |key: &str| widget.place[key].as_u64().unwrap();
            (widget.shown.unwrap(), of("w"), of("h"))
        })
        .collect();
    assert_eq!(places[..2], [("table", 24, 28), ("table", 24, 28)], "{places:?}");
    assert_eq!(places[2].1, 48);
}

#[test]
fn a_table_is_as_high_as_its_rows_and_in_the_order_that_was_asked_for() {
    let table = |question: Value| {
        let draft = page(vec![with(question, "as", json!("table"))]);
        (chart(&draft).clone(), draft.notes)
    };
    let high = |widget: &Widget| widget.place["h"].as_u64().unwrap() * 16;
    let (three, _) = table(with(listed(3, 1), "total", json!(true)));
    assert!(three.question.as_ref().unwrap().total, "{three:?}");
    // 94 pixels for the title, the names and the edges, and 30 for each row and the total.
    assert!((94 + 4 * 30..94 + 5 * 30).contains(&high(&three)), "{three:?}");
    let (none, _) = table(with(by_shop("revenue", &[4.0, 3.0, 2.0]), "total", json!(false)));
    assert!(!none.question.unwrap().total);

    let mut by_class = listed(6, 2);
    by_class["question"]["order"] = json!([{ "by": "Pupils[Class]" }, { "by": "Pupils[Pupil]" }]);
    let (own, notes) = table(by_class.clone());
    let question = own.question.unwrap();
    assert_eq!(question.by, [json!("Pupils[Class]"), json!("Pupils[Pupil]")]);
    assert_eq!(own.fields["category"], json!(["Pupils[Class]", "Pupils[Pupil]"]));
    assert!(notes.is_empty(), "{notes:?}");
    by_class["question"]["order"] =
        json!([{ "by": "Pupils[Class]" }, { "by": "score", "down": true }]);
    let (own, notes) = table(by_class);
    assert_eq!(own.question.unwrap().order.len(), 1);
    assert!(notes[0].contains("not of score as well"), "{notes:?}");
}

#[test]
fn several_numbers_have_the_question_as_their_title() {
    let titled = |asks: &str| {
        let mut one = with(by_shop("orders", &[5.0, 3.0]), "asks", json!(asks));
        one["question"]["metrics"] = json!(["orders", "refunds", "returns"]);
        let column = |name: &str| json!({ "metric": { "name": name } });
        let columns = one["answer"]["columns"].as_array_mut().unwrap();
        columns.extend([column("refunds"), column("returns")]);
        one["answer"]["rows"] = json!([["Harbor", 5, 1, 2], ["Mill", 3, 1, 1]]);
        one["answer"]["total"] = json!([8, 2, 3]);
        chart(&page(vec![one])).title.clone().unwrap()
    };
    assert_eq!(titled("which shop has the most trouble?"), "Which shop has the most trouble?");
    // It has to say what the rows are, and no number that can become wrong.
    for other in ["What are the exact numbers?", "Which shop has more than 5 orders?"] {
        assert_eq!(titled(other), "Orders, refunds and returns by shop");
    }
}

#[test]
fn stages_stay_in_their_order_in_every_chart() {
    let by_stage = |chart: &str| {
        let mut one = with(by_shop("people", &[2.0, 9.0, 4.0]), "as", json!(chart));
        one["question"]["by"] = json!(["Sales[Shop]", "Sales[Stage]"]);
        one["answer"]["columns"] = json!([
            { "field": { "name": "Sales[Shop]" } }, { "field": { "name": "Sales[Stage]" } },
            { "metric": { "name": "people" } }
        ]);
        one["answer"]["rows"] =
            json!([["Harbor", "Offer", 2], ["Mill", "Applied", 9], ["Mill", "Offer", 4]]);
        one["answer"]["total"] = json!([15]);
        one
    };
    for id in ["stacked", "stacked-share", "cross-tab", "heat-table"] {
        let order = |ordered: Value| {
            let request =
                json!({ "title": "Jobs", "questions": [by_stage(id)], "ordered": ordered });
            let draft = asked(request);
            assert_eq!(chart(&draft).shown, Some(id));
            chart(&draft).question.clone().unwrap().order.len()
        };
        assert_eq!((order(json!(["Sales[Stage]"])), order(json!([]))), (0, 1), "{id}");
    }
}

#[test]
fn a_question_with_limits_is_a_table_that_has_them() {
    let rules = json!(["Revenue below 4 danger"]);
    let limited = |question: Value| with(question, "limits", rules.clone());
    let one = page(vec![limited(by_shop("revenue", &[5.0, 3.0]))]);
    assert_eq!(chart(&one).shown, Some("table"));
    assert_eq!(chart(&one).chart["shade"], json!({ "by": "rules", "rules": rules }));
    assert!(one.notes.is_empty(), "{:?}", one.notes);

    // Nothing else can have them, and that is said.
    let bars = with(limited(by_shop("revenue", &[5.0, 3.0])), "as", json!("bars"));
    for other in [bars, limited(number("revenue", json!(3)))] {
        let one = page(vec![other]);
        assert!(!chart(&one).chart.contains_key("shade"));
        assert!(one.notes[0].contains("only a table has colors"), "{:?}", one.notes);
    }

    // The same table twice is there once, with the limits of either.
    let plain = with(by_shop("revenue", &[5.0, 3.0]), "for", json!("exact"));
    let one = page(vec![plain, limited(by_shop("revenue", &[5.0, 3.0]))]);
    assert_eq!(chart(&one).chart["shade"]["rules"], rules);
}

#[test]
fn a_date_in_the_headline_is_no_number_that_should_follow_the_data() {
    let notes = |headline: &str| {
        let questions = [number("orders", json!(2))];
        asked(json!({ "title": "Shops", "headline": headline, "questions": questions })).notes
    };
    assert!(notes("There were {orders} orders since 12 May 2026.").is_empty());
    assert!(notes("There were {orders} orders, and 12 came late.")[0].contains("says 12"));
}

#[test]
fn all_shops_are_there_as_long_as_they_fit() {
    let values: Vec<f64> = (1..=14).map(f64::from).collect();
    assert_eq!(chart(&page(vec![by_shop("rate", &values)])).question.as_ref().unwrap().top, None);
    let mut asked_for = by_shop("rate", &values);
    let field = asked_for["question"]["by"][0].clone();
    asked_for["question"]["top"] = json!({ "field": field, "count": 20, "by": "rate" });
    assert_eq!(chart(&page(vec![asked_for])).question.as_ref().unwrap().top, None);
}

#[test]
fn shares_that_cannot_be_shown_are_said() {
    let mut one = by_shop("rate", &[0.5, -0.4, 0.3]);
    one["for"] = "parts".into();
    let draft = page(vec![one]);
    assert!(draft.notes.iter().any(|note| note.contains("asks for shares")), "{:?}", draft.notes);
}

#[test]
fn a_table_of_scenarios_has_room_for_the_one_that_somebody_tries() {
    let high = |name: &str| {
        let mut one = by_shop("revenue", &[6.0, 5.0, 4.0, 3.0, 2.0, 1.0]);
        one["for"] = "exact".into();
        let text = one.to_string().replace("Sales[Shop]", name);
        let draft = page(vec![serde_json::from_str(&text).unwrap()]);
        chart(&draft).place["h"].as_u64().unwrap()
    };
    // Six scenarios have no total, and are as high as six shops with one.
    assert_eq!(high("Inputs[Scenario]"), high("Sales[Shop]"));
}

#[test]
fn numbers_in_ranges_are_a_histogram() {
    let drafted = |ranges: bool| {
        let own = if ranges { json!({ "width": 50 }) } else { Value::Null };
        let rows: Vec<Value> = (0..20)
            .map(|n| {
                let range = json!({ "least": n * 50, "below": n * 50 + 50 });
                json!([if ranges { range } else { json!(n) }, 30 - n])
            })
            .collect();
        let mut name = json!({ "name": "Sales[Amount]" });
        if ranges {
            name["ranges"] = own;
        }
        let by = json!({ "field": "Sales[Amount]", "ranges": "auto" });
        let draft = page(vec![json!({
            "asks": "How large are the orders?",
            "as": if ranges { Value::Null } else { "histogram".into() },
            "question": { "metrics": ["orders"], "by": [if ranges { by } else { "Sales[Amount]".into() }] },
            "fields": ["Sales[Amount]"],
            "answer": { "columns": [{ "field": name }, { "metric": { "name": "orders" } }], "rows": rows, "total": [410] }
        })]);
        (chart(&draft).clone(), draft.notes)
    };
    let (own, notes) = drafted(true);
    assert_eq!(own.shown, Some("histogram"), "{notes:?}");
    // The lowest range first, and not the largest bar.
    assert!(own.question.unwrap().order.is_empty());
    let (_, notes) = drafted(false);
    assert!(notes[0].contains("goes by a number"), "{notes:?}");
}

#[test]
fn stacks_in_groups_take_three_fields_and_only_so_many_bars() {
    let groups = |shops: usize| {
        let rows: Vec<Value> = (0..shops * 2)
            .map(|n| json!([format!("Region {}", n / 6), format!("Shop {}", n / 2), n % 2, n + 1]))
            .collect();
        let draft = page(vec![json!({
            "asks": "What does each shop sell?",
            "as": "stacks-in-groups",
            "question": { "metrics": ["revenue"], "by": ["Sales[Region]", "Sales[Shop]", "Sales[Kind]"] },
            "fields": ["Sales[Region]", "Sales[Shop]", "Sales[Kind]"],
            "answer": {
                "columns": [
                    { "field": { "name": "Sales[Region]" } }, { "field": { "name": "Sales[Shop]" } },
                    { "field": { "name": "Sales[Kind]" } }, { "metric": { "name": "revenue" } }
                ],
                "rows": rows,
                "total": [shops * (shops * 2 + 1)]
            }
        })]);
        (chart(&draft).clone(), draft.notes)
    };
    let (few, notes) = groups(12);
    assert_eq!(few.shown, Some("stacks-in-groups"), "{notes:?}");
    assert_eq!(few.fields["group"], json!(["Sales[Shop]"]));
    assert_eq!(few.fields["series"], json!(["Sales[Kind]"]));
    let (many, notes) = groups(60);
    assert_eq!(many.shown, Some("table"));
    assert!(notes[0].contains("more than 40 bars"), "{notes:?}");
}

#[test]
fn a_condition_about_each_customer_is_said_and_leaves_the_filter_there() {
    let fields = json!([{ "field": "Sales[Shop]", "count": 2, "values": ["Harbor", "Old Mill"] }]);
    let mut own = number("revenue", json!(5));
    own["question"]["where"] = json!(["orders > 1 BY Sales[Shop]"]);
    let one = asked(json!({
        "title": "Shops",
        "questions": [own, by_shop("orders", &[3.0, 2.0])],
        "fields": fields,
    }));
    let titles: Vec<_> = one.widgets.iter().filter_map(|one| one.title.as_deref()).collect();
    assert!(titles.contains(&"Revenue, each shop with orders above 1"), "{titles:?}");
    assert!(one.widgets.iter().any(|one| one.kind == "filter"), "{titles:?}");
}
