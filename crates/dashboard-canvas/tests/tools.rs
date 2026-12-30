//! Claude's tools on a real engine, and what the page and the hooks make of them.

use std::path::Path;
use std::sync::Arc;

use canvas_engine::axum::body::{Body, to_bytes};
use canvas_engine::axum::http::Request;
use canvas_engine::{Engine, EngineConfig, Fonts, Module};
use dash_model::{Edit, Part};
use dashboard_canvas::live::{read, write};
use dashboard_canvas::store::Folder;
use dashboard_canvas::{DashboardModule, hooks};
use serde_json::{Value, json};
use tower::ServiceExt;

const PATH: &str = "shops.dash";
const CHART: &str = "revenue-by-month";

struct Claude {
    root: tempfile::TempDir,
    engine: Arc<Engine>,
    module: DashboardModule,
}

fn copy(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let to = to.join(entry.file_name());
        match entry.path().is_dir() {
            true => copy(&entry.path(), &to),
            false => drop(std::fs::copy(entry.path(), to).unwrap()),
        }
    }
}

impl Claude {
    /// With the example as [`PATH`].
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let example =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/harbour-shops.dash");
        copy(&example, &root.path().join(PATH));
        let mut config = EngineConfig::from_env("dashboard-canvas-test", "0.1.0", "test", 0);
        config.root = root.path().to_path_buf();
        config.state_dir = root.path().join(".dashboard-canvas");
        let module = DashboardModule::new(root.path(), &config.state_dir);
        let engine = Engine::new(config, vec![Arc::new(module.clone())], Fonts::new()).unwrap();
        Self { root, engine, module }
    }

    async fn try_call(&self, name: &str, mut args: Value) -> Result<Value, String> {
        if name != "list_dashboards" && args.get("path").is_none() {
            args["path"] = PATH.into();
        }
        let out = self.module.call(&self.engine, name, args).await.map_err(|err| err.0)?;
        Ok(out.structured.unwrap())
    }

    async fn call(&self, name: &str, args: Value) -> Value {
        self.try_call(name, args).await.unwrap_or_else(|why| panic!("{name}: {why}"))
    }

    /// What the person changes on the page.
    async fn page(&self, edits: &[Edit]) {
        let live = self.engine.docs.open(&format!("dashboard:{PATH}")).await.unwrap();
        write(live.doc(), "peer:1", edits);
        self.engine.docs.flush(&live.key).await.unwrap();
    }

    /// The files, which are what the live document has.
    fn files(&self) -> dash_model::Parts {
        let parts = Folder::read(&self.root.path().join(PATH)).unwrap().parts;
        let live = self.engine.docs.get(&format!("dashboard:{PATH}")).unwrap();
        assert_eq!(read(live.doc()).0, parts);
        parts
    }

    fn presence(&self) -> Value {
        let live = self.engine.docs.get(&format!("dashboard:{PATH}")).unwrap();
        live.awareness().state(live.awareness().client_id()).unwrap()
    }

    async fn undo_on_the_page(&self) -> (u16, String) {
        let request = Request::post("/claude/undo").header("content-type", "application/json");
        let request = request.body(Body::from(json!({ "path": PATH }).to_string())).unwrap();
        let answer = self.module.routes(self.engine.clone()).oneshot(request).await.unwrap();
        let status = answer.status().as_u16();
        let bytes = to_bytes(answer.into_body(), 1 << 20).await.unwrap();
        (status, String::from_utf8(bytes.to_vec()).unwrap())
    }

    fn hook(&self, event: &str) -> Option<String> {
        let web = self.root.path().join("web");
        std::fs::create_dir_all(&web).unwrap();
        std::fs::write(web.join("index.html"), "").unwrap();
        let state = self.root.path().join(".dashboard-canvas");
        let input = json!({ "session_id": "s" });
        let out = hooks::run(event, &input, self.root.path(), &state, Some(&web))?;
        Some(out["hookSpecificOutput"]["additionalContext"].as_str().unwrap().to_string())
    }
}

fn comment(thread: &str, id: &str, body: &str) -> Edit {
    let said = json!({ "author": { "kind": "person", "name": "Dana" }, "body": body,
        "createdAt": canvas_talk::now_after(None), "toClaude": true });
    Edit::Set { part: format!("comments/{thread}"), field: format!("comments.{id}"), value: said }
}

fn thread(id: &str, anchor: Value, body: &str) -> [Edit; 2] {
    let fields = Part::from([
        ("version".into(), json!(1)),
        ("status".into(), "open".into()),
        ("anchor".into(), anchor),
    ]);
    [Edit::Make { part: format!("comments/{id}"), fields }, comment(id, "c-1", body)]
}

#[tokio::test]
async fn a_dashboard_is_found_opened_and_read() {
    let claude = Claude::new();
    let all = claude.call("list_dashboards", json!({})).await;
    assert_eq!(
        all["dashboards"],
        json!([{ "path": PATH, "title": "Harbour shops", "openSuggestions": 1, "commentsForYou": 1 }])
    );
    let open = claude.call("open_dashboard", json!({ "path": "./shops.dash/" })).await;
    assert!(open["canvas"].as_str().unwrap().contains("dashboard=shops.dash"));
    assert_eq!(open["pages"][0]["title"], "Overview");
    assert_eq!(
        open["pages"][0]["widgets"][0],
        json!({ "id": "headline", "name": "Revenue is {gap} against target so far." })
    );

    let page = claude.call("read_dashboard", json!({ "page": "overview" })).await;
    let ids: Vec<_> =
        page["pages"][0]["widgets"].as_array().unwrap().iter().map(|w| &w["id"]).collect();
    assert_eq!(ids, ["headline", "year", "revenue", "profit", CHART, "holiday-note"]);
    assert_eq!(page["pages"].as_array().unwrap().len(), 1);
    assert_eq!(page["pages"][0]["widgets"][4]["chart"]["labels"]["show"], "ends");
    assert_eq!(page["suggestions"][0]["changes"][0]["stands"], "open");
    assert_eq!(
        claude.presence()["claude"],
        json!({ "status": "Reading Overview", "page": "overview" })
    );
    let one = claude.call("read_dashboard", json!({ "widgets": [CHART], "suggested": true })).await;
    assert_eq!(one["pages"][0]["widgets"][0]["title"], "The gap to target closed in June");
    for (args, words) in [
        (json!({ "page": "x" }), "no page `x`"),
        (json!({ "widgets": ["x"] }), "no widget `x`"),
        (json!({ "path": "../shops.dash" }), "is no dashboard"),
        (json!({ "path": "none.dash" }), "cannot be opened"),
        (json!({ "pages": [] }), "means nothing here"),
    ] {
        let why = claude.try_call("read_dashboard", args).await.unwrap_err();
        assert!(why.contains(words), "{why}");
    }
}

#[tokio::test]
async fn a_dashboard_without_a_title_is_called_after_its_path() {
    let claude = Claude::new();
    let title = async |args: Value| claude.call("new_dashboard", args).await["title"].clone();
    assert_eq!(title(json!({ "path": "reports/spring_sale-2.dash" })).await, "Spring sale 2");
    assert_eq!(title(json!({ "path": "blank.dash", "title": " " })).await, "Blank");
    assert_eq!(title(json!({ "path": "named.dash", "title": "Costs" })).await, "Costs");
}

#[tokio::test]
async fn one_call_builds_a_whole_page_and_the_person_takes_it_back() {
    let claude = Claude::new();
    let before = claude.files_after_opening().await;
    let made = claude
        .call(
            "add_widgets",
            json!({ "newPage": { "title": "Costs", "after": "overview" }, "widgets": [
                { "words": "Rent is the largest cost." },
                { "sentence": "Show Rent as a big number", "place": { "w": 12, "h": 8 } },
                { "sentence": "Show Wages as a big number", "place": { "w": 12, "h": 8 } },
                { "sentence": "Show Costs by Month as a line", "title": "Costs by month" },
            ] }),
        )
        .await;
    assert_eq!(made["change"], "c1");
    let place = |at: usize| &made["widgets"][at]["place"];
    assert_eq!(place(1), &json!({ "x": 0, "y": 4, "w": 12, "h": 8 }));
    assert_eq!(place(2), &json!({ "x": 12, "y": 4, "w": 12, "h": 8 }));
    let id = made["widgets"][3]["id"].as_str().unwrap();
    assert!(id.starts_with("costs-by-month-"), "{id}");
    let files = claude.files();
    assert_eq!(files.len(), before.len() + 5);
    assert_eq!(files[&format!("widgets/{id}")]["page"], made["page"]);
    assert_eq!(dash_model::problems(&files), [""; 0]);
    let open = claude.call("open_dashboard", json!({})).await;
    let titles: Vec<_> = open["pages"].as_array().unwrap().iter().map(|p| &p["title"]).collect();
    assert_eq!(titles, ["Overview", "Costs", "Shop by shop"]);

    assert_eq!(claude.presence()["undo"], 1);
    assert_eq!(
        claude.undo_on_the_page().await,
        (200, json!({ "undone": "c1", "kept": false }).to_string())
    );
    assert_eq!(claude.files(), before);
    let again = claude.undo_on_the_page().await;
    assert_eq!(again, (409, "There is no change by the AI to take back.".into()));
}

impl Claude {
    async fn files_after_opening(&self) -> dash_model::Parts {
        self.call("open_dashboard", json!({})).await;
        self.files()
    }
}

#[tokio::test]
async fn a_change_to_what_is_there_waits_for_the_person() {
    let claude = Claude::new();
    let before = claude.files_after_opening().await;
    let args = json!({ "widgets": [{ "id": "revenue", "title": "Sales" }], "reason": "Shorter", "batch": "names" });
    let why = claude.try_call("change_widgets", args.clone()).await.unwrap_err();
    assert!(why.contains("have not read"), "{why}");
    let made = claude.call("change_widgets", args).await;
    let id = made["suggestions"][0].as_str().unwrap().to_string();
    assert!(made.get("change").is_none());
    let files = claude.files();
    assert_eq!(files["widgets/revenue"], before["widgets/revenue"]);
    let suggestion = &files[&format!("suggestions/{id}")];
    assert_eq!((&suggestion["reason"], &suggestion["batch"]), (&json!("Shorter"), &json!("names")));
    assert_eq!(
        suggestion["changes"],
        json!([{ "part": "widgets/revenue", "field": "title", "after": "Sales" }])
    );
    // The person says yes in the session, and then takes it back.
    let settled =
        claude.call("resolve_suggestion", json!({ "action": "accept", "batch": "names" })).await;
    assert_eq!(settled["settled"], json!({ id: [0] }));
    assert_eq!(claude.files()["widgets/revenue"]["title"], "Sales");
    claude.call("undo_change", json!({ "change": settled["change"] })).await;
    assert_eq!(claude.files(), before);

    let args = json!({ "remove": ["shops"], "reason": "It says the same" });
    let made = claude.call("change_widgets", args).await;
    claude.call("undo_change", json!({ "suggestion": made["suggestions"][0] })).await;
    assert_eq!(claude.files(), before);
}

#[tokio::test]
async fn claude_hears_what_the_person_changed() {
    let claude = Claude::new();
    claude.call("set_mode", json!({ "mode": "direct" })).await;
    claude.call("read_dashboard", json!({})).await;
    let title = |title: &str| {
        [Edit::Set { part: "widgets/revenue".into(), field: "title".into(), value: title.into() }]
    };
    claude.page(&title("Mine")).await;
    let args = json!({ "widgets": [{ "id": "revenue", "title": "Sales" }] });
    let why = claude.try_call("change_widgets", args.clone()).await.unwrap_err();
    assert!(why.contains("Mine"), "{why}");
    let args = json!({ "widgets": [{ "id": "revenue", "group": null }, { "id": "profit", "group": null }] });
    let done = claude.call("change_widgets", args).await;
    assert!(done.get("changedByOthers").is_none(), "{done}");
    claude.page(&title("Mine again")).await;
    let read = claude.call("read_dashboard", json!({ "page": "shops" })).await;
    assert_eq!(
        read["changedByOthers"],
        json!([{ "part": "widgets/revenue", "field": "title", "now": "Mine again" }])
    );
    assert_eq!(claude.files()["widgets/revenue"]["title"], "Mine again");
}

#[tokio::test]
async fn several_calls_at_once_all_land() {
    let claude = Claude::new();
    let page =
        claude.call("add_widgets", json!({ "newPage": { "title": "New" }, "widgets": [] })).await;
    let add = |n: usize| {
        claude.call(
            "add_widgets",
            json!({ "page": page["page"], "widgets": [{ "words": format!("Note {n}") }] }),
        )
    };
    let (a, b, c) = tokio::join!(add(1), add(2), add(3));
    let mut rows: Vec<_> =
        [a, b, c].iter().map(|one| one["widgets"][0]["place"]["y"].as_i64().unwrap()).collect();
    rows.sort_unstable();
    assert_eq!(rows, [0, 4, 8]);
    claude.files();
}

#[tokio::test]
async fn a_comment_on_the_page_is_a_request_that_claude_answers_once() {
    let claude = Claude::new();
    claude.call("open_dashboard", json!({})).await;
    claude.page(&thread("t-1", json!({ "widget": "revenue" }), "Is this right?")).await;
    let found = claude.call("get_feedback", json!({})).await;
    let requests = found["requests"].as_array().unwrap();
    // The one of the example came with the files.
    let here: Vec<_> =
        requests.iter().map(|r| (&r["thread"], &r["askedHere"], &r["readBefore"])).collect();
    let null = &Value::Null;
    assert_eq!(here, [(&json!("why-june"), null, null), (&json!("t-1"), &json!(true), null)]);
    assert_eq!(requests[1]["on"]["widget"]["sentence"], "Show Revenue as a big number");
    assert_eq!(requests[1]["on"]["page"], "overview");
    assert_eq!(requests[0]["on"]["point"]["Month"], "2026-06");
    assert_eq!(claude.presence()["seen"], json!(["t-1", "why-june"]));

    // The person goes on meanwhile.
    claude.page(&[comment("t-1", "c-2", "And for June?")]).await;
    let answer = json!({ "thread": "t-1", "body": "Yes, for both." });
    let why = claude.try_call("reply", answer.clone()).await.unwrap_err();
    assert!(why.contains("And for June?"), "{why}");
    claude.call("reply", answer).await;
    let last = claude.files()["comments/t-1"].clone();
    let said: Vec<_> = last.iter().filter(|(key, _)| key.starts_with("comments.")).collect();
    assert_eq!(said.len(), 3);
    assert!(said.iter().any(|(_, c)| c["body"] == "Yes, for both."
        && c["author"] == json!({ "kind": "claude", "name": "AI" })));
    let found = claude.call("get_feedback", json!({ "path": PATH })).await;
    let left: Vec<_> = found["requests"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| (&r["thread"], &r["readBefore"]))
        .collect();
    assert_eq!(left, [(&json!("why-june"), &json!(true))]);
    claude
        .call(
            "reply",
            json!({ "thread": "why-june", "body": "Orders came late.", "resolve": true }),
        )
        .await;
    assert_eq!(claude.files()["comments/why-june"]["status"], "resolved");
    assert_eq!(claude.presence()["seen"], json!([]));
}

#[tokio::test]
async fn the_hooks_say_where_comments_wait_and_never_what_they_say() {
    let claude = Claude::new();
    let said = claude.hook("session-start").unwrap();
    assert!(
        said.contains("1 comment waits for you in `shops.dash` (on `revenue-by-month`)"),
        "{said}"
    );
    assert!(!said.contains("June"), "{said}");
    assert_eq!(claude.hook("prompt-submit"), None);
    // One in a draft counts too.
    let draft = claude.root.path().join(PATH).join("drafts/new.dash");
    copy(&claude.root.path().join(PATH).join("comments"), &draft.join("comments"));
    std::fs::write(draft.join("comments/odd.json"), "{").unwrap();
    let said = claude.hook("prompt-submit").unwrap();
    assert!(
        said.contains("shops.dash/drafts/new.dash") && said.contains("cannot be read"),
        "{said}"
    );
}
