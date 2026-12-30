//! What the page asks: suggestions, versions and drafts, on a real engine.

use std::path::Path;
use std::sync::Arc;

use canvas_engine::axum::Router;
use canvas_engine::axum::body::{Body, to_bytes};
use canvas_engine::axum::http::{Method, Request};
use canvas_engine::{Engine, EngineConfig, Fonts, Module};
use dash_model::{Edit, content};
use dashboard_canvas::DashboardModule;
use dashboard_canvas::live::{read, write};
use dashboard_canvas::store::Folder;
use serde_json::{Value, json};
use tower::ServiceExt;

const PATH: &str = "reports/shops.dash";

struct Page {
    root: tempfile::TempDir,
    engine: Arc<Engine>,
    module: DashboardModule,
    router: Router,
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

impl Page {
    /// With the example as [`PATH`].
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let example =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/harbour-shops.dash");
        copy(&example, &root.path().join(PATH));
        let mut config = EngineConfig::from_env("dashboard-canvas-test", "0.1.0", "test", 0);
        config.root = root.path().to_path_buf();
        config.state_dir = root.path().join(".dashboard-canvas");
        config.web_dir = Some(root.path().join(".web"));
        let module = DashboardModule::new(root.path(), &config.state_dir);
        let engine = Engine::new(config, vec![Arc::new(module.clone())], Fonts::new()).unwrap();
        let router = module.routes(engine.clone());
        Self { root, engine, module, router }
    }

    async fn ask(&self, method: Method, uri: &str, body: Value) -> Result<Value, (u16, String)> {
        let request = Request::builder().method(method).uri(uri);
        let request = request.header("content-type", "application/json");
        let request = request.body(Body::from(body.to_string())).unwrap();
        let answer = self.router.clone().oneshot(request).await.unwrap();
        let status = answer.status();
        let is_in_parts = answer.headers()["content-type"] == "application/octet-stream";
        let mut bytes = to_bytes(answer.into_body(), 1 << 20).await.unwrap();
        if is_in_parts {
            // The JSON at the front of the data. The rows come after it.
            let length = u32::from_le_bytes(bytes.split_to(4)[..].try_into().unwrap());
            bytes.truncate(length as usize);
        }
        let text = String::from_utf8(bytes.to_vec()).unwrap();
        match status.is_success() {
            true => Ok(serde_json::from_str(&text).unwrap()),
            false => Err((status.as_u16(), text)),
        }
    }

    async fn get(&self, uri: &str) -> Value {
        self.ask(Method::GET, uri, Value::Null).await.unwrap()
    }

    async fn post(&self, uri: &str, body: Value) -> Result<Value, (u16, String)> {
        self.ask(Method::POST, uri, body).await
    }

    /// What a page changes in its own copy.
    async fn change(&self, path: &str, edits: &[Edit]) {
        let live = self.engine.docs.open(&format!("dashboard:{path}")).await.unwrap();
        write(live.doc(), "page", edits);
        self.engine.docs.flush(&live.key).await.unwrap();
    }

    fn title(&self, path: &str, part: &str) -> Value {
        let parts = Folder::read(&self.root.path().join(path)).unwrap().parts;
        let live = self.engine.docs.get(&format!("dashboard:{path}"));
        if let Some(live) = live {
            assert_eq!(
                content(&read(live.doc()).0),
                content(&parts),
                "the files have what the page has"
            );
        }
        parts.get(part).and_then(|part| part.get("title")).cloned().unwrap_or_default()
    }
}

fn title(part: &str, title: &str) -> Edit {
    Edit::Set { part: part.into(), field: "title".into(), value: title.into() }
}

const CHART: &str = "widgets/revenue-by-month";

#[tokio::test]
async fn a_suggestion_is_accepted_once() {
    let page = Page::new();
    let about = page.get(&format!("/describe?path={PATH}")).await;
    assert_eq!(about["suggestions"], json!({ "clearer-title": ["open"] }));
    assert_eq!((&about["problems"], &about["drafts"]), (&json!([]), &json!([])));
    let settle = json!({ "path": PATH, "id": "clearer-title", "accept": true });
    let settled = page.post("/suggestions/settle", settle.clone()).await.unwrap();
    assert_eq!(settled, json!({ "settled": [0], "refused": [] }));
    assert_eq!(page.title(PATH, CHART), "The gap to target closed in June");
    assert!(!page.root.path().join(PATH).join("suggestions/clearer-title.json").exists());
    let (_, why) = page.post("/suggestions/settle", settle).await.unwrap_err();
    assert_eq!(why, "This suggestion is settled already.");
}

#[tokio::test]
async fn a_version_comes_back_and_going_back_can_be_undone() {
    let page = Page::new();
    let keep = json!({ "path": PATH, "name": " Before \n the review " });
    let kept = page.post("/versions/keep", keep).await.unwrap()["id"].clone();
    let change = [title(CHART, "New"), Edit::Remove { part: "widgets/shops".into() }];
    page.change(PATH, &change).await;
    page.change(PATH, &[title("comments/later", "x")]).await;

    let all = page.get(&format!("/versions?path={PATH}")).await["versions"].clone();
    let named: Vec<_> = all.as_array().unwrap().iter().map(|v| (&v["kept"], &v["name"])).collect();
    assert_eq!(named, [(&json!(false), &json!("")), (&json!(true), &json!("Before the review"))]);
    let shown = page.get(&format!("/version?path={PATH}&id={}", kept.as_str().unwrap())).await;
    assert_eq!(shown["parts"][CHART]["chart"]["labels"]["show"], "ends");

    let back = json!({ "path": PATH, "id": kept });
    let before = page.post("/versions/restore", back).await.unwrap()["before"].clone();
    assert_eq!(page.title(PATH, CHART), "Against target");
    let folder = page.root.path().join(PATH);
    assert!(
        folder.join("widgets/shops.json").exists() && folder.join("comments/later.json").exists()
    );
    page.post("/versions/restore", json!({ "path": PATH, "id": before })).await.unwrap();
    assert_eq!(page.title(PATH, CHART), "New");
    assert!(!folder.join("widgets/shops.json").exists());
}

#[tokio::test]
async fn a_draft_brings_only_what_changed_in_it() {
    let page = Page::new();
    let begun = page.post("/drafts/begin", json!({ "path": PATH, "name": "New look" })).await;
    let draft = begun.unwrap()["path"].as_str().unwrap().to_string();
    assert_eq!(draft, format!("{PATH}/drafts/new-look.dash"));
    let about = page.get(&format!("/describe?path={PATH}")).await;
    assert_eq!(about["drafts"], json!([{ "path": draft, "title": "New look" }]));
    assert_eq!(page.get(&format!("/describe?path={draft}")).await["draftOf"], PATH);

    page.change(&draft, &[title(CHART, "Draft"), title("pages/shops", "Draft page")]).await;
    page.change(PATH, &[title(CHART, "Mine"), title("pages/overview", "My page")]).await;
    let used = page.post("/drafts/use", json!({ "path": draft })).await.unwrap();
    assert_eq!(used["both"], json!([format!("{CHART} title")]));
    let titles = [CHART, "pages/shops", "pages/overview", "dashboard"].map(|p| page.title(PATH, p));
    assert_eq!(titles, ["Draft", "Draft page", "My page", "Harbour shops"]);
    // It has nothing left to give.
    page.change(PATH, &[title(CHART, "Later")]).await;
    page.post("/drafts/use", json!({ "path": draft })).await.unwrap();
    assert_eq!(page.title(PATH, CHART), "Later");
    page.post("/versions/restore", json!({ "path": PATH, "id": used["before"] })).await.unwrap();
    assert_eq!(page.title(PATH, CHART), "Mine");

    let nested = page.post("/drafts/begin", json!({ "path": draft, "name": "x" })).await;
    assert_eq!(nested.unwrap_err().1, "This is an exploration already.");
    let main = page.post("/drafts/use", json!({ "path": PATH })).await;
    assert_eq!(main.unwrap_err().1, "This is not an exploration.");
}

#[tokio::test]
async fn nothing_outside_the_project_is_reached() {
    let page = Page::new();
    let outside = tempfile::tempdir().unwrap();
    copy(&page.root.path().join(PATH), &outside.path().join("x.dash"));
    let up = format!("../{}/x.dash", outside.path().file_name().unwrap().to_string_lossy());
    for path in [up.as_str(), "none.dash", "", "reports"] {
        let asked = page.ask(Method::GET, &format!("/describe?path={path}"), Value::Null).await;
        assert_eq!(asked.unwrap_err().0, 404, "{path}");
    }
    for id in ["../../dashboard", "con", "none"] {
        let asked = page.post("/versions/restore", json!({ "path": PATH, "id": id })).await;
        assert_eq!(asked.unwrap_err().0, 404, "{id}");
    }
}

#[tokio::test]
async fn the_page_of_all_files_hears_what_is_in_it() {
    let page = Page::new();
    let files = page.module.files().unwrap();
    let about = files.about(&page.engine, PATH).unwrap();
    assert_eq!((about.title.as_str(), about.size.as_deref()), ("Harbour shops", Some("7 widgets")));
    assert_eq!((about.waiting.suggestions, about.waiting.answers), (1, 0));
    let passages = files.passages(&page.engine, PATH).unwrap();
    assert!(passages.iter().any(|p| p.place.at == "shops" && p.place.words == "Shop by shop"));
    assert_eq!(files.parts(&page.engine, PATH), Some(vec![page.root.path().join(PATH)]));
    files.rename(&page.engine, PATH, "All shops").await.unwrap();
    let copy = files.copy(&page.engine, PATH, "All shops copy").await.unwrap();
    assert_eq!(copy, "reports/all-shops-copy.dash");
    assert_eq!(page.title(&copy, "dashboard"), "All shops copy");
    assert!(!page.root.path().join(&copy).join("comments").exists());
}

const MODEL: &str = "model 1

# From the till.
table Sales from sales.csv date:Date
revenue = SUM(Sales[Revenue]) \"Revenue\" currency good:up
orders = SUM(Sales[Orders]) \"Orders\"
average_order = revenue / orders \"Average order\" currency2
";

impl Page {
    /// With a model and some rows, and widgets that speak of its metrics on two dashboards.
    async fn with_metrics() -> Self {
        let page = Self::new();
        let reports = page.root.path().join("reports");
        std::fs::write(reports.join("shop.model"), MODEL).unwrap();
        let rows =
            "Date,Shop,Revenue,Orders\n2026-05-01,Harbor,120.5,10\n2026-05-02,Station,80,5\n";
        std::fs::write(reports.join("sales.csv"), rows).unwrap();
        copy(&reports.join("shops.dash"), &reports.join("other.dash"));
        for path in [PATH, "reports/other.dash"] {
            let set = |part: &str, field: &str, value: Value| Edit::Set {
                part: part.into(),
                field: field.into(),
                value,
            };
            let table = "Show Revenue (largest first) and Average order by Shop as a table";
            page.change(
                path,
                &[
                    set("dashboard", "model", "reports/shop.model".into()),
                    set(CHART, "sentence", table.into()),
                    set(CHART, "chart.cells.revenue", "bar".into()),
                    set(CHART, "chart.shade.rules", json!(["revenue below 5 danger", "odd"])),
                    set("widgets/said", "type", "words".into()),
                    set("widgets/said", "page", "overview".into()),
                    set("widgets/said", "place", json!({ "x": 0, "y": 90, "w": 24, "h": 6 })),
                    set(
                        "widgets/said",
                        "words",
                        "We sold {Revenue}, or {revenue/orders} each, {unknown}.".into(),
                    ),
                ],
            )
            .await;
        }
        page
    }

    fn model(&self) -> String {
        std::fs::read_to_string(self.root.path().join("reports/shop.model")).unwrap()
    }

    fn field(&self, path: &str, part: &str, field: &str) -> Value {
        let parts = Folder::read(&self.root.path().join(path)).unwrap().parts;
        parts[part].get(field).cloned().unwrap_or_default()
    }

    async fn edit(&self, edits: Value) -> Result<Value, (u16, String)> {
        self.post("/model", json!({ "path": PATH, "edits": edits })).await
    }

    async fn take_back(&self, made: &Value) -> Result<Value, (u16, String)> {
        self.post("/model", json!({ "path": PATH, "back": made["back"] })).await
    }
}

#[tokio::test]
async fn a_metric_is_made_of_others_and_taken_back() {
    let page = Page::with_metrics().await;
    let line = json!({ "metric": {
        "name": "per_hundred",
        "label": "Per hundred",
        "is": { "two": ["*", { "name": "average_order" }, { "number": "100" }] },
    } });
    let made = page.edit(json!([{ "op": "add", "line": line }])).await.unwrap();
    assert!(page.model().ends_with("per_hundred = average_order * 100 \"Per hundred\"\n"));
    assert!(made["model"]["metrics"].as_str().unwrap().contains("per_hundred"));
    assert!(made["data"].is_string());
    let undone = page.take_back(&made).await.unwrap();
    assert_eq!(page.model(), MODEL);
    page.take_back(&undone).await.unwrap();
    assert!(page.model().contains("per_hundred"));
}

#[tokio::test]
async fn a_new_name_goes_into_every_sentence_and_comes_back() {
    let page = Page::with_metrics().await;
    let table = page.field(PATH, CHART, "sentence");
    let words = page.field(PATH, "widgets/said", "words");
    let label = "sales = SUM(Sales[Revenue]) \"Net sales\" currency good:up";
    let made = page
        .edit(json!([
            { "op": "rename", "what": "metric", "name": "revenue", "to": "sales" },
            { "op": "set", "key": "metric sales", "line": label },
        ]))
        .await
        .unwrap();
    assert_eq!(made["leftBehind"], json!([]));
    assert!(page.model().contains("average_order = sales / orders"));
    for path in [PATH, "reports/other.dash"] {
        assert_eq!(
            page.field(path, CHART, "sentence"),
            "Show Net sales (largest first) and Average order by Shop as a table"
        );
        assert_eq!(
            page.field(path, "widgets/said", "words"),
            "We sold {Net sales}, or {sales / orders} each, {unknown}."
        );
        assert_eq!(page.field(path, CHART, "chart.cells.sales"), "bar");
        let rules = page.field(path, CHART, "chart.shade.rules");
        assert_eq!(rules, json!(["sales below 5 danger", "odd"]));
        assert_eq!(page.field(path, CHART, "chart.cells.revenue"), Value::Null);
    }
    page.take_back(&made).await.unwrap();
    assert_eq!(page.model(), MODEL);
    assert_eq!(page.field(PATH, CHART, "sentence"), table);
    assert_eq!(page.field(PATH, CHART, "chart.cells.revenue"), "bar");
    assert_eq!(
        page.field(PATH, "widgets/said", "words"),
        words.as_str().unwrap().replace("revenue/orders", "revenue / orders")
    );
}

#[tokio::test]
async fn a_new_name_goes_into_a_metric_for_each_and_into_who_counts() {
    let page = Page::with_metrics().await;
    let line = "Sales[Size] = IF(Sales[Revenue] <= 100, \"Small\", \"Large\")";
    page.edit(json!([{ "op": "add", "line": line }])).await.unwrap();
    let sentence = "Show Revenue (average per Size) by Month as lines for Size with Orders over 1";
    let value = sentence.into();
    page.change(PATH, &[Edit::Set { part: CHART.into(), field: "sentence".into(), value }]).await;
    let label = "sold = COUNT(Sales) \"Sales made\"";
    page.edit(json!([
        { "op": "rename", "what": "field", "name": "Sales[Size]", "to": "Band" },
        { "op": "rename", "what": "metric", "name": "orders", "to": "sold" },
        { "op": "set", "key": "metric sold", "line": label },
    ]))
    .await
    .unwrap();
    assert_eq!(
        page.field(PATH, CHART, "sentence"),
        "Show Revenue (average per Band) by Month as lines for Band with Sales made over 1"
    );
}

#[tokio::test]
async fn a_new_name_of_a_worked_out_field_goes_everywhere_and_a_used_one_stays() {
    let page = Page::with_metrics().await;
    let line = "Sales[Size] = IF(Sales[Revenue] <= 100, \"Small\", \"Large\")";
    page.edit(json!([{ "op": "add", "line": line }])).await.unwrap();
    let key = "field sales[size]";
    let remove = json!([{ "op": "remove", "key": key }]);
    let undone = page.edit(remove.clone()).await.unwrap();
    page.take_back(&undone).await.unwrap();

    let set = |part: &str, field: &str, value: Value| Edit::Set {
        part: part.into(),
        field: field.into(),
        value,
    };
    let sentence = "Show Revenue by Size as a table for Size \"Small\"";
    let words = "Of small ones {SUM(Sales[Revenue] WHERE Sales[Size] = \"Small\")}.";
    page.change(
        PATH,
        &[
            set(CHART, "sentence", sentence.into()),
            set(CHART, "ignores", json!(["Sales[Size]", "Shops[Region]"])),
            set("widgets/said", "words", words.into()),
        ],
    )
    .await;
    let (_, why) = page.edit(remove).await.unwrap_err();
    assert!(why.contains("still uses this"), "{why}");
    let half = "Sales[Is small] = Sales[Size] = \"Small\"";
    page.edit(json!([{ "op": "add", "line": half }])).await.unwrap();

    let rename = json!([{ "op": "rename", "what": "field", "name": "Sales[Size]", "to": "Band" }]);
    let made = page.edit(rename).await.unwrap();
    assert!(page.model().contains("Sales[Band] = IF("), "{}", page.model());
    assert!(page.model().contains("Sales[Is small] = Sales[Band] = \"Small\""));
    assert_eq!(page.field(PATH, CHART, "sentence"), sentence.replace("Size", "Band"));
    assert_eq!(page.field(PATH, CHART, "ignores"), json!(["Sales[Band]", "Shops[Region]"]));
    assert_eq!(page.field(PATH, "widgets/said", "words"), words.replace("[Size]", "[Band]"));
    page.take_back(&made).await.unwrap();
    assert!(page.model().contains(line), "{}", page.model());
    assert_eq!(page.field(PATH, CHART, "sentence"), sentence);
}

#[tokio::test]
async fn a_change_that_breaks_something_or_that_came_too_late_changes_nothing() {
    let page = Page::with_metrics().await;
    let (_, why) =
        page.edit(json!([{ "op": "remove", "key": "metric orders" }])).await.unwrap_err();
    assert!(why.contains("orders"), "{why}");
    let circle = "revenue = average_order * 2";
    let set = json!([{ "op": "set", "key": "metric revenue", "line": circle }]);
    page.edit(set).await.unwrap_err();
    let verify =
        json!([{ "op": "verify", "metric": "revenue", "by": "Someone", "on": "2026-05-01" }]);
    page.edit(verify).await.unwrap_err();
    assert_eq!(page.model(), MODEL);

    let line = "revenue = SUM(Sales[Revenue]) * 2 \"Revenue\" currency good:up";
    let set = json!([{ "op": "set", "key": "metric revenue", "line": line }]);
    let made = page.edit(set).await.unwrap();
    assert_eq!(made["moved"], json!(["revenue", "average_order"]));
    let other = page.model().replace("* 2", "* 3");
    std::fs::write(page.root.path().join("reports/shop.model"), &other).unwrap();
    let (code, why) = page.take_back(&made).await.unwrap_err();
    assert_eq!(
        (code, &*why),
        (409, "Someone changed this metric since, so it stays as it is now.")
    );
    assert_eq!(page.model(), other);
}

#[tokio::test]
async fn who_verified_a_metric_comes_back_with_its_words() {
    let page = Page::with_metrics().await;
    let at = page.root.path().to_path_buf();
    let verify =
        json!([{ "op": "verify", "metric": "revenue", "by": "Someone", "on": "2026-05-01" }]);
    let verify: Vec<canvas_model::Edit> = serde_json::from_value(verify).unwrap();
    canvas_model::disk::change(&at, "reports/shop.model", &verify).unwrap();
    let was = page.model();
    let line = "revenue = SUM(Sales[Revenue]) * 2 \"Revenue\"";
    let set = json!([{ "op": "set", "key": "metric revenue", "line": line }]);
    let made = page.edit(set).await.unwrap();
    assert!(!page.model().contains("verified"));
    page.take_back(&made).await.unwrap();
    assert_eq!(page.model(), was);
}

#[tokio::test]
async fn data_in_a_draft_gets_a_model_beside_the_dashboard() {
    let page = Page::new();
    std::fs::write(page.root.path().join("sales.csv"), "Day,Sold\n2026-05-01,3\n").unwrap();
    let main = page.root.path().join(PATH).join("dashboard.json");
    let text = std::fs::read_to_string(&main).unwrap();
    let text = text.replace("  \"model\": \"examples/harbour-shops.model\",\n", "");
    std::fs::write(&main, text).unwrap();
    let begun = page.post("/drafts/begin", json!({ "path": PATH, "name": "New look" })).await;
    let draft = begun.unwrap()["path"].clone();
    for file in ["../sales.csv", "gone.csv", "/etc/passwd", "sales.csv\ncurrency EUR"] {
        let refused = page.post("/data/add", json!({ "path": draft, "files": [file] })).await;
        assert!(refused.is_err(), "{file}");
    }
    let is_there = || page.root.path().join("reports/shops.model").exists();
    let had = is_there();
    let added = page.post("/data/add", json!({ "path": draft, "files": ["sales.csv"] })).await;
    let added = added.unwrap();
    let lines = added["model"]["lines"].to_string();
    assert!(lines.contains("table Sales from ../sales.csv"), "{lines}");
    assert!(!had && is_there());
    let data = page.get(&format!("/data?path={}", draft.as_str().unwrap())).await;
    assert_eq!(data["tables"][0]["name"], "Sales");

    let back = json!({ "path": draft, "back": added["back"] });
    let after = page.post("/model", back).await.unwrap();
    assert!(!after["model"]["lines"].to_string().contains("table"));
    assert_eq!(after["rows"], true);
}

/// The example with one table of data, and a page for files as `pnpm canvas` would make it.
fn with_data() -> Page {
    let page = Page::new();
    let put = |file: &str, text: &str| {
        let to = page.root.path().join(file);
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        std::fs::write(to, text).unwrap();
    };
    put(".web/file.html", "<title>Dashboard</title>\n<!--parts-->\n");
    let mut sales = String::from("Shop,Customer,Revenue\n");
    for n in 0..60 {
        sales += &format!("Shop {},person{n}@mail.example,{n}\n", n % 2);
    }
    put("sales.csv", &sales);
    put("shops.model", "table Sales from sales.csv\nrevenue = SUM(Sales[Revenue])\n");
    let main = page.root.path().join(PATH).join("dashboard.json");
    let mut own: Value = serde_json::from_slice(&std::fs::read(&main).unwrap()).unwrap();
    own["model"] = "shops.model".into();
    std::fs::write(main, own.to_string()).unwrap();
    page
}

fn wanted(more: Value) -> Value {
    let mut wanted = json!({
        "path": PATH,
        "pages": [{ "id": "one", "filters": [], "askers": [
            { "id": "shops", "question": { "metrics": ["revenue"], "by": ["Sales[Shop]"] } }
        ] }],
        "content": { "title": "Shops </title> & more" },
    });
    for (key, value) in more.as_object().unwrap() {
        wanted[key] = value.clone();
    }
    wanted
}

#[tokio::test]
async fn a_file_is_looked_at_first_and_then_kept_in_the_project() {
    let page = with_data();
    let file = page.root.path().join("build/reports/shops.html");
    let look = page.post("/export/look", wanted(json!({}))).await.unwrap();
    assert_eq!(look["warnings"], json!([]));
    assert!(!file.exists(), "looking writes nothing");
    let columns = look["offer"][0]["columns"].as_array().unwrap();
    assert_eq!(columns[1]["personal"], "email");

    let rows = json!({ "rows": [{ "table": "Sales", "columns": ["Customer"] }] });
    let look = page.post("/export/look", wanted(rows)).await.unwrap();
    assert_eq!(look["warnings"][0]["code"], "personal");

    // The answer is a line of JSON and then the file, so it is no JSON as a whole.
    let request = Request::builder().method(Method::POST).uri("/export");
    let request = request.header("content-type", "application/json");
    let request = request.body(Body::from(wanted(json!({})).to_string())).unwrap();
    let answer = page.router.clone().oneshot(request).await.unwrap();
    let bytes = to_bytes(answer.into_body(), 1 << 20).await.unwrap();
    let text = String::from_utf8(bytes.to_vec()).unwrap();
    let (said, html) = text.split_once('\n').unwrap();
    let said: Value = serde_json::from_str(said).unwrap();
    assert_eq!(said["file"], "build/reports/shops.html");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), html);
    assert!(html.contains("<title>Shops &lt;/title&gt; &amp; more</title>"));
    assert_eq!(html.matches("data-part=\"totals\"").count(), 1);
    assert_eq!(html.matches("data-part=\"rows\"").count(), 0);
}

#[tokio::test]
async fn a_file_that_cannot_be_made_says_why() {
    let page = with_data();
    let stale = wanted(json!({ "stamp": "of another day" }));
    let (_, why) = page.post("/export", stale).await.unwrap_err();
    assert_eq!(why, "The data has just changed. Try again in a moment.");
    let none = wanted(json!({ "rows": [{ "table": "Staff", "columns": ["Pay"] }] }));
    assert_eq!(page.post("/export", none).await.unwrap_err().1, "There is no table Staff.");
    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), page.root.path().join("build")).unwrap();
        let (_, why) = page.post("/export", wanted(json!({}))).await.unwrap_err();
        assert!(why.contains("leads out of the project"), "{why}");
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }
    std::fs::remove_file(page.root.path().join(".web/file.html")).unwrap();
    let (_, why) = page.post("/export/look", wanted(json!({}))).await.unwrap_err();
    assert_eq!(why, "This version has no page for a file. Update the plugin.");
}

fn in_files(page: &Page) -> dash_model::Parts {
    Folder::read(&page.root.path().join(PATH)).unwrap().parts
}

#[tokio::test]
async fn a_copy_that_a_reader_changed_comes_back_as_suggestions() {
    let page = Page::new();
    let parts = in_files(&page);
    let (name, widget) = parts.iter().find(|(name, _)| name.starts_with("widgets/")).unwrap();
    let before = widget["place"].clone();
    let mut after = before.clone();
    after["y"] = json!(after["y"].as_f64().unwrap() + 40.0);
    let id = name.strip_prefix("widgets/").unwrap();
    let copy = json!({ "path": PATH, "name": "Ana", "note": "Easier to read",
        "moves": [{ "widget": id, "before": before, "after": after }] });
    let said = page.post("/export/copy", copy.clone()).await.unwrap();
    assert_eq!(said, json!({ "suggested": 1, "had": 0, "moved": 0, "gone": 0 }));
    let parts = in_files(&page);
    assert_eq!(parts[name]["place"], before, "nothing moves by itself");
    let is_new = |part: &&dash_model::Part| part.get("reason") == Some(&json!("Easier to read"));
    let (at, _) = parts.iter().find(|(_, part)| is_new(part)).unwrap();
    let id = at.strip_prefix("suggestions/").unwrap();
    let accept = json!({ "path": PATH, "id": id, "accept": true });
    page.post("/suggestions/settle", accept).await.unwrap();
    assert_eq!(in_files(&page)[name]["place"]["y"].as_f64(), after["y"].as_f64());
    assert_eq!(page.post("/export/copy", copy).await.unwrap()["had"], 1);
}
