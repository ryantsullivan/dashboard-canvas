//! A dashboard's files and its live document, through the store that the engine uses.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use canvas_engine::testing::Saving;
use canvas_engine::yrs::Doc;
use canvas_engine::{DocStore, LiveDoc, Persist};
use dash_model::{Edit, Part, Parts};
use dashboard_canvas::live::{read, write};
use dashboard_canvas::store::{Folder, Store};
use serde_json::{Value, json};

const KEY: &str = "dashboard:shops.dash";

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

/// A project with the example in it.
fn project() -> (tempfile::TempDir, PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join("shops.dash");
    copy(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/harbour-shops.dash"), &folder);
    (root, folder)
}

async fn open(root: &Path) -> (Arc<DocStore>, Arc<LiveDoc>) {
    let persist: Arc<dyn Persist> = Arc::new(Store::new(root));
    let docs = DocStore::new(HashMap::from([("dashboard".into(), persist)]));
    let docs = Arc::new(docs.in_project(root.to_path_buf()));
    let live = docs.open(KEY).await.unwrap();
    (docs, live)
}

fn set(part: &str, field: &str, value: Value) -> Edit {
    Edit::Set { part: part.into(), field: field.into(), value }
}

fn json_of(file: &Path) -> Value {
    serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap()
}

/// Changes a field of a file, as an editor does, and tells the engine.
async fn on_disk(docs: &Arc<DocStore>, file: &Path, change: impl FnOnce(&mut Value)) {
    let mut value = json_of(file);
    change(&mut value);
    std::fs::write(file, value.to_string()).unwrap();
    docs.handle_disk_changes([file.to_path_buf()].into()).await;
}

fn texts(folder: &Path) -> Vec<(PathBuf, String)> {
    let mut all = Vec::new();
    for entry in std::fs::read_dir(folder).unwrap().flatten() {
        match entry.path() {
            path if path.is_dir() => all.extend(texts(&path)),
            path => all.push((path.clone(), std::fs::read_to_string(path).unwrap())),
        }
    }
    all.sort();
    all
}

#[tokio::test]
async fn opening_and_saving_changes_only_the_file_that_changed() {
    let (root, folder) = project();
    let before = texts(&folder);
    let (docs, live) = open(root.path()).await;
    assert_eq!(read(live.doc()).0, Folder::read(&folder).unwrap().parts);
    let place = json!({ "x": 8, "y": 12, "w": 32, "h": 20 });
    write(live.doc(), "page", &[set("widgets/revenue-by-month", "place", place)]);
    docs.flush(KEY).await.unwrap();
    let after = texts(&folder);
    let changed: Vec<_> = before.iter().zip(&after).filter(|(a, b)| a != b).collect();
    let [(was, now)] = changed[..] else { panic!("{changed:?}") };
    // One line, however the page's own copy has its fields in order.
    let differ = was.1.lines().zip(now.1.lines()).filter(|(a, b)| a != b).count();
    assert_eq!((differ, was.1.lines().count()), (1, now.1.lines().count()));
}

#[tokio::test]
async fn what_the_file_and_the_page_changed_at_once_is_all_kept() {
    let (root, folder) = project();
    let (docs, live) = open(root.path()).await;
    let file = folder.join("widgets/revenue-by-month.json");
    let part = "widgets/revenue-by-month";
    let edits = [
        set(part, "place", json!({ "x": 0, "y": 40, "w": 48, "h": 20 })),
        set(part, "chart.marks.low", json!("callout lowest")),
        Edit::Remove { part: "widgets/holiday-note".into() },
    ];
    write(live.doc(), "page", &edits);
    on_disk(&docs, &file, |widget| {
        widget["sentence"] = json!("Show Revenue by Month as lines");
        widget["chart"]["marks"]["best"] = json!("callout first");
    })
    .await;
    std::fs::write(folder.join("widgets/new.json"), r#"{"page":"shops","type":"words"}"#).unwrap();
    docs.flush(KEY).await.unwrap();

    let saved = Folder::read(&folder).unwrap().parts;
    assert_eq!(saved, read(live.doc()).0);
    let widget = &saved[part];
    assert_eq!(widget["place"]["y"], 40);
    assert_eq!(widget["sentence"], "Show Revenue by Month as lines");
    assert_eq!(widget["chart.marks.best"], "callout first");
    assert_eq!(widget["chart.marks.low"], "callout lowest");
    assert!(saved.contains_key("widgets/new") && !saved.contains_key("widgets/holiday-note"));
}

#[tokio::test]
async fn a_file_that_cannot_be_read_stays_and_what_was_changed_meanwhile_is_saved_later() {
    let (root, folder) = project();
    let (docs, live) = open(root.path()).await;
    let file = folder.join("widgets/revenue.json");
    let good = std::fs::read_to_string(&file).unwrap();
    std::fs::write(&file, "{ <<<<<<<").unwrap();
    docs.handle_disk_changes([file.clone()].into()).await;
    write(live.doc(), "page", &[set("widgets/revenue", "title", json!("Sales"))]);
    write(live.doc(), "page", &[set("widgets/profit", "title", json!("Gain"))]);
    docs.flush(KEY).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ <<<<<<<");
    assert_eq!(json_of(&folder.join("widgets/profit.json"))["title"], "Gain");

    std::fs::write(&file, good).unwrap();
    docs.handle_disk_changes([file.clone()].into()).await;
    assert_eq!(read(live.doc()).0["widgets/revenue"]["title"], "Sales");
    docs.flush(KEY).await.unwrap();
    assert_eq!(json_of(&file)["title"], "Sales");
}

#[tokio::test]
async fn a_folder_of_another_format_is_neither_opened_nor_written_to() {
    for text in ["{", "[]", r#"{"title":"x"}"#, r#"{"format":"dashboard.v9"}"#] {
        let (root, folder) = project();
        let (docs, live) = open(root.path()).await;
        std::fs::write(folder.join("dashboard.json"), text).unwrap();
        assert!(Folder::read(&folder).is_err(), "{text}");
        let before = texts(&folder);
        docs.handle_disk_changes([folder.join("dashboard.json")].into()).await;
        write(live.doc(), "page", &[set("widgets/revenue", "title", json!("Sales"))]);
        assert!(docs.flush(KEY).await.is_err(), "{text}");
        assert_eq!(texts(&folder), before, "{text}");
        assert!(live.has_unsaved_changes());
    }
}

#[tokio::test]
async fn an_entry_that_no_file_can_hold_reaches_none() {
    let (root, folder) = project();
    let store = Store::new(root.path());
    let doc = Doc::new();
    store.load("shops.dash", &doc).unwrap();
    let make = |part: &str| Edit::Make { part: part.into(), fields: Part::new() };
    write(&doc, "page", &[make("widgets/../../out"), make("widgets/con"), make("comments/broken")]);
    write(&doc, "page", &[set("comments/broken", "comments.c-1", json!("no comment"))]);
    let before = texts(&folder);
    store.save("shops.dash", &doc).unwrap();
    assert_eq!(texts(&folder), before);
    assert!(!root.path().join("out.json").exists());
    let found = store.problems("shops.dash", &doc);
    for name in ["widgets/../../out", "widgets/con", "comments/broken"] {
        assert!(found.iter().any(|line| line.starts_with(name)), "{name}: {found:?}");
    }
}

#[tokio::test]
async fn a_comment_of_the_page_is_a_thread_in_its_file() {
    let (root, folder) = project();
    let (docs, live) = open(root.path()).await;
    let said = |body: &str, at: &str| json!({ "author": { "kind": "person", "name": "Dana" }, "body": body, "createdAt": at });
    let edits = [
        set("comments/new", "anchor", json!({ "page": "shops" })),
        // Out of order, as two people can write them.
        set("comments/new", "comments.a", said("Second", "2026-07-02T10:00:00Z")),
        set("comments/new", "comments.b", said("First", "2026-07-02T09:00:00Z")),
    ];
    write(live.doc(), "page", &edits);
    docs.flush(KEY).await.unwrap();
    let thread = json_of(&folder.join("comments/new.json"));
    assert_eq!((&thread["version"], &thread["comments"][0]["id"]), (&json!(1), &json!("b")));
    // Nothing is left to do, however the thread was completed.
    let before = texts(&folder);
    write(live.doc(), "page", &[set("dashboard", "title", json!("Other"))]);
    docs.flush(KEY).await.unwrap();
    assert_eq!(texts(&folder).iter().zip(&before).filter(|(a, b)| a != b).count(), 1);
}

/// Every place where a save can stop: a new page with widgets, one that moves there, one that goes with its page,
/// and a suggestion that is accepted.
#[tokio::test]
async fn a_dashboard_opens_wherever_its_save_stops() {
    let (root, _) = project();
    let edit = |doc: &Doc| {
        let (parts, _) = read(doc);
        let make = |part: &str, fields: Value| Edit::Make {
            part: part.into(),
            fields: dash_model::flatten("widgets", fields.as_object().unwrap()),
        };
        let mut edits = vec![
            make("pages/new", json!({ "title": "New", "order": 3 })),
            make(
                "widgets/a",
                json!({ "page": "new", "type": "words", "words": "a",
                "place": { "x": 0, "y": 0, "w": 8, "h": 4 } }),
            ),
            set("widgets/revenue", "page", json!("new")),
            Edit::Remove { part: "widgets/shops".into() },
            Edit::Remove { part: "pages/shops".into() },
        ];
        edits.extend(dash_model::settle(&parts, "clearer-title", true, None).unwrap().edits);
        write(doc, "page", &edits);
    };
    let persist = |root: &Path| -> Arc<dyn Persist> { Arc::new(Store::new(root)) };
    let stops = std::cell::Cell::new(0);
    let check = |stopped: &canvas_engine::testing::Stopped| {
        stops.set(stops.get() + 1);
        let (parts, _): (Parts, _) = read(stopped.doc);
        // No widget is lost or without its page, and no suggestion is settled without its change.
        assert_eq!(dash_model::problems(&parts), [""; 0], "before {}", stopped.next.display());
        assert!(parts.contains_key("widgets/revenue"));
        let title = &parts["widgets/revenue-by-month"]["title"];
        assert!(parts.contains_key("suggestions/clearer-title") || title != "Against target");
    };
    let saving =
        Saving { project: root.path(), key: KEY, persist: &persist, edit: &edit, check: &check };
    let files = saving.stop_everywhere().await;
    assert_eq!(files.len(), 7, "{files:?}");
    assert_eq!(stops.get(), 11);
}

/// The numbers for the pull request: `cargo test --release -- --ignored --nocapture`.
#[tokio::test]
#[ignore = "it measures"]
async fn how_long_a_large_dashboard_takes() {
    let (root, _) = project();
    let (docs, live) = open(root.path()).await;
    let place = json!({ "x": 0, "y": 0, "w": 8, "h": 4 });
    let many: Vec<Edit> =
        (0..500).map(|n| set(&format!("widgets/w-{n}"), "place", place.clone())).collect();
    write(live.doc(), "page", &many);
    docs.flush(KEY).await.unwrap();
    for (what, count) in [("one widget", 1), ("all 500 widgets", 500)] {
        let moved: Vec<Edit> =
            (0..count).map(|n| set(&format!("widgets/w-{n}"), "locked", json!(true))).collect();
        write(live.doc(), "page", &moved);
        let started = std::time::Instant::now();
        docs.flush(KEY).await.unwrap();
        let took: Duration = started.elapsed();
        println!("saving {what} of 500: {took:?}");
    }
}
