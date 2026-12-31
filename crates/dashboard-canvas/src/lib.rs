//! The dashboard module of the shared canvas engine. It owns folders that end in `.dash`.
//!
//! `store` loads and saves a dashboard, `live` has it in its document, `versions` keeps earlier ones, and
//! `requests` answers the page. `docs/FORMAT.md` is the contract for all of it.
//!
//! Claude's side: `tools` has its tools, `asked` works out what a call asks for, `desk` decides how that lands and
//! can take it back, `numbers` says what a number is and where it comes from, `talk` has comments and what the page shows of Claude, and `hooks` wakes it.

/// Says something in the engine's log, which is its stderr.
macro_rules! log {
    ($($arg:tt)*) => {{
        use std::io::Write as _;
        let _ = writeln!(std::io::stderr(), $($arg)*);
    }};
}
use log;

mod adding;
mod asked;
mod copies;
mod data;
mod desk;
mod drafting;
mod export;
pub mod hooks;
pub mod live;
mod look;
mod model;
mod numbers;
mod requests;
mod rules;
mod say;
mod sheet;
pub mod store;
mod tables;
mod talk;
mod tools;
mod traps;
pub mod versions;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use canvas_engine::axum::Router;
use canvas_engine::files::{About, Can, Files, Kind, Place, Waiting, place_for};
use canvas_engine::{
    Engine, LiveDoc, Module, Passage, Persist, ToolError, ToolOutput, ToolSpec, doc_key, os,
};
use canvas_talk::Status;
use dash_model::{Edit, MAIN, Part, Parts, Standing, changes, content, split, standing};
use serde_json::Value;

use crate::live::ORIGIN_PERSON;
use crate::store::Folder;

const KIND: &str = "dashboard";
const ENDING: &str = ".dash";

pub const INSTRUCTIONS: &str = "dashboard-canvas shows dashboards live in the browser. A dashboard is a \
folder that ends in .dash. Make one with new_dashboard or open one with open_dashboard, and give the \
person the link. Read before you change. An answer with `suggestions` has changed nothing yet: the person \
accepts or rejects them in the canvas. Every number that you \
tell them comes from read_numbers or from another answer, with its source and formula. look_at_page \
shows you a page as the person sees it: look before you say that your work is done. Load the \
dashboard-canvas skill before you build one.";

/// The module, which its requests share.
#[derive(Clone)]
pub struct DashboardModule {
    root: PathBuf,
    store: Arc<store::Store>,
    /// What this session's Claude knows and did, by the path of each dashboard.
    desks: Arc<Mutex<HashMap<String, desk::Desk>>>,
    talk: Arc<talk::Talk>,
    /// Tables that the page asked for, for the next time.
    kept: Arc<data::Kept>,
    /// What the last saved file was made from, for the next time.
    exported: Arc<export::Last>,
}

fn text<'a>(part: &'a Part, key: &str) -> &'a str {
    part.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn title_of(parts: &Parts) -> String {
    parts.get(MAIN).map(|main| text(main, "title")).unwrap_or_default().to_string()
}

/// What to call a dashboard that nobody gave a title: "reports/harbour-shops.dash" is "Harbour shops".
fn by_path(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    let words = name.strip_suffix(ENDING).unwrap_or(name).replace(['-', '_'], " ");
    let mut letters = words.trim().chars();
    letters.next().map(|first| first.to_uppercase().chain(letters).collect()).unwrap_or_default()
}

/// The parts of a new dashboard: a title and one empty page.
fn first(title: &str) -> Parts {
    let page = Part::from([("title".into(), "Page 1".into()), ("order".into(), 1.into())]);
    let main = Part::from([("title".into(), title.into())]);
    Parts::from([(MAIN.into(), main), ("pages/page-1".into(), page)])
}

impl DashboardModule {
    /// `state_dir` is this canvas's own folder in the project, which Git leaves out.
    pub fn new(root: &Path, state_dir: &Path) -> Self {
        let talk = talk::Talk::new(state_dir.to_path_buf());
        let store = store::Store::new(root).keeping_versions().telling(talk.posted.clone());
        Self {
            root: root.to_path_buf(),
            store: Arc::new(store),
            desks: Arc::default(),
            talk: Arc::new(talk),
            kept: Arc::default(),
            exported: Arc::default(),
        }
    }

    /// Makes the folder of a new dashboard, never in the place of another file.
    fn make(&self, path: &str, parts: &Parts) -> Result<(), ToolError> {
        if !path.ends_with(ENDING) || !canvas_engine::docs::is_project_path(path) {
            return Err(ToolError::new(format!(
                "`{path}` is no place for a dashboard. Give a path inside the project that ends in {ENDING}."
            )));
        }
        if let Some(problem) = os::name_problem(path) {
            return Err(ToolError::new(format!("{problem}. Choose another name.")));
        }
        let other = os::spelled_otherwise(&self.root, path);
        let folder = self.root.join(path);
        if other.is_some() || folder.symlink_metadata().is_ok() {
            let there = other.unwrap_or_else(|| path.to_string());
            return Err(ToolError::new(format!(
                "`{there}` is already there. Open it, or choose another name."
            )));
        }
        store::write_new(&folder, parts)
            .map_err(|err| ToolError::new(format!("`{path}` could not be made: {err}.")))
    }

    /// Opens a dashboard for a tool or a request.
    async fn live(&self, engine: &Arc<Engine>, path: &str) -> Result<Arc<LiveDoc>, ToolError> {
        if !self.owns(path) {
            return Err(ToolError::new(format!(
                "`{path}` is no dashboard: none ends in {ENDING}."
            )));
        }
        let live = engine.docs.open(&doc_key(KIND, path)).await;
        live.map_err(|err| ToolError::new(format!("`{path}` cannot be opened: {err:#}.")))
    }

    /// What the dashboard has now, with changes that are not saved yet.
    fn now(&self, engine: &Engine, path: &str) -> anyhow::Result<Parts> {
        match engine.docs.get(&doc_key(KIND, path)) {
            Some(live) => Ok(live::read(live.doc()).0),
            None => Ok(Folder::read(&self.root.join(path))?.parts),
        }
    }
}

#[canvas_engine::async_trait]
impl Module for DashboardModule {
    fn kind(&self) -> &'static str {
        KIND
    }

    fn owns(&self, path: &str) -> bool {
        path.ends_with(ENDING)
    }

    fn persist(&self) -> Arc<dyn Persist> {
        self.store.clone()
    }

    fn files(&self) -> Option<&dyn Files> {
        Some(self)
    }

    fn tools(&self) -> Vec<ToolSpec> {
        tools::specs()
    }

    async fn call(
        &self,
        engine: &Arc<Engine>,
        name: &str,
        args: Value,
    ) -> Result<ToolOutput, ToolError> {
        let spec = self.tools().into_iter().find(|tool| tool.name == name);
        let spec = spec.ok_or_else(|| ToolError::new(format!("There is no tool `{name}`.")))?;
        if let Some(problem) = spec.problem(&args) {
            return Err(ToolError::new(problem));
        }
        self.tool(engine, name, &args).await
    }

    async fn start(&self, engine: &Arc<Engine>) {
        self.keep_telling(engine);
    }

    fn routes(&self, engine: Arc<Engine>) -> Router {
        requests::routes(self.clone(), engine)
    }
}

/// How the files of this kind are known and called.
fn kind() -> Kind {
    Kind {
        kind: KIND.into(),
        one: "dashboard".into(),
        many: "dashboards".into(),
        canvas: "dashboard-canvas".into(),
        endings: vec![ENDING.into()],
        holds: Some(store::MAIN_FILE.into()),
        folder: true,
        link: "dashboard=".into(),
        ..Kind::default()
    }
}

/// The threads that wait for the person, and the suggestions of Claude's that can still be accepted.
fn waiting(parts: &Parts) -> Waiting {
    let (mut suggestions, mut answers) = (0, 0);
    for (name, part) in parts {
        match split(name).0 {
            "suggestions" => {
                let claude = part.get("author").is_some_and(|author| author["kind"] == "claude");
                let open = |change: &Value| standing(parts, change) == Standing::Open;
                suggestions += u32::from(claude && changes(part).iter().any(open));
            }
            "comments" => {
                answers += u32::from(store::thread_of(part).is_some_and(|thread| {
                    thread.status == Status::Open
                        && thread.last().is_some_and(|last| last.author.is_claude())
                }));
            }
            _ => {}
        }
    }
    Waiting { suggestions, answers }
}

#[canvas_engine::async_trait]
impl Files for DashboardModule {
    fn kind(&self) -> Option<Kind> {
        Some(kind())
    }

    fn can(&self) -> Can {
        Can::ALL
    }

    fn about(&self, _engine: &Engine, path: &str) -> Option<About> {
        let folder = self.root.join(path);
        if !folder.is_dir() {
            return None;
        }
        let parts = match Folder::read(&folder) {
            Ok(read) => read.parts,
            Err(problem) => {
                return Some(About { problem: Some(format!("{problem:#}.")), ..About::default() });
            }
        };
        let of = |kind: &'static str| parts.iter().filter(move |(name, _)| split(name).0 == kind);
        let titles = of("pages").chain(of("widgets")).map(|(_, part)| text(part, "title"));
        Some(About {
            title: title_of(&parts),
            size: Some(match of("widgets").count() {
                1 => "1 widget".into(),
                count => format!("{count} widgets"),
            }),
            words: titles.filter(|title| !title.is_empty()).take(100).map(String::from).collect(),
            waiting: waiting(&parts),
            ..About::default()
        })
    }

    fn passages(&self, _engine: &Engine, path: &str) -> Option<Vec<Passage>> {
        let parts = Folder::read(&self.root.join(path)).ok()?.parts;
        let passage = |(name, part): (&String, &Part)| {
            let (kind, id) = split(name);
            if kind != "widgets" {
                return None;
            }
            let page = parts.get(&format!("pages/{}", text(part, "page")));
            let page = page.map(|page| text(page, "title")).unwrap_or_default();
            let said = ["title", "words", "sentence"].map(|key| text(part, key));
            let said: Vec<&str> = said.into_iter().filter(|text| !text.is_empty()).collect();
            let place = Place { at: id.into(), words: page.into() };
            (!said.is_empty()).then(|| Passage { place, text: said.join("\n") })
        };
        Some(parts.iter().filter_map(passage).collect())
    }

    /// The whole folder is the dashboard. The engine takes full paths here, as from `watch_paths`.
    fn parts(&self, _engine: &Engine, path: &str) -> Option<Vec<PathBuf>> {
        Some(vec![self.root.join(path)])
    }

    async fn begin(&self, engine: &Arc<Engine>, title: &str) -> Result<String, ToolError> {
        let path = place_for(engine, KIND, "", title, "dashboard", ENDING);
        self.make(&path, &first(title))?;
        Ok(path)
    }

    async fn rename(&self, engine: &Arc<Engine>, path: &str, title: &str) -> Result<(), ToolError> {
        let live = self.live(engine, path).await?;
        let edit = Edit::Set { part: MAIN.into(), field: "title".into(), value: title.into() };
        live::write(live.doc(), ORIGIN_PERSON, &[edit]);
        engine
            .docs
            .flush(&live.key)
            .await
            .map_err(|err| ToolError::new(format!("The new title is not saved yet: {err:#}.")))
    }

    /// What the dashboard shows, without what people said about it.
    async fn copy(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        title: &str,
    ) -> Result<String, ToolError> {
        let parts = self.now(engine, path);
        let parts = parts.map_err(|err| ToolError::new(format!("It was not copied: {err:#}.")))?;
        let folder = path.rsplit_once('/').map_or("", |(folder, _)| folder);
        let to = place_for(engine, KIND, folder, title, "dashboard", ENDING);
        self.make(&to, &titled(&parts, title))?;
        Ok(to)
    }
}

/// What a dashboard shows, under another title.
fn titled(parts: &Parts, title: &str) -> Parts {
    let mut parts = content(parts);
    parts.entry(MAIN.into()).or_default().insert("title".into(), title.into());
    parts
}
