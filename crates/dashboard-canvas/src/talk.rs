//! Comments that wait for Claude, its answers, and what the page shows of it: where it is at work, whether it
//! hears a question at once, and which ones it has read.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use canvas_engine::process::Process;
use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Engine, LiveDoc, ToolError, ToolOutput, doc_key, split_key};
use canvas_talk::{Posted, Request, Standing, Status, Thread, Unread, millis};
use dash_model::{Edit, MAIN, Part, Parts, split};
use serde_json::{Value, json};

use crate::asked::{page_title, widget_json};
use crate::store::{Folder, comment_files, thread_of};
use crate::tools::{AI_NAME, ORIGIN_CLAUDE, answer};
use crate::{DashboardModule, ENDING, KIND, data, live, model, numbers, text};

/// How often the pages are told what changed, and how often in any case: a page forgets a presence after 30
/// seconds.
const LOOK: Duration = Duration::from_millis(500);
const AGAIN: Duration = Duration::from_secs(10);
/// How long Claude's place stays after a call. Calls take milliseconds, and a person reads slower.
const STAYS: Duration = Duration::from_secs(6);
/// How long after its last sign a listener counts as there. One ends to wake Claude, and the next starts a
/// moment later.
const HEARD: Duration = Duration::from_secs(20);

/// Where a thread is, by the id of the widget or the page.
pub fn place(anchor: &Value) -> Option<&str> {
    anchor["widget"].as_str().or_else(|| anchor["page"].as_str())
}

/// The threads among the parts, by their ids.
pub fn threads(parts: &Parts) -> BTreeMap<String, Thread<Value>> {
    let threads = parts.iter().filter(|(name, _)| split(name).0 == "comments");
    threads.filter_map(|(name, part)| Some((split(name).1.to_string(), thread_of(part)?))).collect()
}

/// The dashboards of the project, those that are drafts of others included.
pub fn dashboards(root: &Path) -> Vec<String> {
    let mut all: Vec<String> = Vec::new();
    for found in canvas_engine::home::find(root, &[crate::kind()]) {
        let drafts = std::fs::read_dir(root.join(&found.path).join("drafts"));
        let names = drafts.into_iter().flatten().flatten();
        let names = names.filter_map(|entry| entry.file_name().into_string().ok());
        all.extend(
            names
                .filter(|name| name.ends_with(ENDING) && !name.starts_with('.'))
                .map(|name| format!("{}/drafts/{name}", found.path)),
        );
        all.push(found.path);
    }
    all.sort();
    all
}

/// The requests that wait for Claude in files, and the comment files that cannot be read.
pub fn waiting(root: &Path) -> (Vec<Request>, Vec<Unread>) {
    let (mut requests, mut unread) = (Vec::new(), Vec::new());
    for path in dashboards(root) {
        let (threads, wrong) = comment_files(&root.join(&path));
        requests.extend(
            threads
                .iter()
                .filter(|(_, thread)| thread.needs_claude())
                .map(|(id, thread)| Request::new(&path, id, thread, place(&thread.anchor))),
        );
        unread.extend(wrong.into_iter().map(|(thread, why)| Unread {
            path: path.clone(),
            thread,
            why,
        }));
    }
    (requests, unread)
}

/// Whether a hook of this session listens, so that a question on the page wakes Claude. The file is the one that
/// `canvas_talk::listen` keeps.
fn listens(state_dir: &Path) -> bool {
    let Some(claude) = Process::claude() else { return false };
    let file = std::fs::read(state_dir.join(format!("listeners/{claude}.json")));
    let listener: Value =
        file.ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    listener["process"].as_str().is_some_and(|name| !name.is_empty() && !Process::has_ended(name))
}

/// What all pages share of what Claude is like now.
pub struct Talk {
    pub posted: Arc<Posted>,
    state_dir: PathBuf,
    /// When a listener was last there.
    heard: Mutex<Option<Instant>>,
}

impl Talk {
    pub fn new(state_dir: PathBuf) -> Self {
        let posted = Arc::new(Posted::new(state_dir.clone()));
        Self { posted, state_dir, heard: Mutex::default() }
    }

    fn look(&self) {
        if listens(&self.state_dir) {
            *self.heard.lock().unwrap() = Some(Instant::now());
        }
    }

    fn hears(&self) -> bool {
        self.heard.lock().unwrap().is_some_and(|at| at.elapsed() < HEARD)
    }
}

impl DashboardModule {
    /// Tells the pages of a dashboard how Claude is, when that is something new, or `again`.
    fn tell(&self, path: &str, live: &LiveDoc, again: bool) {
        let parts = live::read(live.doc()).0;
        let model = parts.get(MAIN).map(|main| text(main, "model")).unwrap_or_default();
        let data = data::stamp(&self.root, model);
        let threads = threads(&parts);
        let woken = self.talk.posted.standing(path);
        let (claude, undo, seen) = {
            let mut desks = self.desks.lock().unwrap();
            let desk = desks.entry(path.to_string()).or_default();
            if desk.at.as_ref().is_some_and(|(_, since)| since.elapsed() > STAYS) {
                desk.at = None;
            }
            let read = |id: &str, thread: &Thread<Value>| {
                woken.get(id) == Some(&Standing::Seen)
                    || desk.told.contains(&Request::new(path, id, thread, None).key)
            };
            let seen: Vec<&String> = threads
                .iter()
                .filter(|(id, thread)| thread.needs_claude() && read(id, thread))
                .map(|(id, _)| id)
                .collect();
            (desk.at.as_ref().map(|(at, _)| at.clone()), desk.undoes(), json!(seen))
        };
        let now = json!({ "claude": claude, "hears": self.talk.hears(), "seen": seen, "undo": undo, "data": data });
        let presence = live.awareness();
        if again || presence.state::<Value>(presence.client_id()).as_ref() != Some(&now) {
            // It can only fail for what is no JSON.
            let _ = presence.set_local_state(now);
        }
    }

    /// Shows on the page what Claude is at for a few seconds.
    pub fn show(&self, engine: &Engine, path: &str, status: String, at: Value) {
        let Some(live) = engine.docs.get(&doc_key(KIND, path)) else { return };
        let mut place = json!({ "status": status });
        for key in ["page", "widget"] {
            if at[key].is_string() {
                place[key] = at[key].clone();
            }
        }
        self.desks.lock().unwrap().entry(path.to_string()).or_default().at =
            Some((place, Instant::now()));
        self.tell(path, &live, false);
    }

    /// Keeps the pages informed for as long as the engine runs.
    pub fn keep_telling(&self, engine: &Arc<Engine>) {
        let (module, engine) = (self.clone(), Arc::downgrade(engine));
        tokio::spawn(async move {
            let mut last = Instant::now();
            loop {
                tokio::time::sleep(LOOK).await;
                let Some(engine) = engine.upgrade() else { return };
                let again = last.elapsed() >= AGAIN;
                if again {
                    last = Instant::now();
                }
                let module = module.clone();
                // It reads files, and a panic in it must not end the loop.
                let _ = tokio::task::spawn_blocking(move || {
                    let keys = engine.docs.keys();
                    if keys.is_empty() {
                        return;
                    }
                    module.talk.look();
                    for key in keys {
                        let Ok((KIND, path)) = split_key(&key) else { continue };
                        if let Some(live) = engine.docs.get(&key) {
                            module.tell(path, &live, again);
                        }
                    }
                })
                .await;
            }
        });
    }

    /// The comments that wait for Claude, the oldest first.
    pub async fn feedback(
        &self,
        engine: &Arc<Engine>,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let paths = match arg_opt_str(args, "path") {
            Some(_) => vec![self.path(args)?],
            None => {
                let root = self.root.clone();
                let found = tokio::task::spawn_blocking(move || dashboards(&root)).await;
                found.map_err(|_| ToolError::new("The project could not be searched."))?
            }
        };
        let (mut out, mut problems) = (Vec::new(), Vec::new());
        for path in paths {
            // What was written a moment ago is posted with its save.
            if let Err(err) = engine.docs.flush(&doc_key(KIND, &path)).await {
                problems.push(format!("`{path}` is not saved: {err:#}."));
            }
            let folder = self.root.join(&path);
            let parts = match engine.docs.get(&doc_key(KIND, &path)) {
                Some(live) => live::read(live.doc()).0,
                None => match Folder::read(&folder) {
                    Ok(read) => read.parts,
                    Err(err) => {
                        problems.push(format!("`{path}` cannot be opened: {err:#}."));
                        continue;
                    }
                },
            };
            for (thread, why) in comment_files(&folder).1 {
                problems.push(format!("`{path}/comments/{thread}.json` {why}."));
            }
            let here = self.talk.posted.standing(&path);
            let mut desks = self.desks.lock().unwrap();
            let desk = desks.entry(path.clone()).or_default();
            for (id, thread) in threads(&parts).iter().filter(|(_, thread)| thread.needs_claude()) {
                let key = Request::new(&path, id, thread, None).key;
                let mut one = request(&path, id, thread, &parts);
                if here.contains_key(id) {
                    one["askedHere"] = true.into();
                }
                if !desk.told.insert(key.clone()) {
                    one["readBefore"] = true.into();
                }
                if let Some(widget) = thread.anchor["widget"].as_str() {
                    desk.read(&parts, [format!("widgets/{widget}").as_str()]);
                }
                self.talk.posted.given([key]);
                let at = thread
                    .last_here()
                    .and_then(|last| millis(&last.created_at))
                    .unwrap_or_default();
                out.push((at, one));
            }
        }
        out.sort_by_key(|(at, _)| *at);
        let requests: Vec<Value> = out.into_iter().map(|(_, one)| one).collect();
        for path in requests.iter().filter_map(|one| one["path"].as_str()) {
            if let Some(live) = engine.docs.get(&doc_key(KIND, path)) {
                self.tell(path, &live, false);
            }
        }
        let mut out = json!({ "requests": requests });
        if !problems.is_empty() {
            out["problems"] = problems.into();
        }
        Ok(answer(out))
    }

    /// Claude's answer in a thread, which can also close it.
    pub async fn reply(&self, engine: &Arc<Engine>, args: &Value) -> Result<ToolOutput, ToolError> {
        let path = self.path(args)?;
        let (id, body) = (arg_str(args, "thread")?, arg_str(args, "body")?.trim());
        if body.is_empty() {
            return Err(ToolError::new("Nothing was sent: `body` has no words."));
        }
        let live = self.live(engine, &path).await?;
        let mut body = body.to_string();
        let metrics = args["numbersFrom"].as_array().into_iter().flatten();
        let metrics: Vec<String> = metrics.filter_map(Value::as_str).map(String::from).collect();
        if !metrics.is_empty() {
            let not = |why: &str| ToolError::new(format!("Nothing was sent. {why}"));
            let at = model::path_in(&live::read(live.doc()).0).map_err(|why| not(&why))?;
            let at = at.ok_or_else(|| not("This dashboard has no data yet."))?;
            let root = self.root.clone();
            let said =
                tokio::task::spawn_blocking(move || numbers::said(&root, &at, &metrics)).await;
            let said = said.map_err(|_| not("The metrics could not be read."))?;
            body = format!("{body}\n\n{}", said.map_err(|why| not(&why))?);
        }
        let anchor = {
            let mut desks = self.desks.lock().unwrap();
            let desk = desks.entry(path.clone()).or_default();
            let (parts, _) = live::read(live.doc());
            let part = format!("comments/{id}");
            let mut thread = parts.get(&part).and_then(thread_of).ok_or_else(|| {
                ToolError::new(format!("Nothing was sent: there is no thread `{id}` in `{path}`."))
            })?;
            let key = Request::new(&path, id, &thread, None).key;
            if thread.needs_claude() && desk.told.insert(key.clone()) {
                self.talk.posted.given([key]);
                return Err(ToolError::new(format!(
                    "Nothing was sent, because the thread has something that you had not read. Take it into \
                     account, and call reply again. {}",
                    request(&path, id, &thread, &parts)
                )));
            }
            thread.answer(&body);
            let mut edits = Vec::new();
            if let Some(Value::Object(mut said)) =
                thread.comments.last().and_then(|last| serde_json::to_value(last).ok())
            {
                said.shift_remove("id");
                said["author"]["name"] = AI_NAME.into();
                let field =
                    format!("comments.{}", thread.comments.last().map_or("", |last| &last.id));
                edits.push(Edit::Set { part: part.clone(), field, value: said.into() });
            }
            if args["resolve"] == true && thread.status == Status::Open {
                edits.push(Edit::Set { part, field: "status".into(), value: "resolved".into() });
            }
            live::write(live.doc(), ORIGIN_CLAUDE, &edits);
            thread.anchor
        };
        self.show(engine, &path, "Answering".into(), anchor);
        let mut out = json!({ "path": path, "thread": id });
        self.saved(engine, &live, &mut out).await;
        Ok(answer(out))
    }
}

/// A thread as Claude reads it, with the widget that it is on.
fn request(path: &str, id: &str, thread: &Thread<Value>, parts: &Parts) -> Value {
    let anchor = &thread.anchor;
    let mut on = anchor.as_object().cloned().unwrap_or_default();
    if let Some(widget) = anchor["widget"].as_str() {
        match parts.get(&format!("widgets/{widget}")) {
            Some(part) => {
                on.insert("page".into(), text(part, "page").into());
                on.insert("widget".into(), widget_json(widget, part));
            }
            None => drop(on.insert("gone".into(), true.into())),
        }
    } else if let Some(page) = anchor["page"].as_str() {
        match parts.get(&format!("pages/{page}")).map(|_: &Part| page_title(parts, page)) {
            Some(title) => on.insert("title".into(), title.into()),
            None => on.insert("gone".into(), true.into()),
        };
    }
    let said = thread.comments.iter().map(|comment| {
        json!({ "author": comment.author.name, "at": comment.created_at, "body": comment.body })
    });
    json!({ "path": path, "thread": id, "on": on, "comments": said.collect::<Vec<_>>() })
}
