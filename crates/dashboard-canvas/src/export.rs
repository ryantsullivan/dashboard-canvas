//! A dashboard as one HTML file. `pnpm canvas` builds its page (`canvas/file`), and this puts in what the canvas worked
//! out for the widgets and the totals that `dash-totals` keeps in place of rows. The same work, done first without
//! writing anything, says what somebody should know before they save it.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use canvas_model::canvas_metrics::FieldName;
use dash_totals::{Dashboard, Kept, Page, Ticked, keep, offer};
use flate2::Compression;
use flate2::write::GzEncoder;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{ENDING, data};

/// The page without a dashboard, in the folder of the canvas page.
const PAGE: &str = "file.html";
const NO_PAGE: &str = "This version has no page for a file. Update the plugin.";
const CHANGED: &str = "The data has just changed. Try again in a moment.";

/// What the page asks for, before saving and to save.
#[derive(Debug, Deserialize)]
pub struct Wanted {
    pub path: String,
    /// What the engine last said of the data, so that the numbers and the questions are of one moment.
    #[serde(default)]
    stamp: Option<String>,
    /// The questions and filters of every page.
    #[serde(default)]
    pages: Value,
    #[serde(default)]
    rows: Vec<Rows>,
    /// What the page of the file shows, as `canvas/file` reads it. Only saving needs it.
    #[serde(default)]
    content: Value,
}

/// A table that somebody ticked, with its columns.
#[derive(Debug, Deserialize)]
struct Rows {
    table: String,
    columns: Vec<String>,
}

/// What was made last. Whoever saves has just looked at it, and a million rows take seconds.
#[derive(Default)]
pub struct Last(Mutex<Option<(String, Arc<Kept>)>>);

pub struct Export<'a> {
    pub root: &'a Path,
    /// The model of the dashboard, where it has one.
    pub model: Option<String>,
    pub web: Option<PathBuf>,
    pub last: &'a Last,
    pub wanted: Wanted,
}

impl Export<'_> {
    /// How large the file gets, what to point out, and the columns that can be ticked.
    pub fn look(&self) -> Result<Value, String> {
        let page = self.empty()?.len();
        let dashboard = self.dashboard()?;
        let offer = offer(&dashboard).map_err(|problem| problem.message)?;
        let report = &self.kept(dashboard)?.report;
        Ok(json!({
            "bytes": page + report.bytes,
            "warnings": report.warnings,
            "offer": offer,
        }))
    }

    /// Writes the file into the project. The answer is its path, what to say of it, and what is in it.
    pub fn save(&self) -> Result<(String, Option<String>, String), String> {
        let empty = self.empty()?;
        let kept = self.kept(self.dashboard()?)?;
        let html = filled(&empty, &self.wanted.content, &kept)?;
        let stem = self.wanted.path.strip_suffix(ENDING).unwrap_or(&self.wanted.path);
        let file = format!("build/{stem}.html");
        let note = write_out(self.root, &file, html.as_bytes())
            .map_err(|why| format!("`{file}` cannot be written: {why}."))?;
        Ok((file, note, html))
    }

    fn empty(&self) -> Result<String, String> {
        let page = self.web.as_ref().and_then(|web| std::fs::read_to_string(web.join(PAGE)).ok());
        page.ok_or_else(|| NO_PAGE.to_string())
    }

    fn dashboard(&self) -> Result<Dashboard, String> {
        let pages: Vec<Page> = serde_json::from_value(self.wanted.pages.clone())
            .map_err(|why| format!("The questions of the page cannot be read: {why}."))?;
        let Some(at) = &self.model else { return Ok(Dashboard { pages, ..Default::default() }) };
        if self.wanted.stamp.is_some() && self.wanted.stamp != data::stamp(self.root, at) {
            return Err(CHANGED.into());
        }
        let file = canvas_model::disk::read(self.root, at)
            .map_err(|why| format!("`{at}` cannot be read: {why}."))?
            .ok_or_else(|| format!("The data model `{at}` is not here."))?;
        let model = file.metrics().map_err(|problem| format!("`{at}` has a mistake: {problem}"))?;
        let mut tables = Vec::new();
        for line in &model.tables {
            // The page asks nothing of a table that it could not read, and says so in the widgets that wait for it.
            tables.extend(data::table_of(self.root, at, &model, line).map(|read| read.table));
        }
        let ticked = |rows: &Rows| Ticked {
            table: rows.table.clone(),
            columns: rows
                .columns
                .iter()
                .map(|field| FieldName { table: rows.table.clone(), field: field.clone() })
                .collect(),
        };
        Ok(Dashboard {
            levels: file.levels().map(|level| level.fields.clone()).collect(),
            rows: self.wanted.rows.iter().map(ticked).collect(),
            ..Dashboard { model, tables, pages, ..Default::default() }
        })
    }

    fn kept(&self, dashboard: Dashboard) -> Result<Arc<Kept>, String> {
        let Wanted { path, stamp, pages, rows, .. } = &self.wanted;
        // Without a word on the data nobody could tell whether it is still the same.
        let key = stamp.as_ref().map(|stamp| format!("{path}\n{stamp}\n{pages}\n{rows:?}"));
        if let (Some(key), Some((own, kept))) = (&key, &*self.last.0.lock().unwrap())
            && key == own
        {
            return Ok(kept.clone());
        }
        let kept = Arc::new(keep(&dashboard).map_err(|problem| problem.message)?);
        *self.last.0.lock().unwrap() = key.map(|key| (key, kept.clone()));
        Ok(kept)
    }
}

/// The page with a dashboard in it. The totals of each page and the rows of each ticked table are elements of their
/// own, in the order in which the content names them.
fn filled(empty: &str, content: &Value, kept: &Kept) -> Result<String, String> {
    let part = |of: &str, packed: &[u8]| {
        let packed = STANDARD.encode(packed);
        format!("<script type=\"text/plain\" data-part=\"{of}\">{packed}</script>\n")
    };
    let mut packed = GzEncoder::new(Vec::new(), Compression::best());
    let packed = packed.write_all(content.to_string().as_bytes()).and_then(|()| packed.finish());
    let mut parts = part("content", &packed.map_err(|why| why.to_string())?);
    parts.extend(kept.pages.iter().map(|page| part("totals", &page.packed)));
    parts.extend(kept.rows.iter().map(|rows| part("rows", &rows.packed)));
    let title = escaped(content["title"].as_str().unwrap_or("Dashboard"));
    let mut page = empty.to_string();
    for (place, what) in
        [("<!--parts-->", parts), ("<title>Dashboard</title>", format!("<title>{title}</title>"))]
    {
        if page.matches(place).count() != 1 {
            return Err(NO_PAGE.into());
        }
        page = page.replacen(place, &what, 1);
    }
    Ok(page)
}

fn escaped(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Writes an export, as the other canvases do. A `build/` folder that this makes ignores all it holds; one that is there
/// already may hold files that git should see, so it is left as it is. Returns what to say about that.
fn write_out(root: &Path, file: &str, bytes: &[u8]) -> std::io::Result<Option<String>> {
    let to = root.join(file);
    // A link in the project can lead anywhere.
    let there = to.ancestors().skip(1).find(|folder| folder.symlink_metadata().is_ok());
    let there = std::fs::canonicalize(there.unwrap_or(root))?;
    if !there.starts_with(std::fs::canonicalize(root)?) {
        return Err(std::io::Error::other("its folder is a link that leads out of the project"));
    }
    if !root.join("build").exists() {
        canvas_engine::docs::write_atomic(&root.join("build/.gitignore"), b"*\n")?;
    }
    canvas_engine::docs::write_atomic(&to, bytes)?;
    // 1 means that it is not ignored. Anything else is a folder without git.
    let mut git = Command::new("git");
    // Without it a console window opens for a moment on Windows (CREATE_NO_WINDOW).
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut git, 0x0800_0000);
    git.arg("-C").arg(root).args(["check-ignore", "-q", "--", file]);
    let ignored = git.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    let is_seen = ignored.is_ok_and(|status| status.code() == Some(1));
    Ok(is_seen
        .then(|| format!("Git does not ignore `{file}` here, so take care not to commit it.")))
}
