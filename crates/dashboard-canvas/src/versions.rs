//! Earlier versions of a dashboard: those that somebody kept, in its folder, and those that the engine keeps by
//! itself, in the project's state folder.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use canvas_engine::docs::write_atomic;
use canvas_engine::hub::hub_dir;
use dash_model::{
    Fields, KINDS, MAIN, Parts, content, file_text, flatten, is_id, split, unflatten,
};
use serde_json::{Value, json};

/// How often one is kept while changes go on.
const EVERY: Duration = Duration::from_secs(10 * 60);
/// How many of its own the engine keeps for a dashboard.
const MOST: usize = 50;

#[derive(Clone, Debug, PartialEq)]
pub struct Version {
    pub id: String,
    pub name: String,
    pub created_at: String,
    /// Somebody kept it, so it is in the dashboard's folder.
    pub kept: bool,
    pub parts: Parts,
}

impl Version {
    pub fn new(name: &str, parts: &Parts) -> Self {
        // Two of one moment have names of their own, in their order.
        static LAST: AtomicU64 = AtomicU64::new(0);
        let last = LAST.load(Ordering::SeqCst);
        let created_at = canvas_talk::now_after(Some(&canvas_talk::time_of(last)));
        let millis = canvas_talk::millis(&created_at).unwrap_or_default();
        LAST.fetch_max(millis, Ordering::SeqCst);
        // With the process, as two engines can keep one at the same moment.
        let id = format!("v-{millis:x}-{:x}", std::process::id());
        Self { id, name: name.into(), created_at, kept: false, parts: content(parts) }
    }

    fn read(file: &Path, kept: bool) -> Option<Self> {
        let id = file.file_name()?.to_str()?.strip_suffix(".json").filter(|id| is_id(id))?;
        let value: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
        let mut parts = Parts::new();
        for (name, part) in value["parts"].as_object()? {
            let (kind, id) = split(name);
            // The names become files when the version is put in place.
            if name != MAIN && !(KINDS.contains(&kind) && is_id(id)) {
                return None;
            }
            parts.insert(name.clone(), flatten(kind, part.as_object()?));
        }
        let text = |key: &str| value[key].as_str().unwrap_or_default().to_string();
        let (name, created_at) = (text("name"), text("createdAt"));
        Some(Self { id: id.into(), name, created_at, kept, parts: content(&parts) })
    }

    pub fn file(&self) -> Fields {
        let part =
            |(name, part): (&String, _)| (name.clone(), unflatten(split(name).0, part).into());
        let parts: Fields = self.parts.iter().map(part).collect();
        let mut file = Fields::new();
        file.insert("name".into(), self.name.as_str().into());
        file.insert("createdAt".into(), self.created_at.as_str().into());
        file.insert("parts".into(), parts.into());
        file
    }

    pub fn about(&self) -> Value {
        json!({ "id": self.id, "name": self.name, "createdAt": self.created_at, "kept": self.kept })
    }

    pub fn write(&self, file: &Path) -> std::io::Result<()> {
        write_atomic(file, file_text(&self.file(), None).as_bytes())
    }

    /// The version in a file at a path of its own, such as the start of a draft.
    pub fn at(file: &Path) -> Option<Self> {
        Self::read(file, false)
    }
}

pub struct Versions {
    root: PathBuf,
    /// When the engine last kept one of each dashboard.
    last: Mutex<HashMap<String, Instant>>,
}

impl Versions {
    pub fn new(root: &Path) -> Self {
        Self { root: root.to_path_buf(), last: Mutex::default() }
    }

    fn own(&self, path: &str) -> PathBuf {
        hub_dir(&self.root).join("versions").join(path)
    }

    /// All of a dashboard, the newest first.
    pub fn list(&self, path: &str) -> Vec<Version> {
        let within = |folder: PathBuf, kept: bool| {
            let files = std::fs::read_dir(folder).into_iter().flatten().flatten();
            files.filter_map(move |file| Version::read(&file.path(), kept))
        };
        let kept = within(self.root.join(path).join("versions"), true);
        let mut all: Vec<Version> = kept.chain(within(self.own(path), false)).collect();
        all.sort_by(|a, b| {
            let at = |v: &Version| canvas_talk::millis(&v.created_at).unwrap_or_default();
            at(b).cmp(&at(a)).then_with(|| b.id.cmp(&a.id))
        });
        all
    }

    pub fn get(&self, path: &str, id: &str) -> Option<Version> {
        if !is_id(id) {
            return None;
        }
        let file = format!("{id}.json");
        Version::read(&self.root.join(path).join("versions").join(&file), true)
            .or_else(|| Version::read(&self.own(path).join(file), false))
    }

    /// Keep one under a name, in the dashboard's folder.
    pub fn keep(&self, path: &str, name: &str, parts: &Parts) -> std::io::Result<Version> {
        let version = Version { kept: true, ..Version::new(name, parts) };
        let file = self.root.join(path).join("versions").join(format!("{}.json", version.id));
        version.write(&file)?;
        Ok(version)
    }

    /// Keep one of the engine's own, and let the oldest go. When the last one has the same, that one is it.
    pub fn keep_own(&self, path: &str, name: &str, parts: &Parts) -> std::io::Result<Version> {
        let mut own: Vec<Version> = self.list(path).into_iter().filter(|v| !v.kept).collect();
        if let Some(last) = own.first().filter(|last| last.parts == content(parts)) {
            return Ok(last.clone());
        }
        let hub = hub_dir(&self.root);
        std::fs::create_dir_all(&hub)?;
        canvas_engine::lock::ensure_gitignore(&hub)?;
        let version = Version::new(name, parts);
        version.write(&self.own(path).join(format!("{}.json", version.id)))?;
        for old in own.drain(..).skip(MOST - 1) {
            let _ = std::fs::remove_file(self.own(path).join(format!("{}.json", old.id)));
        }
        Ok(version)
    }

    /// The dashboard had these parts until now. Failing to keep them never stops a save.
    pub fn before_changes(&self, path: &str, parts: &Parts) {
        let mut last = self.last.lock().unwrap();
        if last.get(path).is_some_and(|at| at.elapsed() < EVERY) {
            return;
        }
        match self.keep_own(path, "", parts) {
            Ok(_) => drop(last.insert(path.to_string(), Instant::now())),
            Err(err) => crate::log!("no earlier version of {path} was kept: {err}"),
        }
    }
}
