//! What goes into the file, what does not, and what is said about it.

use canvas_metrics::{Code, Engine, Question};
use dash_totals::{Column, Dashboard, Kept, Personal, Report, WarningCode, keep, offer};
use serde_json::{Value, json};

/// A made-up company with 1,200 orders of 40 customers in 6 shops.
fn company() -> Value {
    let n = 1200;
    let values = |f: &dyn Fn(usize) -> Value| (0..n).map(f).collect::<Vec<_>>();
    let shops = ["Old Mill", "Harbor", "Station", "Market", "Bridge", "Garden"];
    json!({
        "model": {
            "metrics": [
                metric("revenue", "SUM(Orders[Amount])"),
                metric("orders", "COUNT(Orders)"),
                metric("large", "COUNT(Orders WHERE Orders[Amount] > 900)"),
                metric("middle", "MEDIAN(Orders[Amount])"),
                metric("customers", "COUNTUNIQUE(Orders[Customer])"),
            ],
            "links": [{ "from": ["Orders[Shop]"], "to": ["Shops[Code]"] }],
        },
        "levels": [["Shops[Region]", "Shops[Shop]"]],
        "tables": [
            { "name": "Orders", "columns": [
                { "name": "Day", "kind": "date", "values": values(&|i| {
                    json!(format!("2026-{:02}-{:02}", i % 12 + 1, i % 28 + 1))
                }) },
                { "name": "Shop", "kind": "text", "values": values(&|i| json!(format!("S{}", i * 7 % 6))) },
                { "name": "Customer", "kind": "text", "values": values(&|i| json!(format!("Person {}", i * 13 % 40))) },
                { "name": "Contact", "kind": "text", "values": values(&|i| json!(format!("p{i}@mail.example"))) },
                { "name": "Amount", "kind": "number", "values": values(&|i| json!((i * 7919 % 100_000) as f64 / 100.0)) },
            ] },
            { "name": "Shops", "columns": [
                { "name": "Code", "kind": "text", "values": (0..6).map(|i| format!("S{i}")).collect::<Vec<_>>() },
                { "name": "Shop", "kind": "text", "values": shops },
                { "name": "Region", "kind": "text", "values": ["North", "North", "South", "South", "West", "West"] },
            ] },
        ],
    })
}

fn metric(name: &str, is: &str) -> Value {
    json!({ "name": name, "is": canvas_metrics::read_formula(is).unwrap() })
}

fn with(askers: Value, rows: Value) -> Dashboard {
    let mut company = company();
    company["pages"] = json!([{ "id": "page", "askers": askers }]);
    company["rows"] = rows;
    serde_json::from_value(company).unwrap()
}

fn kept(askers: Value) -> Kept {
    keep(&with(askers, json!([]))).unwrap()
}

/// Whether the bytes that go into the file have this text anywhere.
fn has(kept: &Kept, text: &str) -> bool {
    let pages = kept.pages.iter().map(|page| page.plain());
    let mut all = pages.chain(kept.rows.iter().map(|rows| rows.plain()));
    all.any(|bytes| bytes.windows(text.len()).any(|part| part == text.as_bytes()))
}

fn says(report: &Report, code: WarningCode) -> Vec<&str> {
    let own = report.warnings.iter().filter(|one| one.code == code);
    own.map(|one| &one.message[..]).collect()
}

fn question(of: Value) -> Question {
    serde_json::from_value(of).unwrap()
}

#[test]
fn only_what_the_page_asks_for_is_in_the_file() {
    let kept = kept(json!([
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] }, "still": true },
        { "id": "b", "question": { "metrics": ["large"], "by": ["Calendar[Month]"] } },
    ]));
    for there in ["North", "South", "West"] {
        assert!(has(&kept, there), "{there}");
    }
    // The bars of regions open into nothing here, so no shop is named, nor its code, nor a person.
    for text in ["Harbor", "\"S1\"", "Person", "mail.example", "Customer", "Contact"] {
        assert!(!has(&kept, text), "{text}");
    }
    let page = &kept.report.pages[0];
    let orders = page.tables.iter().find(|one| one.table == "Orders").unwrap();
    assert_eq!(orders.rows, 1200);
    assert!(orders.totals < 300, "{orders:?}");
    let columns: Vec<_> = orders.columns.iter().map(|one| (&one.name[..], one.is)).collect();
    assert_eq!(
        columns,
        [
            ("Day", Column::Values),
            ("Orders[Amount] > 900", Column::Condition),
            ("SUM(Orders[Amount])", Column::Total),
            ("COUNT(Orders)", Column::Total),
        ]
    );
    let shops = page.tables.iter().find(|one| one.table == "Shops").unwrap();
    assert!(shops.names_only && shops.totals == 3);
}

#[test]
fn a_bar_that_opens_brings_its_shops() {
    let mut kept = kept(json!([
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } },
    ]));
    assert!(has(&kept, "Harbor") && !has(&kept, "\"S1\""));
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let ask = question(json!({ "metrics": ["revenue"], "by": ["Shops[Region]", "Shops[Shop]"] }));
    assert_eq!(page.ask(&ask).unwrap()["rows"].as_array().unwrap().len(), 6);
    kept.pages.clear();
}

#[test]
fn what_is_not_there_is_refused() {
    let kept = kept(json!([
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } },
        { "id": "b", "question": { "metrics": ["middle"] }, "still": true },
    ]));
    let page = &mut kept.pages[0].open(&[]).unwrap();
    for (ask, message) in [
        (
            json!({ "metrics": ["revenue"], "by": ["Orders[Customer]"] }),
            "This file has only totals, and dividing by Orders[Customer] needs the rows.",
        ),
        (
            json!({ "metrics": ["revenue"], "where": ["Orders[Amount] > 5"] }),
            "This file has only totals, and a filter on Orders[Amount] needs the rows.",
        ),
        (
            json!({ "metrics": ["middle"], "where": ["Orders[Shop] = \"S1\""] }),
            "This file has only totals, and this combination needs the rows.",
        ),
        (
            json!({ "metrics": [{ "name": "own", "is": "SUM(Orders[Amount] * 2)" }] }),
            "This file has only totals, and SUM(Orders[Amount] * 2) needs the rows.",
        ),
    ] {
        let problem = page.ask(&question(ask.clone())).unwrap_err();
        assert_eq!((problem.code, &problem.message[..]), (Code::NoData, message), "{ask}");
    }
}

#[test]
fn medians_have_their_saved_answers() {
    let dashboard = with(
        json!([
            { "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } },
            { "id": "b", "question": { "metrics": ["middle", "customers"] }, "still": true },
        ]),
        json!([]),
    );
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = Engine::new();
    engine.set_model(dashboard.model.clone()).unwrap();
    for table in &dashboard.tables {
        engine.set_table(table.clone()).unwrap();
    }
    for filters in [
        json!([]),
        json!([{ "field": "Shops[Region]", "is": ["North"] }]),
        json!([{ "field": "Shops[Region]", "is": ["West"] }, { "field": "Shops[Shop]", "is": ["Garden"] }]),
    ] {
        let ask = question(json!({ "metrics": ["middle", "customers"], "where": filters }));
        let known = serde_json::to_value(engine.ask(&ask).unwrap()).unwrap();
        assert_eq!(page.ask(&ask).unwrap(), known, "{filters}");
    }
    let widget = &kept.report.pages[0].widgets[0];
    assert_eq!((&widget.id[..], widget.not.len()), ("b", 0));
    assert!(widget.answers >= 10, "{widget:?}");
    assert!(!has(&kept, "Person"));
}

#[test]
fn a_median_says_what_it_cannot_follow() {
    let kept = kept(json!([
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Orders[Contact]"] } },
        { "id": "b", "question": { "metrics": ["middle"] }, "still": true },
    ]));
    let own = says(&kept.report, WarningCode::CannotFollow);
    assert_eq!(
        own,
        ["In the file it does not follow Orders[Contact], because that needs the rows."]
    );
    let page = &mut kept.pages[0].open(&[]).unwrap();
    assert_eq!(page.describe("middle").unwrap()["fields"], json!([]));
}

#[test]
fn small_totals_and_people_are_pointed_out() {
    let by_customer = kept(json!([
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Orders[Customer]", "Calendar[Date]"] } },
    ]));
    let orders = &by_customer.report.pages[0].tables[0];
    assert!(orders.small > 0 && !orders.as_rows, "{orders:?}");
    let own = says(&by_customer.report, WarningCode::Personal);
    assert_eq!(own, ["Customer looks like codes of people."]);
    let small = says(&by_customer.report, WarningCode::Small);
    assert!(small[0].contains("totals of Orders stand for fewer than five rows"), "{small:?}");

    let by_contact = kept(json!([
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Orders[Contact]"] } },
    ]));
    assert!(by_contact.report.pages[0].tables[0].as_rows);
    assert_eq!(
        says(&by_contact.report, WarningCode::Personal),
        ["Contact looks like email addresses."]
    );
    assert_eq!(says(&by_contact.report, WarningCode::AsRows).len(), 1);

    let calm = kept(
        json!([{ "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } }]),
    );
    assert_eq!(calm.report.warnings, []);
}

#[test]
fn a_median_names_people_too() {
    let kept = kept(json!([
        { "id": "a", "question": { "metrics": ["middle"], "by": ["Orders[Customer]"] } },
    ]));
    assert!(has(&kept, "Person 7"));
    assert_eq!(says(&kept.report, WarningCode::Personal), ["Customer looks like codes of people."]);
}

#[test]
fn rows_go_in_only_when_ticked() {
    let askers = json!([{ "id": "a", "question": { "metrics": ["revenue", "middle"], "by": ["Shops[Region]"] } }]);
    let ticked = json!([{ "table": "orders", "columns": ["Orders[Day]", "Shops[Shop]", "Orders[Contact]"] }]);
    let kept = keep(&with(askers.clone(), ticked)).unwrap();
    assert!(has(&kept, "p17@mail.example") && !has(&kept, "Person"));
    let own = &kept.report.rows[0];
    assert_eq!((&own.table[..], own.rows), ("Orders", 1200));
    assert!(own.bytes > 1000 && own.bytes <= kept.report.bytes);
    assert_eq!(own.columns[2].personal, Some(Personal::Email));

    let page = &mut kept.pages[0].open(&kept.rows).unwrap();
    assert_eq!(page.tables_with_rows(), ["Orders"]);
    let north = json!([{ "field": "Shops[Region]", "is": ["North"] }]);
    for metric in ["revenue", "middle"] {
        let ask = json!({ "metric": metric, "where": north, "limit": 2 });
        let rows = page.behind(&serde_json::from_value(ask).unwrap()).unwrap();
        assert_eq!((rows.count, rows.rows.len(), &rows.table[..]), (400, 2, "Orders"));
        assert_eq!(rows.fields, ["Orders[Day]", "Shops[Shop]", "Orders[Contact]"]);
    }

    let without = keep(&with(askers, json!([]))).unwrap();
    assert!(!has(&without, "mail.example"));
    let page = &mut without.pages[0].open(&without.rows).unwrap();
    assert!(page.tables_with_rows().is_empty());
    let ask = serde_json::from_value(json!({ "metric": "revenue" })).unwrap();
    assert_eq!(page.behind(&ask).unwrap_err().message, "This file has only totals, and no rows.");
}

#[test]
fn what_can_be_ticked_has_its_size() {
    let all = offer(&with(json!([]), json!([]))).unwrap();
    assert_eq!(all.iter().map(|one| one.rows).collect::<Vec<_>>(), [1200, 6]);
    let contact = all[0].columns.iter().find(|one| one.name == "Contact").unwrap();
    assert_eq!(contact.personal, Some(Personal::Email));
    assert!(all[0].columns.iter().all(|one| one.bytes > 0));
}

#[test]
fn an_error_in_a_row_stays_an_error() {
    let mut dashboard = company();
    dashboard["tables"][0]["columns"][4]["values"][3] = json!({ "error": "bad_value" });
    dashboard["pages"] = json!([{ "id": "page", "askers": [
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } },
        { "id": "b", "question": { "metrics": ["large"] } },
    ] }]);
    let dashboard: Dashboard = serde_json::from_value(dashboard).unwrap();
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = Engine::new();
    engine.set_model(dashboard.model.clone()).unwrap();
    for table in &dashboard.tables {
        engine.set_table(table.clone()).unwrap();
    }
    for asker in &dashboard.pages[0].askers {
        let known = serde_json::to_value(engine.ask(&asker.question).unwrap()).unwrap();
        assert_eq!(page.ask(&asker.question).unwrap()["rows"], known["rows"], "{}", asker.id);
    }
    assert!(kept.report.pages[0].widgets.is_empty(), "{:?}", kept.report.pages[0].widgets);
}

#[test]
fn pages_without_data_and_broken_questions() {
    let kept = kept(json!([
        { "id": "a", "question": { "metrics": ["nothing"] } },
        { "id": "b", "question": { "metrics": [{ "name": "x", "is": "SUM(" }] } },
        { "id": "c", "question": { "metrics": ["orders"] } },
    ]));
    let ids: Vec<_> = kept.report.pages[0].widgets.iter().map(|one| &one.id[..]).collect();
    assert_eq!(ids, ["a", "b"]);
    let page = &mut kept.pages[0].open(&[]).unwrap();
    assert_eq!(
        page.ask(&question(json!({ "metrics": ["nothing"] }))).unwrap_err().code,
        Code::UnknownName
    );
    assert_eq!(
        page.ask(&question(json!({ "metrics": ["orders"] }))).unwrap()["rows"],
        json!([[1200]])
    );
    let empty =
        keep(&Dashboard { pages: vec![Default::default()], ..Dashboard::default() }).unwrap();
    assert!(empty.pages[0].open(&[]).is_ok());
}

#[test]
fn a_file_that_was_cut_off_is_no_panic() {
    let kept = kept(
        json!([{ "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } }]),
    );
    let whole = kept.pages[0].plain();
    for length in 0..whole.len() {
        assert!(dash_totals::Totals::open(&whole[..length], &[]).is_err(), "{length}");
    }
}

/// Sixty people who applied, some of whom got further, and what each cost.
fn hiring(askers: Value) -> Dashboard {
    let values = |f: &dyn Fn(usize) -> Value| (0..60).map(f).collect::<Vec<_>>();
    let reached = ["Applied", "Interview", "Offer", "Hired", "Withdrew"];
    serde_json::from_value(json!({
        "model": {
            "currency": "EUR",
            "tables": [{ "name": "People", "date": "People[Day]" }],
            "metrics": [
                metric("got there", "COUNT(People) REACHING People[Reached]"),
                metric("waiting", "COUNT(People) OPEN UNTIL People[Closed]"),
                metric("people", "COUNT(People)"),
                { "name": "cost", "is": metric("cost", "SUM(People[Cost])")["is"], "format": { "kind": "currency" } },
                metric("middle", "MEDIAN(People[Cost])"),
            ],
            "stages": [
                { "field": "People[Reached]", "values": ["Applied", "Interview", "Offer", "Hired"] },
                { "field": "People[Secret]", "values": ["Hidden one", "Hidden two"] },
            ],
        },
        "tables": [{ "name": "People", "columns": [
            { "name": "Day", "kind": "date", "values": values(&|i| json!(format!("2026-{:02}-{:02}", i % 6 + 1, i % 28 + 1))) },
            { "name": "Closed", "kind": "date", "values": values(&|i| {
                if i % 4 == 0 { Value::Null } else { json!(format!("2026-{:02}-{:02}", i % 6 + 2, i % 28 + 1)) }
            }) },
            { "name": "Reached", "kind": "text", "values": values(&|i| json!(reached[i * 7 % 5])) },
            { "name": "Team", "kind": "text", "values": values(&|i| json!(["Red", "Blue", "Green"][i % 3])) },
            { "name": "Secret", "kind": "text", "values": values(&|_| json!("Hidden one")) },
            { "name": "Cost", "kind": "number", "values": values(&|i| json!(i * 37 % 101)) },
        ] }],
        "pages": [{ "id": "page", "askers": askers }],
    }))
    .unwrap()
}

fn engine_of(dashboard: &Dashboard) -> Engine {
    let mut engine = Engine::new();
    engine.set_model(dashboard.model.clone()).unwrap();
    for table in &dashboard.tables {
        engine.set_table(table.clone()).unwrap();
    }
    engine
}

/// Asks the file and the rows, which have to agree.
fn both(page: &mut dash_totals::Totals, engine: &mut Engine, ask: &Value) -> Value {
    let ask = question(ask.clone());
    let known = serde_json::to_value(engine.ask(&ask).unwrap()).unwrap();
    let found = page.ask(&ask).unwrap_or_else(|problem| panic!("{ask:?}: {problem:?}"));
    for part in ["rows", "total", "columns", "notes"] {
        assert_eq!(found[part], known[part], "{part} of {ask:?}");
    }
    found
}

#[test]
fn stages_open_rows_and_the_currency_are_as_with_the_rows() {
    let questions = [
        json!({ "metrics": ["got there"], "by": ["People[Reached]"] }),
        json!({ "metrics": ["waiting"], "by": ["Calendar[Month]"] }),
        json!({ "metrics": ["cost"], "by": ["People[Team]"] }),
        json!({ "metrics": ["people"], "by": ["People[Reached]"] }),
        json!({ "metrics": ["middle"], "by": ["People[Reached]"] }),
    ];
    let askers = questions.iter().enumerate();
    let askers = askers.map(|(i, own)| json!({ "id": format!("w{i}"), "question": own }));
    let dashboard = hiring(askers.collect());
    let kept = keep(&dashboard).unwrap();
    assert!(!has(&kept, "Hidden"));
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = engine_of(&dashboard);
    for ask in &questions {
        both(page, &mut engine, ask);
        // A click on another widget.
        for picked in [json!(["Red"]), json!(["Blue"])] {
            let mut ask = ask.clone();
            ask["where"] = json!([{ "field": "People[Team]", "is": picked }]);
            both(page, &mut engine, &ask);
        }
        let mut ask = ask.clone();
        ask["order"] = json!([{ "by": ask["by"][0], "down": true }]);
        both(page, &mut engine, &ask);
    }
    let found = both(page, &mut engine, &questions[0]);
    let names = found["rows"].as_array().unwrap().iter().map(|row| row[0].clone());
    let names: Vec<_> = names.take(4).collect();
    assert_eq!(names, ["Applied", "Interview", "Offer", "Hired"]);
    let found = both(page, &mut engine, &questions[2]);
    assert_eq!(found["columns"][1]["metric"]["currency"], "EUR", "{}", found["columns"]);
}

#[test]
fn a_funnel_is_not_added_up_from_totals() {
    let dashboard = hiring(json!([
        { "id": "a", "question": { "metrics": ["got there"], "by": ["People[Reached]"] }, "still": true },
        { "id": "b", "question": { "metrics": ["waiting"], "by": ["Calendar[Month]"] }, "still": true },
        { "id": "c", "question": { "metrics": ["people"], "by": ["People[Team]"] }, "still": true },
    ]));
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    for metric in ["got there", "waiting"] {
        let ask = question(json!({ "metrics": [metric], "by": ["People[Team]"] }));
        assert_eq!(page.ask(&ask).unwrap_err().code, Code::NoData, "{metric}");
    }
}

#[test]
fn a_wrong_number_among_words_leaves_the_others_alone() {
    let dashboard = hiring(json!([
        { "id": "words", "question": { "metrics": ["people"] }, "still": true },
        { "id": "words", "question": { "metrics": [{ "name": "luck", "is": "luck" }] }, "still": true },
    ]));
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    page.ask(&question(json!({ "metrics": ["people"] }))).unwrap();
    let wrong = question(json!({ "metrics": [{ "name": "luck", "is": "luck" }] }));
    assert!(page.ask(&wrong).unwrap_err().message.contains("luck"));
}

/// Two hundred tickets, with fields that the model works out, and who was on duty on which day of the week.
fn desk(askers: Value, rows: Value) -> Dashboard {
    let model = canvas_metrics::Model::read(
        r#"
        table Tickets from tickets.csv date:Opened
        Tickets[Days open] = Tickets[Closed] - Tickets[Opened]
        Tickets[How long] = IF(Tickets[Days open] <= 7, "To a week", IF(Tickets[Days open] <= 20, "8 to 20 days", IF(Tickets[Days open] <= 900, "Longer", "For years")))
        Tickets[Hour] = HOUR(Tickets[Came in])
        Tickets[Asked by] = Tickets[Customer]
        Tickets[Label] = IFBLANK(Tickets[Asked by], "Nobody")
        Tickets[Weekday] = Calendar[Weekday]
        Tickets[Broken] = HOUR(Tickets[Missing])
        Tickets[Never] = IF(Tickets[Days open] > 5000, "Very long")
        link Tickets[Team], Calendar[Weekday] -> Duty[Team], Duty[Day]
        tickets = COUNT(Tickets)
        days = SUM(Tickets[Days open])
        average_days = AVERAGE(Tickets[Days open])
        longest = MAX(Tickets[Days open])
        middle = MEDIAN(Tickets[Days open])
        slow = COUNT(Tickets WHERE Tickets[Days open] > 20)
        minutes = SUM(SECONDS(Tickets[Took])) / 60
        early = COUNT(Tickets WHERE HOUR(Tickets[Came in]) < 9)
        "#,
    )
    .unwrap();
    let values = |f: &dyn Fn(usize) -> Value| (0..200).map(f).collect::<Vec<_>>();
    let days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let duty: Vec<_> = (0..14).map(|i| (["Red", "Blue"][i / 7], days[i % 7])).collect();
    serde_json::from_value(json!({
        "model": model,
        "levels": [["Tickets[How long]", "Tickets[Hour]"]],
        "tables": [
            { "name": "Tickets", "columns": [
                { "name": "Opened", "kind": "date", "values": values(&|i| json!(format!("2026-{:02}-{:02}", i % 6 + 1, i % 28 + 1))) },
                { "name": "Closed", "kind": "date", "values": values(&|i| {
                    if i % 9 == 0 { Value::Null } else { json!(format!("2026-{:02}-{:02}", i % 6 + 1 + i % 2, 28)) }
                }) },
                { "name": "Came in", "kind": "text", "values": values(&|i| json!(format!("{:02}:{:02}", 7 + i * 7 % 11, i % 60))) },
                { "name": "Took", "kind": "text", "values": values(&|i| json!(format!("{} min", i * 13 % 50))) },
                { "name": "Customer", "kind": "text", "values": values(&|i| json!(format!("Person {}", i * 13 % 40))) },
                { "name": "Team", "kind": "text", "values": values(&|i| json!(["Red", "Blue", "Green"][i % 3])) },
            ] },
            { "name": "Duty", "columns": [
                { "name": "Team", "kind": "text", "values": duty.iter().map(|one| one.0).collect::<Vec<_>>() },
                { "name": "Day", "kind": "text", "values": duty.iter().map(|one| one.1).collect::<Vec<_>>() },
                { "name": "Lead", "kind": "text", "values": (0..14).map(|i| format!("Lead {}", i % 5)).collect::<Vec<_>>() },
            ] },
        ],
        "pages": [{ "id": "page", "askers": askers }],
        "rows": rows,
    }))
    .unwrap()
}

#[test]
fn worked_out_fields_are_as_with_the_rows() {
    let questions = [
        json!({ "metrics": ["tickets"], "by": ["Tickets[How long]"], "total": true }),
        json!({ "metrics": ["tickets"], "by": ["Tickets[How long]"], "top": { "field": "Tickets[How long]", "count": 2, "by": "tickets", "rest": true } }),
        json!({ "metrics": ["days", "average_days", "longest"], "by": ["Tickets[Team]"] }),
        json!({ "metrics": ["tickets", "slow", "early"], "by": ["Tickets[Hour]"] }),
        json!({ "metrics": ["tickets"], "by": ["Tickets[Weekday]"] }),
        json!({ "metrics": ["tickets"], "by": ["Tickets[Never]"] }),
        json!({ "metrics": ["days"], "where": ["Tickets[Days open] > 10"] }),
        json!({ "metrics": ["tickets"], "where": ["Tickets[Never] = \"Very long\""] }),
        json!({ "metrics": ["minutes"], "by": ["Calendar[Month]"] }),
        json!({ "metrics": ["tickets"], "by": ["Duty[Lead]"] }),
        json!({ "metrics": ["middle"], "by": ["Tickets[How long]"] }),
        json!({ "metrics": ["tickets"], "by": ["Tickets[Days open]"] }),
    ];
    let askers = questions.iter().enumerate();
    let askers = askers.map(|(i, own)| json!({ "id": format!("w{i}"), "question": own }));
    let dashboard = desk(askers.collect(), json!([]));
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = engine_of(&dashboard);
    assert!(engine.links().iter().all(|link| link.problem.is_none()));
    for ask in &questions {
        both(page, &mut engine, ask);
        for (field, is) in [
            ("Tickets[How long]", json!("8 to 20 days")),
            ("Tickets[Hour]", json!(9)),
            ("Tickets[Weekday]", json!("Monday")),
            ("Duty[Lead]", json!("Lead 3")),
        ] {
            let mut ask = ask.clone();
            let mut all = ask["where"].as_array().cloned().unwrap_or_default();
            all.push(json!({ "field": field, "is": [is] }));
            ask["where"] = json!(all);
            both(page, &mut engine, &ask);
        }
    }
    // Bands stand as the formula names them.
    let found = both(page, &mut engine, &questions[0]);
    let names = found["rows"].as_array().unwrap().iter().map(|row| row[0].clone());
    let known = [json!("To a week"), json!("8 to 20 days"), json!("Longer"), Value::Null];
    assert_eq!(names.collect::<Vec<_>>(), known);
    // Only the median is answered from saved answers.
    let saved = kept.report.pages[0].widgets.iter().filter(|one| one.answers > 0);
    assert_eq!(saved.map(|one| &one.id[..]).collect::<Vec<_>>(), ["w10"]);
}

#[test]
fn what_a_field_is_made_of_stays_out() {
    let dashboard = desk(
        json!([
            { "id": "a", "question": { "metrics": ["tickets", "days"], "by": ["Tickets[How long]"] }, "still": true },
            { "id": "b", "question": { "metrics": ["tickets"], "by": ["Tickets[Label]"] }, "still": true },
        ]),
        json!([]),
    );
    let kept = keep(&dashboard).unwrap();
    assert!(has(&kept, "8 to 20 days") && has(&kept, "Person 7"));
    // The formula, what it is made of, a band that nobody is in, and who is on duty.
    for text in
        ["Closed", "Opened", "Came in", "Customer", "Asked by", "Lead", "For years", "IFBLANK"]
    {
        assert!(!has(&kept, text), "{text}");
    }
    let table = &kept.report.pages[0].tables[0];
    let mut columns: Vec<_> = table.columns.iter().map(|one| (&one.name[..], one.is)).collect();
    columns.sort_by_key(|one| one.0);
    assert_eq!(
        columns,
        [
            ("COUNT(Tickets)", Column::Total),
            ("How long", Column::Values),
            ("Label", Column::Values),
            ("SUM(Tickets[Days open])", Column::Total),
        ]
    );
    // It repeats the customers, so it looks like them.
    assert_eq!(says(&kept.report, WarningCode::Personal), ["Label looks like codes of people."]);
}

#[test]
fn a_field_that_cannot_be_worked_out_is_refused() {
    let dashboard = desk(
        json!([
            { "id": "a", "question": { "metrics": ["tickets"], "by": ["Tickets[Broken]"] } },
            { "id": "b", "question": { "metrics": ["tickets"], "by": ["Tickets[Team]"] } },
        ]),
        json!([]),
    );
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let broken = question(json!({ "metrics": ["tickets"], "by": ["Tickets[Broken]"] }));
    let known = engine_of(&dashboard).ask(&broken).unwrap_err();
    assert_eq!(page.ask(&broken).unwrap_err(), known);
    // Days are not on this page.
    let days = question(json!({ "metrics": ["tickets"], "by": ["Tickets[Days open]"] }));
    assert_eq!(page.ask(&days).unwrap_err().code, Code::NoData);
}

#[test]
fn a_clock_time_that_cannot_be_read_stays_an_error() {
    let ask = json!([
        { "id": "a", "question": { "metrics": [{ "name": "hours", "is": "SUM(Tickets[Hour])" }], "by": ["Tickets[Team]"] } },
        { "id": "b", "question": { "metrics": ["tickets"], "by": ["Tickets[Hour]"] } },
        { "id": "c", "question": { "metrics": ["early", "tickets"] } },
    ]);
    let mut dashboard = desk(ask.clone(), json!([]));
    let mut table = serde_json::to_value(&dashboard.tables[0]).unwrap();
    table["columns"][2]["values"][4] = json!("after lunch");
    dashboard.tables[0] = serde_json::from_value(table).unwrap();
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = engine_of(&dashboard);
    for asker in &dashboard.pages[0].askers {
        let known = engine.ask(&asker.question).map(|own| serde_json::to_value(own).unwrap());
        assert_eq!(page.ask(&asker.question), known, "{}", asker.id);
    }
}

#[test]
fn worked_out_fields_can_be_ticked() {
    let ticked = json!([{ "table": "Tickets", "columns": ["Tickets[Days open]", "Tickets[How long]", "Tickets[Asked by]"] }]);
    let askers =
        json!([{ "id": "a", "question": { "metrics": ["tickets"], "by": ["Tickets[Hour]"] } }]);
    let dashboard = desk(askers, ticked);
    let kept = keep(&dashboard).unwrap();
    assert_eq!(kept.report.rows[0].columns[2].personal, Some(Personal::Person));
    assert!(!has(&kept, "Customer") && !has(&kept, "Closed"));
    let page = &mut kept.pages[0].open(&kept.rows).unwrap();
    let mut ask =
        json!({ "metric": "tickets", "where": [{ "field": "Tickets[Hour]", "is": [9] }] });
    let found = page.behind(&serde_json::from_value(ask.clone()).unwrap()).unwrap();
    ask["fields"] = json!(found.fields);
    let known = engine_of(&dashboard).behind(&serde_json::from_value(ask).unwrap()).unwrap();
    assert!(found.count > 5);
    assert_eq!(json!(found), json!(known));

    let offered = offer(&dashboard).unwrap();
    let names: Vec<_> = offered[0].columns.iter().map(|one| &one.name[..]).collect();
    assert!(names.contains(&"Days open") && names.contains(&"Took"));
    assert!(!names.contains(&"Broken"));
}

#[test]
fn a_worked_out_field_can_be_the_date_or_lead_to_a_table() {
    let questions = [
        json!({ "metrics": ["tickets", "before"], "by": ["Calendar[Month]"] }),
        json!({ "metrics": ["tickets"], "by": [{ "field": "Tickets[Due]", "each": "week" }] }),
        json!({ "metrics": ["tickets"], "by": ["Bands[Band]"] }),
        json!({ "metrics": ["days"], "by": ["Bands[Grade]"] }),
        json!({ "metrics": ["tickets"], "by": ["Tickets[How long]"], "where": ["Calendar[Quarter] = 2026-04"] }),
    ];
    let askers = questions.iter().enumerate();
    let askers = askers.map(|(i, own)| json!({ "id": format!("w{i}"), "question": own }));
    let mut dashboard = desk(askers.collect(), json!([]));
    let more = canvas_metrics::Model::read(
        r#"
        Tickets[Due] = IF(Tickets[Team] = "Red", Tickets[Closed], Tickets[Opened])
        link Tickets[How long] -> Bands[Band]
        before = tickets AT PREVIOUS PERIOD
        "#,
    )
    .unwrap();
    let model = &mut dashboard.model;
    model.tables[0].date = Some("Tickets[Due]".into());
    model.fields.extend(more.fields);
    model.links.extend(more.links);
    model.metrics.extend(more.metrics);
    let bands = json!({ "name": "Bands", "columns": [
        { "name": "Band", "kind": "text", "values": ["Longer", "To a week", "8 to 20 days"] },
        { "name": "Grade", "kind": "text", "values": ["Bad", "Good", "Good"] },
    ] });
    dashboard.tables.push(serde_json::from_value(bands).unwrap());
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = engine_of(&dashboard);
    assert_eq!(engine.dates()["Tickets"].to_string(), "Tickets[Due]");
    for ask in &questions {
        both(page, &mut engine, ask);
        for picked in [
            json!({ "field": "Bands[Grade]", "is": ["Good"] }),
            json!({ "field": "Tickets[How long]", "is": ["Longer"] }),
        ] {
            let mut ask = ask.clone();
            ask["where"] = json!([picked]);
            both(page, &mut engine, &ask);
        }
    }
    assert!(kept.report.pages[0].widgets.is_empty(), "{:?}", kept.report.pages[0].widgets);
}

#[test]
fn inputs_move_in_the_file_or_say_that_they_need_the_rows() {
    let line =
        |text: &str| serde_json::to_value(canvas_metrics::Line::read(text).unwrap()).unwrap();
    let mut company = company();
    let model = &mut company["model"];
    let inputs = [
        "input rise = 0 from -0.2 to 0.5 step 0.1 \"Price rise\"",
        "input least = 900 from 0 to 1000 step 100",
        "input extra = 0 from 0 to 5 step 1 \"Extra\"",
        "input secret = 0 from 0 to 5 step 1",
    ];
    model["inputs"] = inputs.iter().map(|text| line(text)["input"].clone()).collect();
    model["scenarios"] =
        json!([line("scenario \"Bold\" rise 0.1, least 500, secret 2")["scenario"].clone()]);
    model["metrics"].as_array_mut().unwrap().extend([
        metric("planned", "revenue * (1 + rise)"),
        metric("dear", "COUNT(Orders WHERE Orders[Amount] > least)"),
        metric("topped", "SUM(Orders[Amount] + extra)"),
        metric("planned_middle", "middle * (1 + rise)"),
    ]);
    let asker = |metric: &str| json!({ "id": metric, "question": { "metrics": [metric], "by": ["Shops[Region]"] } });
    company["pages"] = json!([{ "id": "page", "askers": [
        asker("planned"), asker("dear"), asker("topped"), asker("planned_middle"),
        { "id": "all", "question": { "metrics": ["planned", "dear"], "by": ["Inputs[Scenario]"] } },
    ] }]);
    let dashboard: Dashboard = serde_json::from_value(company).unwrap();
    let mut engine = engine_of(&dashboard);
    let kept = keep(&dashboard).unwrap();
    assert!(!has(&kept, "secret"));
    let mut page = kept.pages[0].open(&[]).unwrap();
    let ask = |metric: &str, inputs: Value| json!({ "metrics": [metric], "by": ["Shops[Region]"], "inputs": inputs });
    both(&mut page, &mut engine, &ask("planned", json!({ "rise": 0.3 })));
    both(&mut page, &mut engine, &ask("dear", json!({ "least": 250 })));
    both(&mut page, &mut engine, &ask("topped", json!({ "extra": 0 })));
    both(&mut page, &mut engine, &ask("planned_middle", json!({})));
    let scenarios = json!({ "metrics": ["planned", "dear"], "by": ["Inputs[Scenario]"], "inputs": { "rise": 0.2 } });
    let rows = both(&mut page, &mut engine, &scenarios);
    assert_eq!(rows["rows"].as_array().unwrap().len(), 3);
    let mut refused = |metric: &str, inputs: Value| {
        let problem = page.ask(&question(ask(metric, inputs))).unwrap_err();
        assert_eq!(problem.code, Code::NoData);
        problem.message
    };
    assert!(refused("topped", json!({ "extra": 2 })).contains("moving Extra needs the rows"));
    refused("planned_middle", json!({ "rise": 0.3 }));
    let seek = json!({ "op": "seek", "question": { "metrics": ["planned"] }, "input": "rise",
        "goal": engine.ask(&question(json!({ "metrics": ["revenue"] }))).map(|a| json!(a)).unwrap()["rows"][0][0].as_f64().unwrap() * 1.25 });
    let found: Value = serde_json::from_str(&page.answer(&seek.to_string())).unwrap();
    assert!((found["ok"]["best"][0].as_f64().unwrap() - 0.25).abs() < 1e-6, "{found}");
}

#[test]
fn a_histogram_says_no_single_amount() {
    let by = json!({ "field": "Orders[Amount]", "ranges": 100 });
    let kept = kept(json!([
        { "id": "spread", "question": { "metrics": ["orders"], "by": [by] } },
        { "id": "all", "question": { "metrics": ["orders"] }, "still": true },
    ]));
    let orders = &kept.report.pages[0].tables[0];
    assert_eq!((orders.totals, orders.columns[0].name.as_str()), (10, "Amount in ranges of 100"));
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let engine = &mut engine_of(&with(json!([]), json!([])));
    let found = both(page, engine, &json!({ "metrics": ["orders"], "by": [by] }));
    assert_eq!(found["rows"][1][0], json!({ "least": 100, "below": 200 }));
    let two = json!([{ "least": 100, "below": 200 }, { "least": 900, "below": 1000 }]);
    let picked = json!([{ "field": "Orders[Amount]", "is": two }]);
    both(page, engine, &json!({ "metrics": ["orders"], "where": picked }));
    // Other ranges need the rows, and are not guessed.
    for by in [json!({ "field": "Orders[Amount]", "ranges": 30 }), json!("Orders[Amount]")] {
        let asked = question(json!({ "metrics": ["orders"], "by": [by] }));
        assert_eq!(page.ask(&asked).unwrap_err().code, Code::NoData);
    }
}

/// The orders with metrics per customer, and filters by them.
fn per_customer(rows: Value) -> Dashboard {
    let mut company = company();
    let more = [
        metric("each", "AVERAGE(revenue BY Orders[Customer])"),
        metric("regulars", "COUNTUNIQUE(Orders[Customer] WHERE orders > 5)"),
        metric("best", "MAX(revenue BY Calendar[Month])"),
        metric("change", "each / (each AT LAST YEAR) - 1"),
    ];
    company["model"]["metrics"].as_array_mut().unwrap().extend(more);
    company["pages"] = json!([{ "id": "page", "askers": [
        { "id": "a", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } },
        { "id": "b", "question": { "metrics": ["each", "regulars", "best"] } },
        { "id": "c", "question": { "metrics": ["each", "change"], "by": ["Calendar[Quarter]"] } },
        { "id": "d", "question": { "metrics": ["revenue"], "by": ["Shops[Shop]"], "where": ["orders > 30 BY Orders[Customer]"] } },
    ] }]);
    company["rows"] = rows;
    serde_json::from_value(company).unwrap()
}

#[test]
fn metrics_per_customer_are_as_with_the_rows_or_refused() {
    let dashboard = per_customer(json!([]));
    let kept = keep(&dashboard).unwrap();
    assert!(!has(&kept, "Person"));
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = engine_of(&dashboard);
    for asker in &dashboard.pages[0].askers {
        let ask = serde_json::to_value(&asker.question).unwrap();
        both(page, &mut engine, &ask);
        for picked in ["North", "West"] {
            let mut ask = ask.clone();
            let pick = json!({ "field": "Shops[Region]", "is": [picked] });
            let mut filters = ask["where"].as_array().cloned().unwrap_or_default();
            filters.push(pick);
            ask["where"] = json!(filters);
            both(page, &mut engine, &ask);
        }
    }
    // Totals for each shop are there, and would give a wrong number.
    for ask in [
        json!({ "metrics": ["each"], "by": ["Shops[Shop]"] }),
        json!({ "metrics": ["revenue"], "where": ["orders > 100 BY Shops[Shop]"] }),
        json!({ "metrics": [{ "name": "x", "is": "AVERAGE(revenue BY Shops[Shop])" }] }),
        json!({ "metrics": [{ "name": "x", "is": "COUNTUNIQUE(Shops[Shop] WHERE orders > 100)" }] }),
    ] {
        assert_eq!(page.ask(&question(ask.clone())).unwrap_err().code, Code::NoData, "{ask}");
    }
    assert_eq!(page.describe("each").unwrap()["problem"], Value::Null);
}

#[test]
fn the_rows_of_a_metric_per_customer_can_be_in_the_file() {
    let dashboard =
        per_customer(json!([{ "table": "orders", "columns": ["Orders[Day]", "Orders[Amount]"] }]));
    let kept = keep(&dashboard).unwrap();
    let page = &mut kept.pages[0].open(&kept.rows).unwrap();
    let mut engine = engine_of(&dashboard);
    let north = json!([{ "field": "Shops[Region]", "is": ["North"] }]);
    let ask = json!({ "metric": "each", "where": north, "fields": ["Orders[Amount]"] });
    let ask: canvas_metrics::Behind = serde_json::from_value(ask).unwrap();
    assert_eq!(page.behind(&ask).unwrap().count, engine.behind(&ask).unwrap().count);
    let ask = serde_json::from_value(json!({ "metric": "regulars" })).unwrap();
    assert_eq!(page.behind(&ask).unwrap_err().code, Code::NoData);
}

/// People have several tags, and some have none, so an order counts for each tag of its customer.
fn tagged(askers: Value, rows: Value) -> Dashboard {
    let mut company = company();
    let link = json!({ "from": ["Orders[Customer]"], "to": ["Tags[Customer]"], "both": true });
    company["model"]["links"].as_array_mut().unwrap().push(link);
    company["model"]["metrics"].as_array_mut().unwrap().extend([
        metric("new", "SUM(Orders[Amount] WHERE Tags[Tag] = \"New\")"),
        metric("tags", "COUNTUNIQUE(Tags[Tag])"),
    ]);
    let (mut people, mut tags) = (Vec::new(), Vec::new());
    for i in 0..40 {
        for (at, tag) in ["New", "Loyal", "Online"].into_iter().enumerate() {
            if i % (at + 2) == 0 {
                people.push(format!("Person {i}"));
                tags.push(tag);
            }
        }
    }
    company["tables"].as_array_mut().unwrap().push(json!({ "name": "Tags", "columns": [
        { "name": "Customer", "kind": "text", "values": people },
        { "name": "Tag", "kind": "text", "values": tags },
    ] }));
    company["pages"] =
        json!([{ "id": "page", "askers": askers, "filters": [{ "field": "Tags[Tag]" }] }]);
    company["rows"] = rows;
    serde_json::from_value(company).unwrap()
}

#[test]
fn a_link_from_many_to_many_is_as_with_the_rows_or_refused() {
    let askers = json!([
        { "id": "a", "question": { "metrics": ["revenue", "orders"], "by": ["Tags[Tag]"] } },
        { "id": "b", "question": { "metrics": ["revenue"], "by": ["Shops[Region]"] } },
        { "id": "c", "question": { "metrics": ["revenue"], "where": ["Tags[Tag] <> \"New\""] } },
        { "id": "d", "question": { "metrics": ["new"], "by": ["Calendar[Month]"] } },
        { "id": "e", "question": { "metrics": ["revenue"] } },
    ]);
    let dashboard = tagged(askers.clone(), json!([]));
    let kept = keep(&dashboard).unwrap();
    assert!(!has(&kept, "Person"));
    let page = &mut kept.pages[0].open(&[]).unwrap();
    let mut engine = engine_of(&dashboard);
    let noted = |answer: &Value| answer["notes"].to_string().contains("overlap");
    for asker in &dashboard.pages[0].askers {
        let ask = serde_json::to_value(&asker.question).unwrap();
        let answer = both(page, &mut engine, &ask);
        assert_eq!(noted(&answer), asker.id == "a", "{ask}");
        for picked in [
            json!({ "field": "Tags[Tag]", "is": ["Loyal"] }),
            json!({ "field": "Tags[Tag]", "is": [null] }),
            json!({ "field": "Shops[Region]", "is": ["North"] }),
        ] {
            let mut ask = ask.clone();
            let mut filters = ask["where"].as_array().cloned().unwrap_or_default();
            filters.push(picked);
            ask["where"] = json!(filters);
            both(page, &mut engine, &ask);
        }
    }
    let two = json!([
        { "field": "Tags[Tag]", "is": ["Loyal"] },
        { "field": "Shops[Region]", "is": ["North"] },
    ]);
    both(page, &mut engine, &json!({ "metrics": ["revenue"], "where": two }));
    // What goes by no tag is added up as ever, however much is picked.
    let three = json!([
        { "field": "Shops[Region]", "is": ["North"] },
        { "field": "Calendar[Year]", "is": [2026] },
        { "field": "Calendar[Month of year]", "is": ["April"] },
    ]);
    let ask = json!({ "metrics": ["revenue"], "by": ["Shops[Region]"], "where": three });
    both(page, &mut engine, &ask);
    let fields = page.describe("revenue").unwrap()["fields"].to_string().to_lowercase();
    assert!(fields.contains("shops[region]") && fields.contains("tags[tag]"), "{fields}");
    // The totals of the regions are there, and by tag they would count an order twice without saying so.
    for ask in [
        json!({ "metrics": ["revenue"], "by": ["Tags[Tag]", "Calendar[Month]"] }),
        json!({ "metrics": ["orders"], "by": ["Shops[Region]"], "where": ["Tags[Tag] = \"New\""] }),
        json!({ "metrics": [{ "name": "x", "is": "SUM(revenue BY Tags[Tag])" }] }),
    ] {
        assert_eq!(page.ask(&question(ask.clone())).unwrap_err().code, Code::NoData, "{ask}");
    }

    // With the rows of the orders in the file it is the same.
    let rows = json!([{ "table": "orders", "columns": ["Orders[Day]", "Orders[Amount]"] }]);
    let kept = keep(&tagged(askers, rows)).unwrap();
    let page = &mut kept.pages[0].open(&kept.rows).unwrap();
    for ask in [
        json!({ "metrics": ["revenue", "orders"], "by": ["Tags[Tag]"] }),
        json!({ "metrics": ["revenue"], "by": ["Shops[Region]"], "where": [{ "field": "Tags[Tag]", "is": ["New"] }] }),
    ] {
        both(page, &mut engine, &ask);
    }
    for picked in [json!([]), json!([{ "field": "Tags[Tag]", "is": ["Loyal"] }])] {
        let ask = json!({ "metric": "revenue", "where": picked, "fields": ["Orders[Amount]"] });
        let ask: canvas_metrics::Behind = serde_json::from_value(ask).unwrap();
        let known = engine.behind(&ask).unwrap().count;
        match page.behind(&ask) {
            Ok(rows) => assert_eq!(rows.count, known, "{picked}"),
            Err(problem) => {
                assert!(picked != json!([]) && problem.code == Code::NoData, "{problem}")
            }
        }
    }
}
