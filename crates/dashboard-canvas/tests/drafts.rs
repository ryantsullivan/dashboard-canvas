//! The requests in `evals/` through Claude's own tools, from the files to a dashboard on disk. The metrics and the
//! questions are those of `asked.json`, written by hand, so this says nothing of how well Claude writes them.

use std::path::PathBuf;
use std::sync::Arc;

use canvas_engine::axum::body::{Body, to_bytes};
use canvas_engine::axum::http::Request;
use canvas_engine::{Engine, EngineConfig, Fonts, Module};
use canvas_model::canvas_metrics::write_day;
use dash_model::Edit;
use dashboard_canvas::DashboardModule;
use dashboard_canvas::live::{read, write};
use dashboard_canvas::store::Folder;
use serde_json::{Value, json};
use tower::ServiceExt;

struct Claude {
    root: tempfile::TempDir,
    engine: Arc<Engine>,
    module: DashboardModule,
}

fn evals() -> PathBuf {
    PathBuf::from("../../evals")
}

fn file(path: PathBuf) -> Value {
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

impl Claude {
    /// In a project with the files of one request.
    fn new(request: &str) -> Self {
        let root = tempfile::tempdir().unwrap();
        for entry in std::fs::read_dir(evals().join(request).join("files")).unwrap().flatten() {
            std::fs::copy(entry.path(), root.path().join(entry.file_name())).unwrap();
        }
        let mut config = EngineConfig::from_env("dashboard-canvas-test", "0.1.0", "test", 0);
        config.root = root.path().to_path_buf();
        config.state_dir = root.path().join(".dashboard-canvas");
        let module = DashboardModule::new(root.path(), &config.state_dir);
        let engine = Engine::new(config, vec![Arc::new(module.clone())], Fonts::new()).unwrap();
        Self { root, engine, module }
    }

    async fn call(&self, name: &str, args: Value) -> Result<Value, String> {
        let out = self.module.call(&self.engine, name, args).await.map_err(|err| err.0)?;
        Ok(out.structured.unwrap())
    }

    fn model(&self) -> String {
        std::fs::read_to_string(self.root.path().join("page.model")).unwrap_or_default()
    }
}

/// `asked.json` as the tool takes it.
fn call(request: &str) -> Value {
    let mut args = file(evals().join(request).join("asked.json"));
    for question in args["questions"].as_array_mut().unwrap() {
        let own = question.as_object_mut().unwrap();
        let inner = own.shift_remove("question").unwrap();
        own.extend(inner.as_object().unwrap().clone());
    }
    args["path"] = "page.dash".into();
    args["batch"] = "first".into();
    args
}

#[tokio::test]
async fn every_request_becomes_a_dashboard_on_disk() {
    let mut count = 0;
    for entry in std::fs::read_dir(evals()).unwrap().flatten() {
        let name = entry.file_name().into_string().unwrap();
        if !entry.path().join("asked.json").exists() {
            continue;
        }
        count += 1;
        let claude = Claude::new(&name);
        let out = claude.call("draft_dashboard", call(&name)).await;
        let out = out.unwrap_or_else(|why| panic!("{name}: {why}"));
        let folder = Folder::read(&claude.root.path().join("page.dash")).unwrap();
        assert_eq!(dash_model::problems(&folder.parts), [""; 0], "{name}");
        assert_eq!(folder.parts["dashboard"]["model"], "page.model");

        // The same page as the rules make of the answers that are kept beside the request.
        let draft = file(evals().join(&name).join("draft.json"));
        let widgets = draft["widgets"].as_array().unwrap();
        let there = folder.parts.keys().filter(|part| part.starts_with("widgets/")).count();
        assert_eq!(there, widgets.len(), "{name}");
        for widget in widgets {
            let id = widget["id"].as_str().unwrap();
            let own = folder.parts.get(&format!("widgets/{id}"));
            let own = own.unwrap_or_else(|| panic!("{name} has no {id}"));
            assert_eq!(own["place"], widget["place"], "{name}, {id}");
            assert_eq!(own.get("start").map(|start| &start[0]), widget.get("set"), "{name}, {id}");
        }
        for widget in out["widgets"].as_array().unwrap() {
            assert!(widget["shows"].get("problem").is_none(), "{name}: {widget}");
        }
    }
    assert!(count >= 11);
}

/// Files as people have them: a title above the header, names in several spellings, a list in each row.
#[tokio::test]
async fn an_untidy_file_is_read_or_says_what_to_do() {
    let claude = Claude::new("missed-appointments");
    let args = json!({ "files": ["appts sept-nov.xlsx"] });
    let read = claude.call("read_data", args).await.unwrap();
    let file = &read["files"][0];
    let names: Vec<_> =
        file["columns"].as_array().unwrap().iter().map(|one| &one["name"]).collect();
    assert_eq!(
        (names.len(), names[0].as_str(), file["rows"].as_u64()),
        (10, Some("Ref"), Some(1470))
    );
    assert!(file["notes"].to_string().contains("above the header"), "{}", file["notes"]);

    let claude = Claude::new("swim-squad");
    let read = claude.call("read_data", json!({ "files": ["results.json"] })).await.unwrap();
    assert!(read["files"][0]["notes"].to_string().contains("tidy copy"), "{read}");
}

#[tokio::test]
async fn stages_stand_in_their_own_order_and_open_tickets_are_those_of_each_month() {
    let claude = Claude::new("hiring");
    let args = json!({
        "path": "page.dash",
        "model": [
            "table People from candidates.csv date:Applied",
            "stages People[Reached] \"Applied\" > \"Phone call\" > \"Interview\" > \"Second interview\" > \"Offer\" > \"Hired\"",
            "stopped = COUNT(People) \"Stopped here\"",
            "reached = COUNT(People) REACHING People[Reached] \"Got this far\""
        ],
        "questions": [
            { "asks": "Who got how far?", "metrics": ["reached"], "by": ["People[Reached]"], "for": "stages" },
            { "asks": "Where do they stop?", "metrics": ["stopped"], "by": ["People[Reached]"] }
        ]
    });
    let out = claude.call("draft_dashboard", args).await.unwrap();
    let shows = |n: usize| {
        let all = out["widgets"].as_array().unwrap().iter().filter(|one| one["shows"].is_array());
        all.map(|one| one["shows"].clone()).nth(n).unwrap()
    };
    assert_eq!(shows(0)[5], json!(["Hired", 10]));
    // Fewer stopped at an offer than were hired, and an offer still comes first.
    assert_eq!((&shows(1)[4], &shows(1)[5]), (&json!(["Offer", 7]), &json!(["Hired", 10])));

    let claude = Claude::new("support-backlog");
    let args = json!({
        "path": "page.dash",
        "model": [
            "table Tickets from tickets.csv date:Opened",
            "open_tickets = COUNT(Tickets) OPEN UNTIL Tickets[Closed] \"Open tickets\""
        ],
        "questions": [
            { "asks": "Does the pile grow?", "metrics": ["open_tickets"], "by": ["Calendar[Month]"] }
        ]
    });
    let out = claude.call("draft_dashboard", args).await.unwrap();
    let months = out["widgets"].as_array().unwrap().iter().find(|one| one["shows"].is_array());
    assert_eq!(months.unwrap()["shows"].as_array().unwrap().last(), Some(&json!(["Jun 2026", 66])));
}

const SHOPS: &str = "shops-against-target";

/// What the page gets, as JSON with the rows in it. They come as bytes after the JSON.
fn with_rows(bytes: &[u8]) -> String {
    fn cut<'a>(rest: &mut &'a [u8], length: usize) -> &'a [u8] {
        let (own, after) = rest.split_at(length);
        *rest = after;
        own
    }
    fn front(rest: &mut &[u8]) -> Value {
        let length = u32::from_le_bytes(cut(rest, 4).try_into().unwrap());
        serde_json::from_slice(cut(rest, length as usize)).unwrap()
    }
    let mut rest = bytes;
    let mut data = front(&mut rest);
    for table in data["tables"].as_array_mut().unwrap() {
        let Some(length) = table["bytes"].as_u64() else { continue };
        let mut own = cut(&mut rest, length as usize);
        let head = front(&mut own);
        let rows = head["rows"].as_u64().unwrap() as usize;
        for (at, column) in head["columns"].as_array().unwrap().iter().enumerate() {
            let is = column["values"].as_str().unwrap();
            let width = match is {
                "f64" | "i64" => 8,
                "i32" | "text" => 4,
                _ => 1,
            };
            let values = cut(&mut own, rows * width).chunks(width).map(|value| match is {
                "f64" => dash_model::plain(f64::from_le_bytes(value.try_into().unwrap()).into()),
                "i64" => i64::from_le_bytes(value.try_into().unwrap()).into(),
                "i32" => write_day(i32::from_le_bytes(value.try_into().unwrap())).into(),
                "text" => column["words"]
                    .get(u32::from_le_bytes(value.try_into().unwrap()) as usize)
                    .cloned()
                    .unwrap_or_default(),
                _ => (value[0] != 0).into(),
            });
            let mut values: Vec<Value> = values.collect();
            if column["blank"] == true {
                let blank = cut(&mut own, rows).iter().zip(&mut values);
                blank.filter(|(blank, _)| **blank != 0).for_each(|(_, value)| *value = Value::Null);
            }
            table["columns"][at]["values"] = values.into();
        }
        assert!(own.is_empty());
    }
    assert!(rest.is_empty());
    data.to_string()
}

impl Claude {
    async fn data(&self) -> (u16, String) {
        let asked = Request::builder().uri("/data?path=page.dash").body(Body::empty()).unwrap();
        let router = self.module.routes(self.engine.clone());
        let answer = router.oneshot(asked).await.unwrap();
        let status = answer.status().as_u16();
        let bytes = to_bytes(answer.into_body(), 1 << 24).await.unwrap();
        (
            status,
            if status == 200 {
                with_rows(&bytes)
            } else {
                String::from_utf8(bytes.to_vec()).unwrap()
            },
        )
    }

    /// The one table that the page has no rows of, and why. The others are there.
    async fn missing(&self) -> (String, String) {
        let (status, text) = self.data().await;
        assert_eq!(status, 200, "{text}");
        let data: Value = serde_json::from_str(&text).unwrap();
        let [one] = &data["missing"].as_array().unwrap()[..] else { panic!("{}", data["missing"]) };
        let [name, says] = ["name", "says"].map(|key| one[key].as_str().unwrap().to_string());
        let tables = data["tables"].as_array().unwrap();
        assert!(!tables.is_empty() && tables.iter().all(|table| table["name"] != *name));
        (name, says)
    }

    fn parts(&self) -> dash_model::Parts {
        Folder::read(&self.root.path().join("page.dash")).unwrap().parts
    }
}

#[tokio::test]
async fn a_draft_is_made_anew_until_somebody_touches_it() {
    let claude = Claude::new(SHOPS);
    let mut args = call(SHOPS);
    claude.call("draft_dashboard", args.clone()).await.unwrap();
    let (parts, model) = (claude.parts(), claude.model());

    // The same once more changes nothing, and still says what the numbers are.
    let again = claude.call("draft_dashboard", args.clone()).await.unwrap();
    assert!(again["same"].is_string() && again.get("change").is_none(), "{again}");
    assert_eq!((claude.parts(), claude.model()), (parts, model));

    // Fewer questions and one metric more: what the first draft had is gone, in the model too.
    let questions = args["questions"].as_array_mut().unwrap();
    questions.truncate(1);
    questions[0]["metrics"] = json!(["sold"]);
    questions[0].as_object_mut().unwrap().shift_remove("for");
    args["model"] =
        json!(["table Sales from sales.csv date:Date", "sold = SUM(Sales[Revenue]) \"Sold\""]);
    for key in ["headline", "filters"] {
        args.as_object_mut().unwrap().shift_remove(key);
    }
    let out = claude.call("draft_dashboard", args.clone()).await.unwrap();
    assert!(out["replaced"].is_string());
    let own: Vec<String> =
        claude.model().lines().filter(|line| !line.is_empty()).map(String::from).collect();
    let table = "table Sales from sales.csv date:Date";
    assert_eq!(own, ["model 1", table, "sold = SUM(Sales[Revenue]) \"Sold\""]);

    // A person moves something. From then on it is theirs too.
    let live = claude.engine.docs.open("dashboard:page.dash").await.unwrap();
    let id = claude.parts().into_keys().find(|part| part.starts_with("widgets/")).unwrap();
    write(
        live.doc(),
        "page",
        &[Edit::Set { part: id, field: "title".into(), value: "Mine".into() }],
    );
    let before = read(live.doc()).0;
    args["title"] = "Other".into();
    let why = claude.call("draft_dashboard", args).await.unwrap_err();
    assert!(why.contains("somebody else made or changed"), "{why}");
    assert_eq!(read(live.doc()).0, before);
}

#[tokio::test]
async fn a_draft_with_something_wrong_makes_nothing_and_says_all_of_it() {
    let claude = Claude::new(SHOPS);
    let ask = |model: Value, questions: Value| json!({ "path": "page.dash", "model": model, "questions": questions, "batch": "b" });
    let table = "table Sales from sales.csv date:Date";
    let why = claude
        .call(
            "draft_dashboard",
            ask(
                json!([table, "a = SUM(Sales[Nothing])", "b = a * 2", "c = SUM(Sales[Orders])"]),
                json!([
                    { "asks": "One?", "metrics": ["b"] },
                    { "asks": "Two?", "metrics": ["c"], "as": "donut" }
                ]),
            ),
        )
        .await
        .unwrap_err();
    assert_eq!(why.matches("Nothing").count(), 2, "one cause is said once: {why}");
    assert!(why.contains("Two?") && why.contains("donut"), "{why}");
    let why = claude
        .call(
            "draft_dashboard",
            ask(
                json!([table, "a = SUM(Sales[Orders])", "g = a - (a AT LAST YEAR)"]),
                json!([{ "asks": "Growth?", "metrics": ["g"], "where": ["Sales[Orders] > 0"] }]),
            ),
        )
        .await;
    // The year is a filter here, so it has its period.
    assert!(why.is_ok(), "{why:?}");
    let mut args = ask(
        json!([table, "a = SUM(Sales[Orders])", "g = a - (a AT LAST YEAR)"]),
        json!([{ "asks": "Growth?", "metrics": ["g"] }]),
    );
    args["path"] = "other.dash".into();
    args["noFilters"] = json!(["Calendar[Year]"]);
    let why = claude.call("draft_dashboard", args).await.unwrap_err();
    assert!(why.contains("OVER LAST 12 MONTHS"), "{why}");
    assert!(!claude.root.path().join("other.dash").exists());
    assert!(!claude.root.path().join("other.model").exists());
}

#[tokio::test]
async fn a_line_that_others_use_is_never_changed() {
    let claude = Claude::new(SHOPS);
    let theirs = "table Sales from sales.csv date:Date\nrevenue = SUM(Sales[Orders]) \"Theirs\"\n";
    std::fs::write(claude.root.path().join("shop.model"), theirs).unwrap();
    let mut args = call(SHOPS);
    args["modelFile"] = "shop.model".into();
    let why = claude.call("draft_dashboard", args).await.unwrap_err();
    assert!(why.contains("The model has this already"), "{why}");
    assert_eq!(std::fs::read_to_string(claude.root.path().join("shop.model")).unwrap(), theirs);
    let read = claude.call("read_data", json!({ "files": ["sales.csv", "no.csv"] })).await.unwrap();
    assert_eq!(read["models"][0]["file"], "shop.model");
    assert_eq!(read["files"][0]["columns"][0]["rhythm"], "one date a week, a Sunday");
    assert!(read["files"][1]["problem"].is_string());
}

#[tokio::test]
async fn a_filter_and_a_chart_are_set_field_by_field() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let parts = claude.parts();
    let of = |kind: &str| {
        let own = |part: &&dash_model::Part| part["type"] == kind;
        parts
            .iter()
            .find(|(name, part)| name.starts_with("widgets/") && own(part))
            .unwrap()
            .0
            .clone()
    };
    let (filter, chart) = (of("filter"), of("data"));
    let id = |part: &str| part.strip_prefix("widgets/").unwrap().to_string();
    // The numbers that the AI reads leave out the start of a filter that the widget ignores.
    let ask =
        || claude.call("read_numbers", json!({ "path": "page.dash", "widgets": [id(&chart)] }));
    let all = |answer: &Value| answer["numbers"][0]["filteredBy"].clone();
    let before = ask().await.unwrap();
    assert!(all(&before).is_array(), "{before}");
    let args = json!({ "path": "page.dash", "batch": "b1", "mode": "direct",
        "widgets": [{ "id": id(&chart), "ignores": ["Calendar[Year]"] }] });
    claude.call("change_widgets", args).await.unwrap();
    let after = ask().await.unwrap();
    assert!(all(&after).is_null(), "{after}");
    let args = json!({ "path": "page.dash", "batch": "b2", "mode": "direct", "widgets": [
        { "id": id(&filter), "start": null },
        { "id": id(&chart), "chart": { "labels": { "show": "ends" } } }
    ] });
    claude.call("change_widgets", args).await.unwrap();
    let parts = claude.parts();
    assert!(!parts[&filter].contains_key("start"));
    let text = serde_json::to_string(&parts[&chart]).unwrap();
    assert!(text.contains("\"ends\""), "{text}");
    let args = json!({ "path": "page.dash", "batch": "b3", "mode": "direct",
        "widgets": [{ "id": id(&chart), "start": [2026] }] });
    claude.call("change_widgets", args).await.unwrap_err();

    // What it ignores, and colors by a limit.
    let change = |id: String, more: Value| {
        let mut widget = json!({ "id": id });
        widget.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        json!({ "path": "page.dash", "batch": "b4", "mode": "direct", "widgets": [widget] })
    };
    let rules = |line: &str| json!({ "chart": { "shade": { "by": "rules", "rules": [line] } } });
    for good in [
        json!({ "ignores": ["Shops[Region]", "clicks"] }),
        rules("Revenue below \"Sales goal\" danger"),
    ] {
        claude.call("change_widgets", change(id(&chart), good)).await.unwrap();
    }
    let parts = claude.parts();
    assert_eq!(parts[&chart]["ignores"], json!(["Shops[Region]", "clicks"]));
    assert_eq!(parts[&chart]["chart.shade.rules"], json!(["Revenue below \"Sales goal\" danger"]));
    for bad in [json!({ "ignores": ["Region"] }), rules("Revenue under 5 red")] {
        claude.call("change_widgets", change(id(&chart), bad)).await.unwrap_err();
    }
    let on_filter = change(id(&filter), json!({ "ignores": ["clicks"] }));
    claude.call("change_widgets", on_filter).await.unwrap_err();
    claude.call("change_widgets", change(id(&chart), json!({ "ignores": null }))).await.unwrap();
    assert!(!claude.parts()[&chart].contains_key("ignores"));
}

#[tokio::test]
async fn a_stage_that_the_model_does_not_name_is_said() {
    let claude = Claude::new("hiring");
    let out = claude.call("draft_dashboard", call("hiring")).await.unwrap();
    assert!(!out["notes"].to_string().contains("`stages` line"), "{}", out["notes"]);

    let claude = Claude::new("hiring");
    let mut args = call("hiring");
    for line in args["model"].as_array_mut().unwrap() {
        *line = line.as_str().unwrap().replace("\"Phone call\" > ", "").into();
    }
    let out = claude.call("draft_dashboard", args).await.unwrap();
    let notes = out["notes"].to_string();
    assert!(notes.contains("People[Reached] also has “Phone call”, which"), "{notes}");
}

#[tokio::test]
async fn a_draft_colors_numbers_by_a_limit() {
    let claude = Claude::new(SHOPS);
    let with = |limits: Value| {
        let mut args = call(SHOPS);
        args["questions"] = json!([{
            "asks": "Which shops are behind?", "metrics": ["revenue", "target", "growth"],
            "by": ["Shops[Shop]"], "where": ["Calendar[Year] = 2026"], "limits": limits
        }]);
        args
    };
    for bad in ["orders below 5 danger", "growth below 5 danger", "revenue under target danger"] {
        let why = claude.call("draft_dashboard", with(json!([bad]))).await.unwrap_err();
        assert!(why.contains("Which shops are behind?") && why.contains(bad), "{why}");
    }
    let limits = json!(["revenue below target danger", "growth above 10% success"]);
    let out = claude.call("draft_dashboard", with(limits)).await.unwrap();
    let ready =
        json!(["Revenue below Target danger", "\"Growth from last year\" above 10% success"]);
    let widgets = out["widgets"].as_array().unwrap();
    assert!(widgets.iter().any(|widget| widget["limits"] == ready), "{out}");
    let parts = claude.parts();
    let table = parts.values().find(|part| part.get("type") == Some(&json!("data"))).unwrap();
    assert!(table["sentence"].as_str().unwrap().contains("as a table"), "{table:?}");
    let shade = (&table["chart.shade.by"], &table["chart.shade.rules"]);
    assert_eq!(shade, (&json!("rules"), &ready));
}

#[tokio::test]
async fn the_page_gets_the_model_and_its_tables() {
    let claude = Claude::new(SHOPS);
    claude.call("new_dashboard", json!({ "path": "page.dash", "title": "Empty" })).await.unwrap();
    assert_eq!(claude.data().await, (404, "This dashboard has no data yet.".into()));
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let (status, text) = claude.data().await;
    assert_eq!(status, 200, "{text}");
    let data: Value = serde_json::from_str(&text).unwrap();
    assert!(data["model"]["metrics"].is_string(), "{}", data["model"]);
    let sales =
        data["tables"].as_array().unwrap().iter().find(|one| one["name"] == "Sales").unwrap();
    let column = |name: &str| {
        let all = sales["columns"].as_array().unwrap();
        all.iter().find(|one| one["name"] == name).unwrap()["values"].as_array().unwrap()
    };
    let rows = std::fs::read_to_string(claude.root.path().join("sales.csv")).unwrap();
    assert_eq!(column("Date").len(), rows.lines().filter(|line| !line.is_empty()).count() - 1);
    assert_eq!(column("Date")[0].as_str().unwrap().len(), 10);
    let sum: f64 = column("Revenue").iter().filter_map(Value::as_f64).sum();
    assert!(sum > 365_048.0);

    std::fs::remove_file(claude.root.path().join("sales.csv")).unwrap();
    let (name, why) = claude.missing().await;
    assert!(name == "Sales" && why.contains("sales.csv"), "{name}: {why}");
    std::fs::remove_file(claude.root.path().join("page.model")).unwrap();
    assert_eq!(claude.data().await.0, 404);
}

#[tokio::test]
async fn metrics_are_built_from_metrics_and_those_that_are_there_need_a_word() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let change = |args: Value| {
        let mut args = args;
        args["path"] = "page.dash".into();
        claude.call("change_metrics", args)
    };
    let was = claude.model();
    let lines = json!([
        "rows_sold = COUNT(Sales) \"Rows sold\"",
        "per_row = revenue / rows_sold \"Per row\" currency2",
        "per_ten = per_row * 10 \"Per ten\" currency2",
    ]);
    let made = change(json!({ "metrics": lines })).await.unwrap();
    assert_eq!(made["metrics"][0]["usedIn"], json!(["per_row", "per_ten"]));
    assert_eq!(made["metrics"][1]["madeOf"], json!(["revenue", "rows_sold"]));
    let now = |at: usize| made["metrics"][at]["now"].as_f64().unwrap();
    assert!((now(2) - now(1) * 10.0).abs() < 1e-6 && now(0) > 0.0);
    assert!(claude.model().starts_with(was.trim_end()));

    let was = claude.model();
    let why = change(json!({ "metrics": ["rows_sold = COUNT(Sales) * 2 \"Rows sold\""] })).await;
    let why = why.unwrap_err();
    assert!(why.contains("rows_sold") && why.contains("per_row, per_ten"), "{why}");
    let why = change(json!({ "metrics": ["bad = SUM(Sales[Nothing])"] })).await.unwrap_err();
    assert!(why.contains("Nothing"), "{why}");
    let gone = json!({ "remove": ["per_row"], "confirmed": true });
    change(gone).await.unwrap_err();
    change(json!({ "metrics": ["table Other from sales.csv"] })).await.unwrap_err();
    assert_eq!(claude.model(), was);

    let rename = json!([{ "name": "revenue", "to": "sales" }]);
    let label = json!(["sales = SUM(Sales[Revenue]) \"Net sales\" currency good:up"]);
    let args = json!({ "rename": rename, "metrics": label, "confirmed": true });
    let made = change(args).await.unwrap();
    assert!(made["before"][0].as_str().unwrap().starts_with("revenue = "));
    assert!(claude.model().contains("per_row = sales / rows_sold"));
    let parts = Folder::read(&claude.root.path().join("page.dash")).unwrap().parts;
    let said: Vec<&str> =
        parts.values().filter_map(|part| part.get("sentence")?.as_str()).collect();
    assert!(said.iter().any(|one| one.contains("Net sales")), "{said:?}");
    assert!(!said.iter().any(|one| one.contains("Show Revenue")), "{said:?}");
}

impl Claude {
    async fn undo_on_the_page(&self) -> (u16, Value) {
        self.post("/claude/undo", json!({ "path": "page.dash" })).await
    }

    async fn post(&self, uri: &str, body: Value) -> (u16, Value) {
        let asked = Request::post(uri).header("content-type", "application/json");
        let asked = asked.body(Body::from(body.to_string())).unwrap();
        let answer = self.module.routes(self.engine.clone()).oneshot(asked).await.unwrap();
        let status = answer.status().as_u16();
        let bytes = to_bytes(answer.into_body(), 1 << 24).await.unwrap();
        let text = String::from_utf8(bytes.to_vec()).unwrap();
        (status, serde_json::from_str(&text).unwrap_or(text.into()))
    }

    /// What the person changes on the page.
    async fn page(&self, edits: &[Edit]) {
        let live = self.engine.docs.open("dashboard:page.dash").await.unwrap();
        write(live.doc(), "page", edits);
        self.engine.docs.flush(&live.key).await.unwrap();
    }

    fn widgets(&self) -> usize {
        self.parts().keys().filter(|part| part.starts_with("widgets/")).count()
    }

    fn says(&self, words: &str) -> bool {
        let is = |part: &dash_model::Part| {
            part.get("sentence").and_then(Value::as_str).is_some_and(|own| own.contains(words))
        };
        self.parts().values().any(is)
    }
}

#[tokio::test]
async fn every_draft_that_is_taken_back_leaves_nothing_in_the_model() {
    for entry in std::fs::read_dir(evals()).unwrap().flatten() {
        let name = entry.file_name().into_string().unwrap();
        if !entry.path().join("asked.json").exists() {
            continue;
        }
        let claude = Claude::new(&name);
        claude.call("draft_dashboard", call(&name)).await.unwrap();
        assert!(!claude.model().is_empty());
        assert_eq!(
            claude.undo_on_the_page().await,
            (200, json!({ "undone": "c1", "kept": false })),
            "{name}"
        );
        assert_eq!(claude.widgets(), 0, "{name}");
        assert!(!claude.root.path().join("page.model").exists(), "{name}: {}", claude.model());
        assert_eq!(claude.undo_on_the_page().await.0, 409);
    }
}

#[tokio::test]
async fn taking_a_draft_back_keeps_what_the_person_uses() {
    let claude = Claude::new(SHOPS);
    let theirs = "# Ask Dana first.\ntable Sales from sales.csv date:Date\n";
    std::fs::write(claude.root.path().join("page.model"), theirs).unwrap();
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let place = json!({ "x": 0, "y": 400, "w": 12, "h": 8 });
    let page = claude.parts().into_keys().find_map(|p| Some(p.strip_prefix("pages/")?.to_string()));
    let fields = dash_model::Part::from([
        ("page".into(), page.unwrap().into()),
        ("type".into(), "data".into()),
        ("sentence".into(), "Show Revenue as a big number".into()),
        ("place".into(), place),
    ]);
    claude.page(&[Edit::Make { part: "widgets/mine".into(), fields }]).await;
    let (status, out) = claude.undo_on_the_page().await;
    assert_eq!((status, &out["kept"]), (200, &json!(true)), "{out}");
    assert_eq!(claude.widgets(), 1);
    let model = claude.model();
    assert!(model.starts_with(theirs), "{model}");
    let left: Vec<&str> = model[theirs.len()..].lines().filter(|line| !line.is_empty()).collect();
    assert_eq!(left.len(), 1, "{left:?}");
    assert!(left[0].starts_with("revenue = "));
}

#[tokio::test]
async fn a_second_draft_goes_back_to_the_first() {
    let claude = Claude::new(SHOPS);
    let args = call(SHOPS);
    claude.call("draft_dashboard", args.clone()).await.unwrap();
    let sorted = |text: String| {
        let mut all: Vec<String> = text.lines().map(String::from).collect();
        all.sort();
        all.retain(|line| !line.is_empty());
        all
    };
    let (parts, model) = (claude.parts(), sorted(claude.model()));
    let second = json!({ "path": "page.dash", "batch": "second",
        "model": ["table Sales from sales.csv date:Date", "sold = SUM(Sales[Revenue]) \"Sold\""],
        "questions": [{ "asks": "How much?", "metrics": ["sold"] }] });
    let out = claude.call("draft_dashboard", second.clone()).await.unwrap();
    assert_eq!(out["change"], "c2");
    claude.call("undo_change", json!({ "path": "page.dash", "change": "c2" })).await.unwrap();
    assert_eq!((claude.parts(), sorted(claude.model())), (parts, model));
    // Its lines are its own again, so it can still draft another.
    claude.call("draft_dashboard", second).await.unwrap();
    assert_eq!(sorted(claude.model()).len(), 3);
}

#[tokio::test]
async fn a_metric_goes_back_with_its_name_and_the_rest_of_the_request() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let (parts, model) = (claude.parts(), claude.model());
    let page = parts.keys().find_map(|part| part.strip_prefix("pages/")).unwrap().to_string();
    let args = json!({ "path": "page.dash", "batch": "b", "confirmed": true,
        "rename": [{ "name": "revenue", "to": "sales" }],
        "metrics": ["sales = SUM(Sales[Revenue]) \"Net sales\" currency good:up", "rows_sold = COUNT(Sales) \"Rows sold\""] });
    let made = claude.call("change_metrics", args).await.unwrap();
    assert_eq!(made["change"], "c2");
    assert!(claude.says("Net sales"));
    let args = json!({ "path": "page.dash", "batch": "b", "page": page, "widgets": [
        { "sentence": "Show Net sales as a big number" }, { "words": "We sold {rows_sold} times." }] });
    let added = claude.call("add_widgets", args).await.unwrap();
    assert_eq!(added["change"], "c2", "{added}");
    assert!(added.get("changedByOthers").is_none(), "{added}");
    let why = claude
        .call(
            "change_metrics",
            json!({ "path": "page.dash", "remove": ["rows_sold"], "confirmed": true }),
        )
        .await;
    assert!(why.unwrap_err().contains("rows_sold"));
    let (status, out) = claude.undo_on_the_page().await;
    assert_eq!((status, out), (200, json!({ "undone": "c2", "kept": false })));
    assert_eq!((claude.parts(), claude.model()), (parts, model));
    // The draft before it can still go as well, with the words that it had.
    let (status, out) = claude.undo_on_the_page().await;
    assert_eq!((status, out), (200, json!({ "undone": "c1", "kept": false })));
    assert!(!claude.root.path().join("page.model").exists());
}

#[tokio::test]
async fn a_name_from_the_person_does_not_stop_an_undo() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let rename = json!([{ "op": "rename", "what": "metric", "name": "revenue", "to": "sales" }]);
    let (status, out) =
        claude.post("/model", json!({ "path": "page.dash", "edits": rename })).await;
    assert_eq!(status, 200, "{out}");
    let (status, out) = claude.undo_on_the_page().await;
    // The metric is theirs now, with the table under it. All widgets and the rest of the lines go.
    assert_eq!((status, &out["kept"]), (200, &json!(true)));
    assert_eq!(claude.widgets(), 0);
    let model = claude.model();
    assert!(model.contains("sales = SUM(") && model.contains("table Sales"), "{model}");
}

#[tokio::test]
async fn a_metric_that_somebody_changed_stays() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let args =
        json!({ "path": "page.dash", "metrics": ["rows_sold = COUNT(Sales) \"Rows sold\""] });
    claude.call("change_metrics", args).await.unwrap();
    let file = claude.root.path().join("page.model");
    let model = claude.model().replace("COUNT(Sales)", "COUNT(Sales) * 2");
    std::fs::write(&file, &model).unwrap();
    let (status, why) = claude.undo_on_the_page().await;
    assert_eq!(
        (status, why),
        (409, "Somebody changed all of it since, so it stays as it is.".into())
    );
    assert_eq!(claude.model(), model);
    // The one before it can still go.
    assert_eq!(claude.undo_on_the_page().await.1["kept"], true);
    assert!(claude.model().contains("rows_sold"));
}

#[tokio::test]
async fn a_suggested_draft_that_nobody_wants_leaves_the_model_too() {
    for way in ["withdrawn", "rejected on the page", "rejected in the session", "accepted"] {
        let claude = Claude::new(SHOPS);
        claude.call("new_dashboard", json!({ "path": "page.dash" })).await.unwrap();
        let mut args = call(SHOPS);
        args["mode"] = "suggest".into();
        args["reason"] = "As you asked".into();
        let out = claude.call("draft_dashboard", args).await.unwrap();
        let id = &out["suggestions"][0];
        assert!(!claude.model().is_empty() && claude.widgets() == 0);
        let resolve = |action: &str| json!({ "path": "page.dash", "id": id, "action": action });
        match way {
            "withdrawn" => {
                let args = json!({ "path": "page.dash", "suggestion": id });
                claude.call("undo_change", args).await.unwrap();
            }
            "rejected on the page" => {
                let args = json!({ "path": "page.dash", "id": id, "accept": false });
                assert_eq!(claude.post("/suggestions/settle", args).await.0, 200);
            }
            "accepted" => {
                claude.call("resolve_suggestion", resolve("accept")).await.unwrap();
                assert!(claude.widgets() > 0 && !claude.model().is_empty());
                assert_eq!(claude.undo_on_the_page().await.1["kept"], false);
            }
            _ => drop(claude.call("resolve_suggestion", resolve("reject")).await.unwrap()),
        }
        assert_eq!(claude.widgets(), 0, "{way}");
        assert!(!claude.root.path().join("page.model").exists(), "{way}: {}", claude.model());
    }
}

#[tokio::test]
async fn a_number_says_its_formula_and_its_files() {
    let claude = Claude::new(SHOPS);
    let out = claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    assert_eq!(out["sources"]["revenue"]["from"], json!(["sales.csv"]), "{}", out["sources"]);
    assert!(out["sources"]["revenue"]["formula"].as_str().unwrap().contains("Sales[Revenue]"));

    let ids: Vec<&Value> =
        out["widgets"].as_array().unwrap().iter().map(|one| &one["id"]).collect();
    let args = json!({ "path": "page.dash", "widgets": ids, "questions": [
        { "metrics": ["revenue"], "by": ["Shops[Shop]"], "order": [{ "by": "revenue", "down": true }], "limit": 2, "total": true },
        { "metrics": ["nothing"] }] });
    let read = claude.call("read_numbers", args).await.unwrap();
    // The same numbers as the draft said, with the filters as they start.
    for (one, drafted) in
        read["numbers"].as_array().unwrap().iter().zip(out["widgets"].as_array().unwrap())
    {
        let shows = &drafted["shows"];
        match shows {
            // That one rounds them more.
            Value::Object(values) => {
                assert!(near(&one["rows"][0], &values.values().cloned().collect()), "{one}");
            }
            Value::Array(_) => assert!(near(&one["rows"], shows), "{one}"),
            _ => assert!(one.get("problem").is_some() || one.get("values").is_some(), "{one}"),
        }
    }
    let asked = &read["numbers"][ids.len()];
    assert_eq!(
        (asked["rows"].as_array().unwrap().len(), asked["columns"][1].as_str()),
        (2, Some("revenue"))
    );
    assert!(asked["total"][0].is_number() && asked["more"].as_u64() > Some(0), "{asked}");
    assert!(read["numbers"][ids.len() + 1]["problem"].is_string());
    for metric in read["sources"].as_object().unwrap().values() {
        assert!(metric["formula"].is_string() && metric["from"][0].is_string(), "{metric}");
    }

    let said = json!({ "author": { "kind": "person", "name": "Dana" }, "body": "How much?",
        "createdAt": canvas_talk::now_after(None), "toClaude": true });
    let page = claude.parts().into_keys().find_map(|p| Some(p.strip_prefix("pages/")?.to_string()));
    let fields = dash_model::Part::from([
        ("version".into(), json!(1)),
        ("status".into(), "open".into()),
        ("anchor".into(), json!({ "page": page })),
        ("comments.c-1".into(), said),
    ]);
    claude.page(&[Edit::Make { part: "comments/t".into(), fields }]).await;
    claude.call("get_feedback", json!({})).await.unwrap();
    let reply = |metric: &str| json!({ "path": "page.dash", "thread": "t", "body": "$1.", "numbersFrom": [metric] });
    let why = claude.call("reply", reply("nothing")).await.unwrap_err();
    assert!(why.contains("Nothing was sent") && why.contains("`nothing`"), "{why}");
    claude.call("reply", reply("Revenue")).await.unwrap();
    let thread = claude.parts()["comments/t"].clone();
    let body =
        thread.values().find(|one| one["author"]["kind"] == "claude").unwrap()["body"].clone();
    assert_eq!(body, "$1.\n\nRevenue: SUM(Sales[Revenue]), from sales.csv");
}

fn near(one: &Value, other: &Value) -> bool {
    match (one, other) {
        (Value::Array(one), Value::Array(other)) => {
            one.len() == other.len() && one.iter().zip(other).all(|(one, other)| near(one, other))
        }
        (Value::Number(one), Value::Number(other)) => {
            let (one, other) = (one.as_f64().unwrap(), other.as_f64().unwrap());
            (one - other).abs() <= other.abs() * 1e-5
        }
        _ => one == other,
    }
}

/// The flow runs in another canvas. Until it has, the page says so, and it sees the result as soon as it is there.
#[tokio::test]
async fn a_table_from_a_flow_waits_for_its_result() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let root = claude.root.path();
    let model = root.join("page.model");
    let text = std::fs::read_to_string(&model).unwrap();
    std::fs::write(
        &model,
        text + "\ntable Kinds from weekly.flow!all_kinds\nkinds = COUNT(Kinds)\n",
    )
    .unwrap();
    let (name, said) = claude.missing().await;
    assert_eq!(name, "Kinds");
    assert!(
        said.contains("Kinds comes from the flow `weekly.flow`, which is not there."),
        "{said}"
    );

    let results = root.join("weekly.flow/results");
    std::fs::create_dir_all(&results).unwrap();
    let said = claude.missing().await.1;
    let waits = "The table Kinds has no data yet. It comes from the step `all_kinds` of the flow `weekly.flow`, which has no result. Run the flow.";
    assert!(said.contains(waits), "{said}");
    let read = claude.call("read_data", json!({ "files": ["weekly.flow!all_kinds"] })).await;
    assert!(json!(read.unwrap()).to_string().contains("marked `@result`"));
    // The AI still has its other numbers, and hears why there are none of this table.
    let ask = |is: &str| {
        let args = json!({ "path": "page.dash", "questions": [{ "metrics": [is] }] });
        claude.call("read_numbers", args)
    };
    let read = json!(ask("sold").await.unwrap()).to_string();
    assert!(read.contains(waits) && !read.contains("not there yet"), "{read}");
    let read = format!("{:?}", ask("kinds").await);
    assert!(read.contains("The rows of Kinds are not there yet."), "{read}");

    // The rows are there first, and count only with their note.
    let rows = "vendor/canvas-design/engine/crates/canvas-source/tests/files/types-none.parquet";
    let rows = std::path::Path::new("../..").join(rows);
    std::fs::copy(rows, results.join("all-kinds.parquet")).unwrap();
    assert!(claude.missing().await.1.contains(waits));
    let mut note = canvas_model::ResultNote::new("2026-12-30T09:05:00Z");
    std::fs::write(results.join("all-kinds.json"), note.text()).unwrap();
    let (status, text) = claude.data().await;
    assert_eq!(status, 200, "{text}");
    assert!(text.contains("\"name\":\"Kinds\""));

    note.checks = Some(canvas_model::Checks::Failed);
    std::fs::write(results.join("all-kinds.json"), note.text()).unwrap();
    let read = claude.call("read_data", json!({ "files": ["weekly.flow!all_kinds"] })).await;
    let read = json!(read.unwrap()).to_string();
    assert!(
        read.contains("The checks of the step `all_kinds` of the flow `weekly.flow` failed."),
        "{read}"
    );
}

/// The result of a query is in the engine's own folder, and its rows and note carry the same id.
#[tokio::test]
async fn a_table_from_a_query_reads_rows_and_note_that_belong_together() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let root = claude.root.path();
    let model = root.join("page.model");
    let text = std::fs::read_to_string(&model).unwrap();
    let query = "\ntable Kinds from query all_kinds\nquery all_kinds\n  SELECT * FROM shops\n";
    std::fs::write(&model, text + query).unwrap();
    let said = claude.missing().await.1;
    assert!(said.contains("the query `all_kinds`, which has not run on this computer."), "{said}");

    let results = root.join(".canvas-engine/results/page.model");
    std::fs::create_dir_all(&results).unwrap();
    let rows = "vendor/canvas-design/engine/crates/canvas-source/tests/files/result.parquet";
    let rows = std::path::Path::new("../..").join(rows);
    std::fs::copy(rows, results.join("all-kinds.parquet")).unwrap();
    let mut note = canvas_model::ResultNote::new("2026-12-30T09:05:00Z");
    let mut write = |id: Option<&str>| {
        note.id = id.map(str::to_string);
        // A kind that nobody here knows, for a column that a file has as a number.
        note.columns = vec![canvas_model::ResultColumn {
            name: "Opens".into(),
            kind: canvas_model::ResultKind::Other("time".into()),
            other: Default::default(),
        }];
        std::fs::write(results.join("all-kinds.json"), note.text()).unwrap();
    };
    for old in [Some("run-0"), None] {
        write(old);
        let said = claude.missing().await.1;
        assert!(said.contains("its result is only half there"), "{said}");
    }
    write(Some("run-1"));
    let (status, text) = claude.data().await;
    assert_eq!(status, 200, "{text}");
    let tables: Value = serde_json::from_str(&text).unwrap();
    let kinds = tables["tables"].as_array().unwrap().iter().find(|t| t["name"] == "Kinds").unwrap();
    let kind = |name: &str| {
        let columns = kinds["columns"].as_array().unwrap();
        columns.iter().find(|column| column["name"] == name).unwrap()["kind"].clone()
    };
    assert_eq!((kind("Amount"), kind("Opens")), (json!("number"), json!("text")), "{kinds}");
    println!("{kinds}");
}

#[tokio::test]
async fn the_page_gets_the_data_as_it_is_now() {
    let claude = Claude::new(SHOPS);
    claude.call("draft_dashboard", call(SHOPS)).await.unwrap();
    let file = claude.root.path().join("sales.csv");
    let long = "A shop with a name that goes on and on, far past the sixty letters that are shown";
    let write = |revenue: &str, hours: u64| {
        let rows = format!(
            "Date,Shop,Line,Revenue,Orders\n2026-01-05,{long:?},\"Tea \"\"x\"\"\",{revenue},2\n2026-01-06,B,,,3\n"
        );
        std::fs::write(&file, rows).unwrap();
        let time = std::time::SystemTime::now() - std::time::Duration::from_secs(hours * 3600);
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(time).unwrap();
    };
    let sales = |text: String| {
        let all: Value = serde_json::from_str(&text).unwrap();
        let tables = all["tables"].as_array().unwrap().clone();
        tables.into_iter().find(|table| table["name"] == "Sales").unwrap()
    };
    write("10.5", 9);
    let first = claude.data().await.1;
    let stamp = |text: &str| serde_json::from_str::<Value>(text).unwrap()["stamp"].clone();
    assert!(stamp(&first).is_string());
    assert_eq!(stamp(&first), stamp(&claude.data().await.1));
    let before = stamp(&first);
    let first = sales(first);
    let values = |at: usize| first["columns"][at]["values"].clone();
    assert_eq!(values(0), json!(["2026-01-05", "2026-01-06"]));
    assert_eq!((values(2), values(3)), (json!(["Tea \"x\"", null]), json!([10.5, null])));
    assert_eq!(sales(claude.data().await.1), first);
    // Of the same size, and only later.
    write("99.5", 5);
    assert_ne!(stamp(&claude.data().await.1), before);
    assert_eq!(sales(claude.data().await.1)["columns"][3]["values"][0], 99.5);
    // One that changed only now is never kept, as it can change again within the same moment.
    write("77.5", 0);
    assert_eq!(sales(claude.data().await.1)["columns"][3]["values"][0], 77.5);
    std::fs::remove_file(&file).unwrap();
    assert_eq!(claude.missing().await.0, "Sales");

    write("10.5", 9);
    let read = claude.call("read_data", json!({ "files": ["sales.csv"] })).await.unwrap();
    let shop = &read["files"][0]["columns"][1];
    assert!(
        shop["values"][0].as_str().unwrap().ends_with('…') && shop["cut"].is_string(),
        "{shop}"
    );
    assert!(read["files"][0]["columns"][2].get("cut").is_none());
}

#[tokio::test]
async fn what_makes_numbers_wrong_without_a_word_is_said() {
    let claude = Claude::new(SHOPS);
    let mut rows = String::from("Date,Stop,Driver,Loans\n");
    for day in 0..12 {
        for (stop, loans) in [("Mill Lane", 20), ("Old Quay", 31), ("Bridge End", 12)] {
            let loans = if day == 4 { 0 } else { loans + day };
            let stop = if day == 7 && loans > 30 { "OLD  QUAY" } else { stop };
            rows += &format!("2026-03-{:02},{stop},Jo,{loans}\n", 1 + 2 * day);
        }
    }
    rows += "2026-03-24,Mill Lane,Jo,330\n2026-03-01,Mill Lane,Jo,20\n,Month total,,1200\n";
    std::fs::write(claude.root.path().join("van.csv"), rows).unwrap();
    let read =
        claude.call("read_data", json!({ "files": ["van.csv", "sales.csv"] })).await.unwrap();
    let notes = read["files"][0]["notes"].to_string();
    for part in [
        "One row is the same as an earlier row in every column: row 38",
        "One row in Stop looks like totals between the rows, and would be counted as well: “Month total”",
        "“OLD  QUAY” and “Old Quay”",
        "Loans has 330 in row 37, and the next largest is 42",
        "Loans is 0 in every row of 2026-03-09",
    ] {
        assert!(notes.contains(part), "{part}\n{notes}");
    }
    std::fs::write(
        claude.root.path().join("limits.json"),
        r#"{ "unit": "mm", "notes": ["99 = no contact"], "parts": [{ "part": "A", "limit": 2 }, { "part": "B", "limit": 3 }] }"#,
    )
    .unwrap();
    let limits = claude.call("read_data", json!({ "files": ["limits.json"] })).await.unwrap();
    assert!(limits["files"][0]["notes"].to_string().contains("99 = no contact"), "{limits}");
    assert!(read["files"][1]["notes"].is_null(), "a tidy file has no notes: {}", read["files"][1]);
}

#[tokio::test]
async fn a_headline_that_has_no_value_makes_nothing_and_a_note_stands_at_the_end() {
    let claude = Claude::new(SHOPS);
    let mut args = json!({
        "path": "page.dash", "batch": "b",
        "headline": "There were {a} orders, against {before}.",
        "note": "Two of the shops are left out.",
        "model": [
            "table Sales from sales.csv date:Date",
            "a = SUM(Sales[Orders])",
            "before = (a AT 3000 DAYS AGO) OVER ALL TO DATE",
        ],
        "questions": [{ "asks": "How many?", "metrics": ["a"], "by": ["Calendar[Month]"] }],
    });
    let why = claude.call("draft_dashboard", args.clone()).await.unwrap_err();
    assert!(why.contains("nothing to say for {before}"), "{why}");
    args["headline"] = "There were {a} orders.".into();
    let out = claude.call("draft_dashboard", args.clone()).await.unwrap();
    let last = out["widgets"].as_array().unwrap().last().unwrap();
    assert_eq!(last["words"], "Two of the shops are left out.");
    let again = claude.call("draft_dashboard", args).await.unwrap();
    assert!(again["same"].as_str().unwrap().contains("Nothing has changed"), "{again}");
}

#[tokio::test]
async fn a_page_opens_with_its_answer_and_a_new_name_reaches_it() {
    let claude = Claude::new(SHOPS);
    let mut args = json!({
        "path": "page.dash", "batch": "b",
        "headline": "Orders are {IF(orders > 1, \"many\", \"few\")}, and {orders} in all.",
        "summary": "Most came from {HIGHEST(Sales[Shop], orders)}.",
        "model": ["table Sales from sales.csv date:Date", "orders = SUM(Sales[Orders]) number"],
        "questions": [{
            "asks": "Which shop?", "metrics": ["orders"], "by": ["Sales[Shop]"],
            "title": "Orders by shop", "says": "{LOWEST(Sales[Shop], orders)} had the fewest."
        }],
    });
    let out = claude.call("draft_dashboard", args.clone()).await.unwrap();
    let all = out["widgets"].as_array().unwrap();
    let reads = |n: usize| all[n]["reads"].as_str().unwrap_or_else(|| panic!("{out}")).to_string();
    let (first, last) = (reads(0), reads(all.len() - 1));
    assert!(first.starts_with("Orders are many, and "), "{first}");
    assert!(first.contains("\nMost came from ") && !first.contains('{'), "{first}");
    assert!(last.ends_with(" had the fewest."), "{last}");
    let read = claude
        .call("read_numbers", json!({ "path": "page.dash", "widgets": ["headline"] }))
        .await
        .unwrap();
    let name = read["numbers"][0]["values"]["HIGHEST(Sales[Shop], orders)"].as_str();
    assert!(name.is_some_and(|name| first.contains(name)), "{read}");
    assert_eq!(claude.parts()["widgets/headline"]["look"], "answer");

    let renamed = json!({
        "path": "page.dash", "batch": "c", "confirmed": true,
        "rename": [{ "name": "orders", "to": "sold" }],
    });
    claude.call("change_metrics", renamed).await.unwrap();
    assert_eq!(
        claude.parts()["widgets/headline"]["words"],
        "Orders are {IF(sold > 1, \"many\", \"few\")}, and {sold} in all.\nMost came from \
         {HIGHEST(Sales[Shop], sold)}."
    );

    args["path"] = "other.dash".into();
    args["headline"] = "Orders are {IF(orders > 1, \"many\", 2)}.".into();
    let why = claude.call("draft_dashboard", args).await.unwrap_err();
    assert!(why.contains("have to be texts"), "{why}");
}

/// What the table and the widgets of a draft show, by what they answer.
fn shown<'a>(out: &'a Value, asks: &str) -> &'a Value {
    let mut all = out["widgets"].as_array().unwrap().iter();
    let own = all.find(|one| one["asks"].as_array().is_some_and(|a| a.contains(&asks.into())));
    &own.unwrap_or_else(|| panic!("{asks}: {out}"))["shows"]
}

/// Clock times, bands, a day that ends after midnight and a link by weekday, from the files as people sent them.
#[tokio::test]
async fn fields_are_worked_out_from_the_files_as_they_are() {
    let claude = Claude::new("bus-departures");
    let model = json!([
        "table Runs from departures_nov.csv date:service_date",
        "Runs[Hour] = HOUR(Runs[sched_dep])",
        "Runs[Raw] = SECONDS(Runs[sched_dep], Runs[actual_dep])",
        "Runs[Late by] = IF(Runs[Raw] < -43200, Runs[Raw] + 86400, Runs[Raw])",
        "Runs[Result] = IF(Runs[Late by] < -60, \"Early\", IF(Runs[Late by] <= 300, \"On time\", \"Late\"))",
        "timed = COUNT(Runs[Late by]) \"Timed departures\"",
        "on_time = (COUNT(Runs) WHERE Runs[Result] = \"On time\") / timed \"On time\" percent1",
        "late_by = AVERAGE(Runs[Late by]) / 60 \"Minutes late\" number2"
    ]);
    let args = json!({
        "path": "page.dash",
        "model": model,
        "filters": ["Runs[route]"],
        "questions": [
            { "asks": "How many are on time?", "metrics": ["on_time"] },
            { "asks": "How late are they by hour?", "metrics": ["late_by"], "by": ["Runs[Hour]"] },
            { "asks": "How many are early or late?", "metrics": ["timed"], "by": ["Runs[Result]"] }
        ]
    });
    let out = claude.call("draft_dashboard", args.clone()).await.unwrap();
    assert_eq!(shown(&out, "How many are on time?")["on_time"], json!(0.913644));
    let hours = shown(&out, "How late are they by hour?").as_array().unwrap();
    assert_eq!(hours[0][0], 5, "{hours:?}");
    let results = shown(&out, "How many are early or late?").as_array().unwrap();
    let names: Vec<_> = results.iter().map(|row| row[0].as_str()).collect();
    // As the formula names them, and what has no time last.
    assert_eq!(names[..3], [Some("Early"), Some("On time"), Some("Late")], "{results:?}");
    let sentences = json!(claude.parts());
    assert!(sentences.to_string().contains("by Hour"), "{sentences}");
    // The metric says itself which result it counts, so a filter for it would say 100%.
    assert!(!sentences.to_string().contains("Filter by Result"), "{sentences}");

    // One that cannot be worked out says why, also when no question has it.
    let mut wrong = args;
    wrong["model"][1] = "Runs[Hour] = HOUR(Runs[planned])".into();
    let why = claude.call("draft_dashboard", wrong).await.unwrap_err();
    assert!(why.contains("Runs[Hour]") && why.contains("planned"), "{why}");

    let claude = Claude::new("school-dinners");
    let args = json!({
        "path": "page.dash",
        "model": [
            "table Meals from meals.csv date:date",
            "table Rota from menu_rota.csv",
            "link Meals[rota_week], Calendar[Weekday], Meals[option] -> Rota[week], Rota[day], Rota[option]",
            "too_many = (SUM(Meals[cooked]) - SUM(Meals[served])) / SUM(Meals[cooked]) \"Not served\" percent1"
        ],
        "questions": [
            { "asks": "Of which do we cook too much?", "metrics": ["too_many"], "by": ["Rota[dish]"] }
        ]
    });
    let out = claude.call("draft_dashboard", args).await.unwrap();
    let dishes = shown(&out, "Of which do we cook too much?").as_array().unwrap();
    let pepper = dishes.iter().find(|row| row[0] == "Stuffed pepper").unwrap();
    assert_eq!((pepper[1].as_f64().unwrap() * 1000.0).round(), 367.0);
}

/// The model says what a column holds where its texts can mean two things, and the page has it at once.
#[tokio::test]
async fn a_line_of_the_model_settles_a_doubtful_column() {
    let claude = Claude::new(SHOPS);
    let root = claude.root.path();
    std::fs::write(
        root.join("orders.csv"),
        "Placed;Price;Code\n03/04/2027;1,250;007\n05/04/2027;0,75;8\n",
    )
    .unwrap();
    // A file that did not just change is kept in memory.
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
    let file = std::fs::File::options().write(true).open(root.join("orders.csv")).unwrap();
    file.set_modified(old).unwrap();

    let read = claude.call("read_data", json!({ "files": ["orders.csv"] })).await.unwrap();
    let doubts = read["files"][0]["columns"].to_string();
    for line in ["Table[Placed] is date, day first", "Table[Price] is number, decimal comma"] {
        assert!(doubts.contains(line), "{line}: {doubts}");
    }

    claude.call("new_dashboard", json!({ "path": "page.dash", "title": "Orders" })).await.unwrap();
    let lines = "table Orders from orders.csv\nvalue = COUNT(Orders) \"Orders\"\n";
    let args = json!({
        "path": "page.dash",
        "model": lines.lines().collect::<Vec<_>>(),
        "questions": [{ "asks": "How many orders?", "metrics": ["value"] }]
    });
    let out = claude.call("draft_dashboard", args).await.unwrap();
    assert!(out["notes"].to_string().contains("column Orders[Placed] is date"), "{}", out["notes"]);
    let columns = async || {
        let data: Value = serde_json::from_str(&claude.data().await.1).unwrap();
        data["tables"][0]["columns"].clone()
    };
    let before = columns().await;
    assert_eq!((&before[0]["kind"], &before[1]["kind"]), (&json!("text"), &json!("text")));
    assert!(before[0]["doubt"].as_str().unwrap().contains("day first or month first"), "{before}");

    let model = claude.model()
        + "column Orders[Placed] is date, day first\ncolumn Orders[Price] is number, decimal comma\n";
    std::fs::write(root.join("page.model"), model).unwrap();
    let after = columns().await;
    assert_eq!(after[0]["values"], json!(["2027-04-03", "2027-04-05"]));
    assert_eq!(after[1]["values"], json!([1.25, 0.75]));
    assert!(after[0].get("doubt").is_none() && after[2].get("doubt").is_some(), "{after}");
}

/// How old each episode was, from the list of episodes, so that all are measured over the same weeks. Its dates are of two
/// kinds, and one is a word.
#[tokio::test]
async fn a_field_reaches_over_a_link() {
    let claude = Claude::new("podcast-growth");
    let write = |name: &str, text: &str| std::fs::write(claude.root.path().join(name), text);
    write(
        "weeks.csv",
        "Week,Episode,Downloads\n2027-01-04,1,50\n2027-02-08,1,7\n2027-02-08,2,60\n",
    )
    .unwrap();
    let list = "Episode,Out,Length\n1,04/01/2027,55 min\n2,8 Feb 2027,1 h 5\n3,not yet,\n4,09/02/2027,\n\
                5,10/02/2027,\n6,11/02/2027,\n7,12/02/2027,\n";
    write("list.csv", list).unwrap();
    let read = claude.call("read_data", json!({ "files": ["list.csv"] })).await.unwrap();
    let doubt = read["files"][0]["columns"][1]["doubt"].as_str().unwrap().to_string();
    assert!(doubt.contains("`column Table[Out] is date, day first, empty \"n/a\"`"), "{doubt}");
    let args = json!({
        "path": "page.dash",
        "model": [
            "table Downloads from weeks.csv date:Week",
            "table Episodes from list.csv",
            "column Episodes[Out] is date, day first, empty \"not yet\"",
            "link Downloads[Episode] -> Episodes[Episode]",
            "Downloads[Age] = Downloads[Week] - Episodes[Out]",
            "Episodes[Kind] = IF(SECONDS(Episodes[Length]) <= 3600, \"To an hour\", \"Over an hour\")",
            "first_weeks = SUM(Downloads[Downloads] WHERE Downloads[Age] < 28) \"First four weeks\""
        ],
        "questions": [
            { "asks": "Which kind does best?", "metrics": ["first_weeks"], "by": ["Episodes[Kind]"] }
        ]
    });
    let out = claude.call("draft_dashboard", args).await.unwrap();
    let kinds = shown(&out, "Which kind does best?");
    assert_eq!(kinds, &json!([["To an hour", 50], ["Over an hour", 60]]), "{out}");
}

#[tokio::test]
async fn what_a_sheet_does_to_codes_times_and_units_is_said() {
    let claude = Claude::new(SHOPS);
    let mut rows = String::from("Read on,Meter,Tag,Alarm,Pain,Weight,Damp\n");
    for day in 0..40 {
        let date = |day: i32| format!("2026-{:02}-{:02}", 3 + day / 28, 1 + day % 28);
        // Nobody read anything for 20 days, and one meter stood still for four.
        let on = date(if day < 25 { day } else { day + 20 });
        for (n, meter) in ["N", "S"].into_iter().enumerate() {
            let tag = if day == 9 { (300 + n).to_string() } else { format!("{:04}", 210 + day) };
            let alarm = if day > 34 { format!("19{day}") } else { format!("07:{:02}", 10 + day) };
            let weight = if day == 3 { 5700.0 + n as f64 } else { 5.0 + f64::from(day) / 40.0 };
            let damp = if n == 0 && (10..14).contains(&day) { 0 } else { 80 + day };
            for _ in 0..2 {
                rows += &format!("{on},{meter},{tag},{alarm},{}/10,{weight},{damp}\n", 1 + day % 9);
            }
        }
    }
    std::fs::write(claude.root.path().join("log.csv"), rows).unwrap();
    std::fs::write(
        claude.root.path().join("weeks.csv"),
        "1,5.86,5.73,5.62\n2,5.8,5.7,5.6\n3,5.9,5.8,5.7\n",
    )
    .unwrap();
    let read =
        claude.call("read_data", json!({ "files": ["log.csv", "weeks.csv"] })).await.unwrap();
    let notes = read["files"][0]["notes"].to_string();
    for part in [
        "Tag has codes of 4 digits, and 2 are shorter: “300”, “301”",
        "Pain holds marks out of 10 as text",
        "Alarm has 20 times without the colon that the others have: “1935” in row 141",
        "Weight has 156 numbers from 5 to 5.975 and 4 from 5700 to 5701",
        "Damp is 0 in every row of N on 2026-03-11 to 2026-03-14",
        "Read on has no row from 2026-03-26 to 2026-04-17",
    ] {
        assert!(notes.contains(part), "{part}\n{notes}");
    }
    let weeks = read["files"][1]["notes"].to_string();
    assert!(weeks.contains("taken for the header looks like data: 1, 5.86"), "{weeks}");
}

/// Two groups side by side stay as they are when a row of one of them is clicked, and what a list holds can come over.
#[tokio::test]
async fn a_comparison_does_not_follow_a_click_on_one_side_of_it() {
    let claude = Claude::new(SHOPS);
    let root = claude.root.path();
    let batches = "Batch,Cave,Lost\n1,North,9\n2,South,13\n3,North,10\n4,South,14\n";
    std::fs::write(root.join("batches.csv"), batches).unwrap();
    std::fs::write(root.join("caves.csv"), "Cave,Keeper,Meter\nNorth,Ada,N\nSouth,Bo,S\n").unwrap();
    let model = [
        "table Batches from batches.csv",
        "table Caves from caves.csv",
        "link Batches[Cave] -> Caves[Cave]",
        "lost = AVERAGE(Batches[Lost]) \"Lost\"",
        "lost_north = lost WHERE Caves[Cave] = \"North\" \"Lost in the north\"",
        "lost_south = lost WHERE Caves[Cave] = \"South\" \"Lost in the south\"",
    ];
    let mut args = json!({
        "path": "page.dash", "batch": "b", "model": model,
        "headline": "The south lost {lost_south}, and the north {lost_north}.",
        "questions": [
            { "asks": "South?", "metrics": ["lost_south"] },
            { "asks": "North?", "metrics": ["lost_north"] },
            { "asks": "All?", "metrics": ["lost"] },
            { "asks": "Which?", "metrics": ["lost"], "by": ["Batches[Batch]"], "for": "exact", "title": "Each batch" },
        ],
    });
    let out = claude.call("draft_dashboard", args.clone()).await.unwrap();
    let deaf: Vec<bool> = out["widgets"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|one| one.get("field").is_none())
        .map(|one| one["ignores"] == json!(["clicks"]))
        .collect();
    assert_eq!(deaf, [true, true, true, false, false], "{out}");
    assert_eq!(claude.parts()["widgets/headline"]["ignores"], json!(["clicks"]));
    let filters: Vec<&Value> =
        out["widgets"].as_array().unwrap().iter().filter_map(|one| one.get("field")).collect();
    assert_eq!(filters, [&json!("Caves[Keeper]")], "the meter only holds the link");

    args["model"]
        .as_array_mut()
        .unwrap()
        .push(json!("keepers = COUNT(Caves WHERE Batches[Lost] > 9)"));
    let why = claude.call("draft_dashboard", args).await.unwrap_err();
    assert!(why.contains("Caves has no link to Batches"), "{why}");
    let line = json!({ "path": "page.dash", "metrics": ["Batches[Keeper] = Caves[Keeper]"] });
    let why = claude.call("change_metrics", line).await.unwrap_err();
    assert!(why.contains("line of the model, and no metric"), "{why}");
}

#[tokio::test]
async fn marks_become_numbers_in_the_model() {
    let claude = Claude::new(SHOPS);
    std::fs::write(claude.root.path().join("diary.csv"), "Day,Pain\n1,4/10\n2,6/10\n3,5/10\n")
        .unwrap();
    let args = json!({
        "path": "page.dash", "batch": "b",
        "model": [
            "table Diary from diary.csv",
            "Diary[Mark] = IF(Diary[Pain] = \"4/10\", 4, IF(Diary[Pain] = \"5/10\", 5, IF(Diary[Pain] = \"6/10\", 6)))",
            "pain = AVERAGE(Diary[Mark]) \"Average pain\" number1",
        ],
        "questions": [{ "asks": "How bad?", "metrics": ["pain"] }],
    });
    let out = claude.call("draft_dashboard", args).await.unwrap();
    assert_eq!(shown(&out, "How bad?")["pain"], 5, "{out}");
}

#[tokio::test]
async fn inputs_get_sliders_and_scenarios_stand_side_by_side() {
    let claude = Claude::new(SHOPS);
    let mut args = call(SHOPS);
    let model = args["model"].as_array_mut().unwrap();
    model.extend([
        json!("input price_rise = 0 from -0.2 to 0.3 step 0.01 \"Price rise\" percent"),
        json!("input unused = 5 from 0 to 10 step 1 \"Unused\""),
        json!("planned = revenue * (1 + price_rise) \"Planned revenue\" currency good:up"),
        json!("scenario \"Bold\" price_rise 0.1"),
    ]);
    let year = json!(["Calendar[Year] = 2026"]);
    args["questions"].as_array_mut().unwrap().extend([
        json!({ "asks": "What do we plan?", "metrics": ["planned"], "where": year }),
        json!({ "asks": "What do the scenarios bring?", "metrics": ["planned", "revenue"], "where": year, "by": ["Inputs[Scenario]"],
            "for": "exact", "title": "The scenarios" }),
        json!({ "asks": "And by shop?", "metrics": ["planned"], "where": year, "by": ["Shops[Shop]", "Inputs[Scenario]"], "title": "Each shop" }),
    ]);
    let out = claude.call("draft_dashboard", args).await.unwrap();
    let widgets = out["widgets"].as_array().unwrap();
    let sliders: Vec<&Value> = widgets
        .iter()
        .filter(|one| one["sentence"].as_str().is_some_and(|text| text.starts_with("Set ")))
        .collect();
    assert_eq!(sliders.len(), 1, "one that moves nothing is left out");
    assert_eq!(sliders[0]["sentence"], "Set Price rise as a slider");
    assert_eq!(out["whatIf"]["scenarios"]["Bold"]["price_rise"], 0.1);
    assert_eq!(out["sources"]["planned"]["movedBy"], json!(["price_rise"]));
    let rows = shown(&out, "What do the scenarios bring?").as_array().unwrap();
    let number = |row: usize, at: usize| rows[row][at].as_f64().unwrap();
    assert_eq!((&rows[0][0], &rows[1][0], rows.len()), (&json!("Base"), &json!("Bold"), 2));
    assert!((number(1, 1) / number(0, 1) - 1.1).abs() < 1e-4, "{rows:?}");
    assert_eq!(number(1, 2), number(0, 2));
    let filters = widgets.iter().filter_map(|one| one["field"].as_str());
    assert!(filters.clone().all(|field| field != "Inputs[Scenario]"));

    let change = |mut args: Value| {
        args["path"] = "page.dash".into();
        claude.call("change_metrics", args)
    };
    let low = json!({ "metrics": ["scenario \"Low\" price_rise -0.05"] });
    let made = change(low).await.unwrap();
    assert_eq!(made["whatIf"]["scenarios"]["Low"]["price_rise"], -0.05);
    let other = json!(["scenario \"Low\" price_rise -0.1"]);
    let why = change(json!({ "metrics": other })).await.unwrap_err();
    assert!(why.contains("confirmed"), "{why}");
    change(json!({ "remove": ["price_rise"], "confirmed": true })).await.unwrap_err();
    change(json!({ "remove": ["Low", "unused"], "confirmed": true })).await.unwrap();
    assert!(!claude.model().contains("Low") && !claude.model().contains("unused"));

    let base = number(0, 1);
    let read = json!({ "path": "page.dash",
        "questions": [{ "metrics": ["planned"], "where": year, "inputs": { "price_rise": 0.05 } }],
        "reach": [
            { "metric": "planned", "goal": base * 1.2, "where": year, "input": "price_rise" },
            { "metric": "planned", "goal": base * 9.0, "where": year, "input": "price_rise" },
            { "metric": "revenue", "goal": 1, "input": "price_rise" }
        ] });
    let read = claude.call("read_numbers", read).await.unwrap();
    let near = |one: &Value, to: f64| (one.as_f64().unwrap() / to - 1.0).abs() < 1e-4;
    let found = &read["numbers"];
    assert!(near(&found[0]["rows"][0][0], base * 1.05), "{found}");
    assert!(found[1]["reached"] == true && near(&found[1]["at"], 0.2), "{found}");
    assert!(found[2]["reached"] == false && near(&found[2]["at"], 0.3), "{found}");
    assert!(found[3]["why"].as_str().unwrap().contains("does not go by"), "{found}");

    let page = sliders[0]["id"].clone();
    let start =
        json!({ "path": "page.dash", "reason": "x", "widgets": [{ "id": page, "start": [1] }] });
    let why = claude.call("change_widgets", start).await.unwrap_err();
    assert!(why.contains("change_metrics"), "{why}");
}

const REGIONS: &str = "Shop,Region,Town,Opened\nHarbour,North,Haven,2019-03-01\nMarket,North,Mill,2020-04-01\nStation,South,Ferry,2021-05-01\nMuseum,South,Ferry,2022-06-01\n";

/// A dashboard on the sales alone, as somebody drafted it before there was a list of shops.
async fn sales_alone() -> (Claude, Vec<String>) {
    let claude = Claude::new(SHOPS);
    let root = claude.root.path();
    let sales = std::fs::read_to_string(root.join("sales.csv")).unwrap();
    let shop = |line: &str| line.split(',').nth(1).unwrap_or_default().to_string();
    let mut shops: Vec<String> = sales.lines().skip(1).map(shop).collect();
    shops.sort();
    shops.dedup();
    let mut list = String::from("Shop,Region,Town\n");
    for (at, shop) in shops.iter().enumerate() {
        list += &format!("{shop},{},Town {at}\n", if at % 2 == 0 { "North" } else { "South" });
    }
    std::fs::write(root.join("places.csv"), list).unwrap();
    let args = json!({ "path": "page.dash", "batch": "first",
        "model": ["table Sales from sales.csv date:Date", "revenue = SUM(Sales[Revenue]) \"Revenue\" currency"],
        "questions": [{ "asks": "How much?", "metrics": ["revenue"], "by": ["Sales[Shop]"], "title": "The shops" }] });
    claude.call("draft_dashboard", args).await.unwrap();
    (claude, shops)
}

impl Claude {
    async fn under(&self, args: Value) -> Result<Value, String> {
        let mut args = args;
        args["path"] = "page.dash".into();
        self.call("change_model", args).await
    }
}

#[tokio::test]
async fn the_data_under_a_dashboard_that_is_there_can_grow_and_go_back() {
    let (claude, shops) = sales_alone().await;
    let (parts, was) = (claude.parts(), claude.model());
    let made = claude
        .under(json!({ "batch": "b", "lines": [
            "level Sales[Region] > Sales[Shop] \"Places\"",
            "Sales[Half] = Sales[Revenue] / 2",
            "Sales[Region] = Places[Region]",
            "link Sales[Shop] -> Places[Shop]",
            "table Places from places.csv",
        ] }))
        .await
        .unwrap();
    assert_eq!(made["tables"][0]["rows"], shops.len(), "{made}");
    assert_eq!(made["links"][0]["withoutMatch"], 0, "{made}");
    assert_eq!(made["fields"][0]["filled"], made["fields"][0]["rows"], "{made}");
    assert!(made.get("moved").is_none(), "{made}");
    // A linked column is the one that it leads to.
    assert!(claude.model().contains("level Sales[Region] > Places[Shop] \"Places\""));
    let metric = json!({ "path": "page.dash", "batch": "b", "metrics": ["half = SUM(Sales[Half]) \"Half\""] });
    claude.call("change_metrics", metric).await.unwrap();
    let ask = json!({ "path": "page.dash", "questions": [{ "metrics": ["half"], "by": ["Places[Region]"] }] });
    let read = claude.call("read_numbers", ask).await.unwrap();
    assert_eq!(read["numbers"][0]["rows"].as_array().unwrap().len(), 2, "{read}");
    assert_eq!(claude.parts(), parts, "the page stays as it is");

    assert_eq!(claude.undo_on_the_page().await, (200, json!({ "undone": "c2", "kept": false })));
    assert_eq!((claude.model(), claude.parts()), (was, parts));
}

#[tokio::test]
async fn what_is_wrong_with_the_data_is_said_and_nothing_changes() {
    let (claude, _) = sales_alone().await;
    let places = "table Places from places.csv";
    let link = "link Sales[Shop] -> Places[Shop]";
    claude
        .under(json!({ "lines": [places, link, "level Places[Region] > Places[Shop] \"Places\""] }))
        .await
        .unwrap();
    std::fs::write(claude.root.path().join("shops.csv"), REGIONS).unwrap();
    std::fs::write(claude.root.path().join("days.csv"), "Shop,Kind\nHarbour,a\nHarbour,b\n")
        .unwrap();
    let was = claude.model();
    for (lines, says) in [
        (json!(["table Gone from gone.csv"]), "gone.csv"),
        (json!(["table Days from days.csv", "link Sales[Shop] -> Days[Shop]"]), "more than once"),
        (json!(["Sales[Bad] = Sales[Nothing] * 2"]), "Nothing"),
        (
            json!([
                "table Shops from shops.csv",
                "link Sales[Shop] -> Shops[Shop]",
                "link Places[Shop] -> Shops[Shop]"
            ]),
            "two ways",
        ),
        (
            json!(["level Places[Town] > Places[Region]", "level Places[Shop] > Places[Town]"]),
            "into itself",
        ),
        (json!(["level Sales[Date] > Places[Shop]"]), "Dates go from year to day"),
        (json!(["table Shops from shops.csv", "level Shops[Region] > Places[Shop]"]), "together"),
        (json!(["revenue = 1"]), "change_metrics"),
        (json!(["verified revenue by \"Dana\" on 2026-12-30 as b7933bf4d26130e8"]), "not one line"),
        (json!([places]), "already"),
        (json!(["not a line"]), "not a line"),
    ] {
        let why = claude.under(json!({ "lines": lines, "confirmed": true })).await.unwrap_err();
        assert!(why.contains(says), "{lines}: {why}");
        assert_eq!(claude.model(), was, "{lines}");
    }
    let why = claude.under(json!({ "remove": ["Sales"], "confirmed": true })).await.unwrap_err();
    assert!(why.contains("revenue"), "{why}");
    let why = claude.under(json!({ "remove": ["Nowhere"], "confirmed": true })).await.unwrap_err();
    assert!(why.contains("Nowhere"), "{why}");
    assert_eq!(claude.model(), was);
}

#[tokio::test]
async fn a_shop_with_two_tags_counts_under_both_and_once_in_the_total() {
    let (claude, _) = sales_alone().await;
    let tags = "Shop,Tag\nHarbor,Old\nHarbor,Large\nNowhere,Old\n";
    std::fs::write(claude.root.path().join("tags.csv"), tags).unwrap();
    let table = "table Tags from tags.csv";
    // The refusal says how to write it.
    let plain = json!({ "lines": [table, "link Sales[Shop] -> Tags[Shop]"] });
    let why = claude.under(plain).await.unwrap_err();
    assert!(why.contains("more than once") && why.contains("<->"), "{why}");

    let made = claude
        .under(json!({ "batch": "t", "lines": [table, "link Sales[Shop] <-> Tags[Shop]"] }))
        .await
        .unwrap();
    let link = &made["links"][0];
    assert_eq!(link["mostMatches"], 2, "{made}");
    assert!(link["matchSeveral"].as_u64().unwrap() > 0, "{made}");
    assert_eq!(link["otherWay"]["withoutMatch"], 1, "{made}");
    let ask = json!({ "path": "page.dash",
        "questions": [{ "metrics": ["revenue"], "by": ["Tags[Tag]"], "total": true }] });
    let read = claude.call("read_numbers", ask).await.unwrap();
    assert!(read.to_string().contains("count for more than one Tags[Tag]"), "{read}");

    // Another link that leads there would leave two answers to one question.
    std::fs::write(claude.root.path().join("shops.csv"), REGIONS).unwrap();
    let shops = json!([
        "table Shops from shops.csv",
        "link Sales[Shop] -> Shops[Shop]",
        "link Shops[Shop] <-> Tags[Shop]",
    ]);
    let why = claude.under(json!({ "lines": shops, "confirmed": true })).await.unwrap_err();
    assert!(why.contains("two ways"), "{why}");
}

#[tokio::test]
async fn data_that_is_there_changes_only_when_the_person_asked() {
    let (claude, _) = sales_alone().await;
    let own = json!({ "lines": ["table Places from places.csv", "link Sales[Shop] -> Places[Shop]",
        "level Places[Region] > Places[Shop] \"Places\"", "Sales[Half] = Sales[Revenue] / 2"] });
    claude.under(own).await.unwrap();
    let metric = json!({ "path": "page.dash", "metrics": ["half = SUM(Sales[Half]) \"Half\""] });
    claude.call("change_metrics", metric).await.unwrap();
    let was = claude.model();
    for args in [
        json!({ "remove": ["level Places[Region] > Places[Shop] \"Places\""] }),
        json!({ "remove": ["Places"] }),
        json!({ "lines": ["Sales[Half] = Sales[Revenue] / 3"] }),
        json!({ "rename": [{ "name": "Sales[Half]", "to": "Third" }] }),
        json!({ "lines": ["currency EUR"] }),
    ] {
        let why = claude.under(args.clone()).await.unwrap_err();
        let is_two = args["remove"][0] == "Places";
        assert!(why.contains(if is_two { "two things" } else { "confirmed" }), "{args}: {why}");
        assert_eq!(claude.model(), was);
    }
    // A new name reaches the metric, and the table takes its link and its hierarchy along.
    let args = json!({ "confirmed": true, "rename": [{ "name": "Sales[Half]", "to": "Part" }], "remove": ["table Places from places.csv"] });
    let made = claude.under(args).await.unwrap();
    let model = claude.model();
    assert!(model.contains("half = SUM(Sales[Part])") && !model.contains("Places"), "{model}");
    assert_eq!(made["before"].as_array().unwrap().len(), 4, "{made}");
    let why =
        claude.under(json!({ "remove": ["Sales[Part]"], "confirmed": true })).await.unwrap_err();
    assert!(why.contains("half"), "{why}");
    claude
        .call("undo_change", json!({ "path": "page.dash", "change": made["change"] }))
        .await
        .unwrap();
    let sorted = |text: String| {
        let mut all: Vec<String> =
            text.lines().map(String::from).filter(|one| !one.is_empty()).collect();
        all.sort();
        all
    };
    assert_eq!(sorted(claude.model()), sorted(was));
}

#[tokio::test]
async fn a_change_that_moves_numbers_goes_back_whole() {
    let (claude, _) = sales_alone().await;
    let was = claude.model();
    let why = claude.under(json!({ "lines": ["currency EUR"] })).await.unwrap_err();
    assert!(why.contains("revenue"), "{why}");
    let made = claude.under(json!({ "lines": ["currency EUR"], "confirmed": true })).await.unwrap();
    assert_eq!(made["moved"], json!(["revenue"]));
    assert_eq!(claude.undo_on_the_page().await.1["kept"], false);
    assert_eq!(claude.model(), was);
}

#[tokio::test]
async fn a_widget_keeps_the_data_that_it_shows() {
    let (claude, _) = sales_alone().await;
    let own =
        json!({ "lines": ["table Places from places.csv", "link Sales[Shop] -> Places[Shop]"] });
    claude.under(own).await.unwrap();
    let page = claude.parts().into_keys().find_map(|p| Some(p.strip_prefix("pages/")?.to_string()));
    let args = json!({ "path": "page.dash", "page": page, "widgets": [{ "sentence": "Show Revenue by Region as bars" }] });
    claude.call("add_widgets", args).await.unwrap();
    let was = claude.model();
    let why = claude.under(json!({ "remove": ["Places"], "confirmed": true })).await.unwrap_err();
    assert!(why.contains("Show Revenue by Region as bars"), "{why}");
    assert_eq!(claude.model(), was);
}

#[tokio::test]
async fn an_empty_dashboard_gets_its_first_data() {
    let claude = Claude::new(SHOPS);
    claude.call("new_dashboard", json!({ "path": "page.dash" })).await.unwrap();
    let parts = claude.parts();
    claude.under(json!({ "lines": ["table Gone from gone.csv"] })).await.unwrap_err();
    assert!(!claude.root.path().join("page.model").exists());
    claude.under(json!({ "lines": ["table Sales from sales.csv date:Date"] })).await.unwrap();
    assert_eq!(claude.parts()["dashboard"]["model"], "page.model");
    assert!(claude.model().contains("table Sales from sales.csv"));
    assert_eq!(claude.undo_on_the_page().await, (200, json!({ "undone": "c1", "kept": false })));
    assert_eq!(claude.parts(), parts);
    assert!(!claude.root.path().join("page.model").exists());
}

#[tokio::test]
async fn a_table_with_a_column_of_the_same_name_leaves_the_widgets_alone() {
    let (claude, _) = sales_alone().await;
    let id = claude.parts().into_iter().find_map(|(name, part)| {
        let is_chart = part.get("sentence")?.as_str()?.starts_with("Show ");
        is_chart.then(|| name.strip_prefix("widgets/").unwrap().to_string())
    });
    let ask = json!({ "path": "page.dash", "widgets": [id] });
    let was = claude.call("read_numbers", ask.clone()).await.unwrap()["numbers"].clone();
    claude.under(json!({ "lines": ["table Places from places.csv"] })).await.unwrap();
    assert_eq!(claude.call("read_numbers", ask.clone()).await.unwrap()["numbers"], was);
    claude.under(json!({ "lines": ["link Sales[Shop] -> Places[Shop]"] })).await.unwrap();
    let now = claude.call("read_numbers", ask).await.unwrap()["numbers"].clone();
    assert_eq!(now[0]["rows"], was[0]["rows"], "{now}");
    assert!(was[0]["rows"].as_array().unwrap().len() > 2, "{was}");
}

#[tokio::test]
async fn a_file_that_moved_is_named_anew_and_holds_up_no_other_change() {
    let (claude, _) = sales_alone().await;
    let root = claude.root.path();
    let lines = ["table Places from places.csv", "link Sales[Shop] -> Places[Shop]"];
    claude.under(json!({ "batch": "b", "lines": lines })).await.unwrap();
    std::fs::rename(root.join("places.csv"), root.join("moved.csv")).unwrap();

    let half = json!({ "batch": "b", "lines": ["Sales[Half] = Sales[Revenue] / 2"] });
    claude.under(half).await.unwrap();
    let moved =
        json!({ "batch": "b", "lines": ["table Places from moved.csv"], "confirmed": true });
    let made = claude.under(moved).await.unwrap();
    assert_eq!(made["links"].as_array().map_or(0, Vec::len), 0, "{made}");
    assert!(claude.model().contains("moved.csv") && claude.model().contains("Half"));

    // What a widget shows from a table that can be read is still kept.
    std::fs::remove_file(root.join("moved.csv")).unwrap();
    let gone = json!({ "batch": "b", "remove": ["Sales"], "confirmed": true });
    assert!(claude.under(gone).await.is_err());
}

#[tokio::test]
async fn a_link_that_went_wrong_holds_up_no_other_change() {
    let (claude, shops) = sales_alone().await;
    let root = claude.root.path();
    let list = std::fs::read_to_string(root.join("places.csv")).unwrap();
    std::fs::write(root.join("others.csv"), &list).unwrap();
    let lines = [
        "table Places from places.csv",
        "link Sales[Shop] -> Places[Shop]",
        "table Others from others.csv",
        "link Sales[Shop] -> Others[Shop]",
    ];
    claude.under(json!({ "batch": "b", "lines": lines })).await.unwrap();
    let twice = format!("{list}{},North,Again\n", shops[0]);
    std::fs::write(root.join("places.csv"), &twice).unwrap();
    std::fs::write(root.join("others.csv"), &twice).unwrap();

    let half = json!({ "batch": "b", "lines": ["Sales[Half] = Sales[Revenue] / 2"] });
    claude.under(half).await.unwrap();
    // One of the two is put right, and the other one stays as it was.
    let args =
        json!({ "batch": "b", "remove": ["link Sales[Shop] -> Others[Shop]"], "confirmed": true });
    claude.under(args).await.unwrap();
    assert!(claude.model().contains("Places[Shop]") && !claude.model().contains("-> Others"));

    // A new link that does not fit is refused as before.
    let args = json!({ "batch": "b", "lines": ["link Sales[Shop] -> Others[Shop]"] });
    let why = claude.under(args).await.unwrap_err();
    assert!(why.contains("Others[Shop]") && !why.contains("Places[Shop]"), "{why}");
}
