//! A dashboard's folder, loaded into its live document and saved again. `docs/FORMAT.md` has the format.
//!
//! The folder is the source. A file is written only when something in it changed, and one that cannot be read
//! is reported and left alone.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{Context, bail};
use canvas_engine::Persist;
use canvas_engine::docs::{ORIGIN_DISK, remove_file, write_atomic};
use canvas_engine::yrs::{Doc, Map, Transact};
use canvas_talk::{Posted, Thread};
use dash_model::{
    FORMAT, Fields, KINDS, MAIN, Part, Parts, file_text, flatten, is_id, merge, problems, split,
    unflatten,
};
use serde_json::Value;

use crate::live;
use crate::talk::{place, threads};
use crate::versions::Versions;

/// The file that makes a folder a dashboard.
pub const MAIN_FILE: &str = "dashboard.json";

/// What a folder holds, as it was last read or written.
#[derive(Clone, Debug, Default)]
pub struct Folder {
    pub parts: Parts,
    /// The text of each file, by the name of its part.
    texts: BTreeMap<String, String>,
    /// Why a file cannot be read, by its name without the ending. It is never written over or removed.
    unread: BTreeMap<String, String>,
}

impl Folder {
    pub fn read(folder: &Path) -> anyhow::Result<Self> {
        let read = Self::read_after(folder, &Self::default())?;
        match read.unread.get(MAIN) {
            Some(why) => bail!("{MAIN_FILE} {why}"),
            None => Ok(read),
        }
    }

    /// Reads the folder. What cannot be read now keeps what `last` had for it. Fails only when it is no
    /// dashboard any more.
    fn read_after(folder: &Path, last: &Self) -> anyhow::Result<Self> {
        let mut out = Self::default();
        for name in list(folder)? {
            let text = match std::fs::read(folder.join(format!("{name}.json"))) {
                // It went while the folder was read.
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
                Err(err) => Err(format!("cannot be read: {err}")),
                Ok(bytes) => String::from_utf8(bytes).map_err(|_| "is not UTF-8 text".to_string()),
            };
            match text.and_then(|text| Ok((part_of(&name, &text)?, text))) {
                Ok((part, text)) => {
                    out.parts.insert(name.clone(), part);
                    out.texts.insert(name, text);
                }
                Err(why) => {
                    if let Some(part) = last.parts.get(&name) {
                        out.parts.insert(name.clone(), part.clone());
                    }
                    out.unread.insert(name, why);
                }
            }
        }
        if !out.texts.contains_key(MAIN) && !out.unread.contains_key(MAIN) {
            bail!("{MAIN_FILE} is not there");
        }
        Ok(out)
    }

    /// What is wrong with it, a line for each thing.
    pub fn problems(&self) -> Vec<String> {
        let unread = self
            .unread
            .iter()
            .map(|(name, why)| format!("{name}.json: the file {why}. It is left as it is."));
        let mut parts = self.parts.clone();
        parts.retain(|name, _| !self.unread.contains_key(name));
        unread.chain(problems(&parts)).collect()
    }
}

/// The names of the parts that a folder has files for, also of those whose name is no id.
fn list(folder: &Path) -> anyhow::Result<Vec<String>> {
    let mut names = Vec::new();
    if folder.join(MAIN_FILE).is_file() {
        names.push(MAIN.to_string());
    }
    for kind in KINDS {
        let entries = match std::fs::read_dir(folder.join(kind)) {
            Ok(entries) => entries,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => return Err(err).with_context(|| format!("{kind}/ cannot be read")),
        };
        for entry in entries {
            let file = entry?.file_name().to_string_lossy().into_owned();
            if let Some(id) = file.strip_suffix(".json").filter(|id| !id.starts_with('.')) {
                names.push(format!("{kind}/{id}"));
            }
        }
    }
    Ok(names)
}

/// The comment thread that a part is, when it is one that can be read.
pub fn thread_of(part: &Part) -> Option<Thread<Value>> {
    let file = Value::Object(unflatten("comments", part)).to_string();
    Thread::read(file.as_bytes()).ok()
}

/// Threads by their ids, and the ids of files that cannot be read, with the end of a sentence on why.
type Comments = (BTreeMap<String, Thread<Value>>, Vec<(String, String)>);

/// The comment threads in the files of a dashboard.
pub fn comment_files(folder: &Path) -> Comments {
    let (mut threads, mut unread) = (BTreeMap::new(), Vec::new());
    let files = std::fs::read_dir(folder.join("comments")).into_iter().flatten().flatten();
    for file in files {
        let name = file.file_name().to_string_lossy().into_owned();
        let Some(id) = name.strip_suffix(".json").filter(|id| !id.starts_with('.')) else {
            continue;
        };
        let read = match std::fs::read(file.path()) {
            _ if !is_id(id) => Err("has a name that is no id".into()),
            Ok(bytes) => Thread::read(&bytes),
            // It went meanwhile.
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => Err(format!("cannot be read: {err}")),
        };
        match read {
            Ok(thread) => drop(threads.insert(id.to_string(), thread)),
            Err(why) => unread.push((id.to_string(), why)),
        }
    }
    unread.sort();
    (threads, unread)
}

/// The part that a file holds, or why it cannot be read, as the end of a sentence.
fn part_of(name: &str, text: &str) -> Result<Part, String> {
    let (kind, id) = split(name);
    if name != MAIN && !is_id(id) {
        return Err("has a name that is no id: use lowercase letters, digits and hyphens".into());
    }
    let text = text.trim_start_matches('\u{feff}');
    let file: Fields = if kind == "comments" {
        let thread = Thread::<Value>::read(text.as_bytes())?;
        match serde_json::to_value(thread) {
            Ok(Value::Object(file)) => file,
            _ => return Err("is not a comment thread".into()),
        }
    } else {
        serde_json::from_str(text).map_err(|err| format!("is not a valid JSON object: {err}"))?
    };
    if name == MAIN {
        match file.get("format") {
            Some(format) if format == FORMAT => {}
            Some(Value::String(other)) => {
                return Err(format!("has the format `{other}`, and this version reads `{FORMAT}`"));
            }
            _ => return Err("does not say its format".into()),
        }
    }
    Ok(flatten(kind, &file))
}

/// The text of a part's file, or why it cannot be written.
pub fn text_of(name: &str, part: &Part, previous: Option<&str>) -> Result<String, String> {
    let kind = split(name).0;
    let mut file = unflatten(kind, part);
    if name == MAIN {
        file.insert("format".into(), FORMAT.into());
    }
    if kind == "comments" {
        file.entry("version").or_insert(canvas_talk::COMMENTS_VERSION.into());
        let thread = Thread::<Value>::read(Value::Object(file).to_string().as_bytes())?;
        file = match serde_json::to_value(thread) {
            Ok(Value::Object(file)) => file,
            _ => return Err("is not a comment thread".into()),
        };
    }
    Ok(file_text(&file, previous))
}

/// Writes a new dashboard with these parts. The file that makes it one comes last.
pub fn write_new(folder: &Path, parts: &Parts) -> std::io::Result<()> {
    for (name, part) in
        parts.iter().filter(|(name, _)| *name != MAIN).chain(parts.get_key_value(MAIN))
    {
        let text = text_of(name, part, None).map_err(std::io::Error::other)?;
        write_atomic(&folder.join(format!("{name}.json")), text.as_bytes())?;
    }
    Ok(())
}

pub struct Store {
    root: PathBuf,
    /// What each open dashboard and its folder last agreed on.
    bases: Mutex<HashMap<String, Folder>>,
    versions: Option<Versions>,
    posted: Option<Arc<Posted>>,
}

impl Store {
    pub fn new(root: &Path) -> Self {
        Self { root: root.to_path_buf(), bases: Mutex::default(), versions: None, posted: None }
    }

    /// Keep a version of what was there before a run of changes.
    pub fn keeping_versions(mut self) -> Self {
        self.versions = Some(Versions::new(&self.root));
        self
    }

    /// Say which comments a save brings from the page, so that Claude hears of them.
    pub fn telling(mut self, posted: Arc<Posted>) -> Self {
        self.posted = Some(posted);
        self
    }

    /// The comments in the files went from those of `before` to those of `after`. With twice the same, those that
    /// need no answer any more are dropped.
    fn post(&self, key: &str, before: &Parts, after: &Parts) {
        if let Some(posted) = &self.posted {
            posted.saved(key, &threads(before), &threads(after), place);
        }
    }

    /// The engine names a dashboard to its store by its path in the project.
    pub fn folder(&self, path: &str) -> PathBuf {
        self.root.join(path)
    }

    /// What is wrong with an open dashboard.
    pub fn problems(&self, key: &str, doc: &Doc) -> Vec<String> {
        let (parts, odd) = live::read(doc);
        let bases = self.bases.lock().unwrap();
        let unread = bases.get(key).map(|base| base.unread.clone()).unwrap_or_default();
        let mut found = Folder { parts: parts.clone(), unread, ..Folder::default() }.problems();
        found.extend(parts.iter().filter(|(name, _)| split(name).0 == "comments").filter_map(
            |(name, part)| {
                Some(format!(
                    "{name}.json is not saved, as it {}.",
                    text_of(name, part, None).err()?
                ))
            },
        ));
        found.extend(
            odd.iter()
                .map(|name| format!("{name}: no file can have this name, so it is not saved.")),
        );
        found
    }
}

/// The order in which files are written: what is new comes before what names it, and a suggestion is settled
/// after the change that it is about.
fn turn(name: &str) -> usize {
    ["pages", "widgets", MAIN, "comments", "suggestions"]
        .iter()
        .position(|kind| *kind == split(name).0)
        .unwrap_or(usize::MAX)
}

impl Store {
    /// Writes what changed since `base` into the folder, and notes each file in it at once.
    fn write_to(
        &self,
        key: &str,
        folder: &Path,
        parts: &Parts,
        base: &mut Folder,
    ) -> anyhow::Result<Vec<PathBuf>> {
        // Without it, or in a format of another version, nothing in the folder is ours to change.
        let main = std::fs::read_to_string(folder.join(MAIN_FILE))
            .with_context(|| format!("{MAIN_FILE} cannot be read"))?;
        if let Err(why) = part_of(MAIN, &main) {
            bail!("{MAIN_FILE} {why}");
        }
        let changed = |name: &&String| parts.get(*name) != base.parts.get(*name);
        let names: BTreeSet<&String> = parts.keys().chain(base.parts.keys()).collect();
        let (mut now, mut gone): (Vec<_>, Vec<_>) = names
            .into_iter()
            .filter(changed)
            .filter(|name| !base.unread.contains_key(*name))
            .cloned()
            .partition(|name| parts.contains_key(name));
        now.sort_by_key(|name| turn(name));
        // Widgets go before the page that they are on.
        gone.sort_by_key(|name| (split(name).0 != "widgets", turn(name)));

        let mut texts = Vec::new();
        for name in now {
            match text_of(&name, &parts[&name], base.texts.get(&name).map(String::as_str)) {
                Ok(text) => texts.push((name, text)),
                // It stays in the document, and `problems` says so too.
                Err(why) => crate::log!("{key}/{name}.json is not saved, as it {why}"),
            }
        }
        if let Some(versions) = &self.versions
            && texts.iter().map(|(name, _)| name).chain(&gone).any(|name| turn(name) <= 2)
        {
            versions.before_changes(key, &base.parts);
        }
        let mut written = Vec::new();
        for (name, text) in texts {
            let path = folder.join(format!("{name}.json"));
            if base.texts.get(&name) != Some(&text) {
                write_atomic(&path, text.as_bytes())
                    .with_context(|| format!("{name}.json cannot be written"))?;
                written.push(path);
            }
            // At once, so that a save that stops here goes on from what is on disk.
            base.parts.insert(name.clone(), parts[&name].clone());
            base.texts.insert(name, text);
        }
        for name in gone {
            let path = folder.join(format!("{name}.json"));
            remove_file(&path).with_context(|| format!("{name}.json cannot be removed"))?;
            base.parts.remove(&name);
            base.texts.remove(&name);
        }
        Ok(written)
    }
}

impl Persist for Store {
    fn load(&self, key: &str, doc: &Doc) -> anyhow::Result<()> {
        let folder = Folder::read(&self.folder(key))?;
        live::write(doc, ORIGIN_DISK, &dash_model::diff(&Parts::new(), &folder.parts));
        self.bases.lock().unwrap().insert(key.to_string(), folder);
        Ok(())
    }

    fn save(&self, key: &str, doc: &Doc) -> anyhow::Result<Vec<PathBuf>> {
        let folder = self.folder(key);
        let (parts, _) = live::read(doc);
        let mut bases = self.bases.lock().unwrap();
        let base = bases.get_mut(key).context("the dashboard is not open")?;
        let is_talk = |(name, _): &(&String, &Part)| split(name).0 == "comments";
        let talk = |of: &Parts| -> Parts {
            of.iter().filter(is_talk).map(|(name, part)| (name.clone(), part.clone())).collect()
        };
        let before = talk(&base.parts);
        let written = self.write_to(key, &folder, &parts, base);
        // Also when it stopped halfway: what is in the files by now is not new to the next save.
        let after = talk(&base.parts);
        if before != after {
            self.post(key, &before, &after);
        }
        written
    }

    fn watch_paths(&self, key: &str) -> Vec<PathBuf> {
        let folder = self.folder(key);
        KINDS.iter().map(|kind| folder.join(kind)).chain([folder.join(MAIN_FILE)]).collect()
    }

    fn merge_from_disk(&self, key: &str, doc: &Doc, _changed: &[PathBuf]) -> anyhow::Result<()> {
        let mut bases = self.bases.lock().unwrap();
        let base = bases.get_mut(key).context("the dashboard is not open")?;
        let disk = Folder::read_after(&self.folder(key), base)?;
        let (parts, _) = live::read(doc);
        live::write(doc, ORIGIN_DISK, &merge(&base.parts, &disk.parts, &parts).edits);
        let readable_again = base.unread.keys().any(|name| !disk.unread.contains_key(name));
        *base = disk;
        self.post(key, &base.parts, &base.parts);
        if readable_again {
            // What was changed in the document meanwhile is saved now. Only a change makes the engine save.
            let engine = doc.get_or_insert_map("engine");
            let again = engine.get(&doc.transact(), "again").is_none();
            let mut txn = doc.transact_mut_with("store");
            match again {
                true => drop(engine.insert(&mut txn, "again", true)),
                false => drop(engine.remove(&mut txn, "again")),
            }
        }
        Ok(())
    }
}
