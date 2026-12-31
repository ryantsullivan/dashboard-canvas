//! What the page asks under `/api/dashboard/`. An error is a sentence for the person.

use std::collections::VecDeque;
use std::convert::Infallible;
use std::path::Path;
use std::pin::Pin;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::task::{Context, Poll};

use canvas_engine::axum::body::{Body, Bytes, HttpBody};
use canvas_engine::axum::extract::{Query, State};
use canvas_engine::axum::http::{StatusCode, header::CONTENT_TYPE};
use canvas_engine::axum::response::{IntoResponse, Response};
use canvas_engine::axum::routing::{get, post};
use canvas_engine::axum::{Json, Router};
use canvas_engine::docs::is_project_path;
use canvas_engine::{Engine, LiveDoc, ToolError, doc_key, place_for};
use dash_model::{Edit, MAIN, Parts, changes, content, diff, merge, settle, split, standing};
use http_body::{Frame, SizeHint};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::copies::{self, Copied};
use crate::export::{Export, Wanted as Exported};
use crate::live::{self, ORIGIN_PERSON};
use crate::model::{self, Back, Wanted};
use crate::store::Folder;
use crate::versions::{Version, Versions};
use crate::{DashboardModule, ENDING, KIND, adding, data, title_of, titled};

/// The folder of a dashboard's drafts, and what a draft has of its start.
const DRAFTS: &str = "/drafts/";
const START: &str = "start.json";
/// The most letters of a name that somebody gives.
const NAME: usize = 200;

pub struct Refused(pub StatusCode, pub String);

impl From<ToolError> for Refused {
    fn from(err: ToolError) -> Self {
        Self(StatusCode::CONFLICT, err.0)
    }
}

impl IntoResponse for Refused {
    fn into_response(self) -> Response {
        (self.0, self.1).into_response()
    }
}

pub fn refused(why: impl Into<String>) -> Refused {
    Refused(StatusCode::CONFLICT, why.into())
}

type Answer = Result<Json<Value>, Refused>;

#[derive(Clone)]
struct Asked {
    module: DashboardModule,
    engine: Arc<Engine>,
}

pub fn routes(module: DashboardModule, engine: Arc<Engine>) -> Router {
    Router::new()
        .route("/describe", get(describe))
        .route("/data", get(data))
        .route("/model", post(change_model))
        .route("/model/verify", post(verify))
        .route("/data/files", get(files))
        .route("/data/add", post(add_data))
        .route("/suggestions/settle", post(settle_some))
        .route("/versions", get(versions))
        .route("/version", get(version))
        .route("/versions/keep", post(keep))
        .route("/versions/restore", post(restore))
        .route("/drafts/begin", post(begin_draft))
        .route("/drafts/use", post(use_draft))
        .route("/claude/undo", post(undo_claude))
        .route("/export/look", post(look_at_export))
        .route("/export", post(export))
        .route("/export/copy", post(take_copy))
        .with_state(Asked { module, engine })
}

impl Asked {
    /// The path, when a dashboard is there.
    fn path(&self, path: &str) -> Result<String, Refused> {
        let root = &self.module.root;
        let folder = root.join(path);
        let inside = || Some(folder.canonicalize().ok()?.starts_with(root.canonicalize().ok()?));
        match path.ends_with(ENDING) && is_project_path(path) && inside() == Some(true) {
            true => Ok(path.to_string()),
            false => Err(Refused(StatusCode::NOT_FOUND, "This dashboard is not here.".into())),
        }
    }

    fn now(&self, path: &str) -> Result<Parts, Refused> {
        self.module.now(&self.engine, path).map_err(|err| {
            Refused(StatusCode::NOT_FOUND, format!("This dashboard cannot be opened: {err:#}."))
        })
    }

    async fn live(&self, path: &str) -> Result<Arc<LiveDoc>, Refused> {
        Ok(self.module.live(&self.engine, path).await?)
    }

    /// Changes the model, and says what the page needs: the model as it is now, and what takes the change back.
    async fn model(&self, at: &str, wanted: Wanted) -> Result<Value, Refused> {
        let made = self.module.change_model(&self.engine, at, wanted, ORIGIN_PERSON).await;
        let made = made.map_err(refused)?;
        Ok(json!({
            "back": made.back,
            "moved": made.moved,
            "leftBehind": made.left_behind,
            "model": made.file.view(),
            "data": data::stamp(&self.module.root, at),
            "rows": made.rows,
        }))
    }

    fn versions(&self) -> Versions {
        Versions::new(&self.module.root)
    }

    /// The change is in the document. Whether it is in the files too decides if it counts as done.
    async fn saved(&self, live: &LiveDoc) -> Result<(), Refused> {
        let saved = self.engine.docs.flush(&live.key).await;
        saved.map_err(|err| refused(format!("It is changed, and not saved yet: {err:#}.")))
    }

    /// Keeps what is there now, puts other parts in its place, and names the version that brings it back.
    async fn put(
        &self,
        path: &str,
        name: &str,
        to: impl FnOnce(&Parts) -> Parts,
    ) -> Result<String, Refused> {
        let live = self.live(path).await?;
        let now = content(&live::read(live.doc()).0);
        let before = self.versions().keep_own(path, name, &now).map_err(|err| {
            refused(format!("Nothing was changed, as what is here now could not be kept: {err}."))
        })?;
        live::write(live.doc(), ORIGIN_PERSON, &diff(&now, &to(&now)));
        self.saved(&live).await?;
        Ok(before.id)
    }
}

/// The dashboard that a draft is of.
pub fn of_draft(path: &str) -> Option<&str> {
    path.rsplit_once(DRAFTS).map(|(of, _)| of).filter(|of| of.ends_with(ENDING))
}

/// The name on the person's commits here. Where Claude commits under its own name, that is not the person's.
fn person_in(root: &Path) -> Option<String> {
    let mut git = Command::new("git");
    // Without it a console window opens for a moment on Windows (CREATE_NO_WINDOW).
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut git, 0x0800_0000);
    git.arg("-C").arg(root).args(["config", "--get", "user.name"]);
    let asked = git.stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    let name = String::from_utf8(asked.stdout).ok()?;
    let name = name.trim();
    let is_claude = ["claude", "claude code"].contains(&&*name.to_lowercase());
    (!name.is_empty() && !is_claude).then(|| name.chars().take(80).collect())
}

/// A name on one line, or what is said without one.
fn name_of(name: &str, without: &str) -> Result<String, Refused> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    match name.chars().take(NAME).collect::<String>() {
        name if name.is_empty() => Err(refused(without)),
        name => Ok(name),
    }
}

#[derive(Deserialize)]
struct At {
    #[serde(default)]
    path: String,
    #[serde(default)]
    id: String,
}

/// The model of a dashboard and the tables that it reads, for the metrics engine in the page.
async fn data(State(asked): State<Asked>, Query(at): Query<At>) -> Result<Response, Refused> {
    let path = asked.path(&at.path)?;
    let parts = asked.now(&path)?;
    let model = model::path_in(&parts).map_err(refused)?.ok_or_else(no_data)?;
    let (root, kept) = (asked.module.root.clone(), asked.module.kept.clone());
    let read = tokio::task::spawn_blocking(move || data_of(&root, &model, &kept)).await;
    let parts = read.map_err(|_| refused("The data could not be read."))??;
    let body = Body::new(InParts(parts.into()));
    Ok(([(CONTENT_TYPE, "application/octet-stream")], body).into_response())
}

pub fn no_data() -> Refused {
    Refused(StatusCode::NOT_FOUND, "This dashboard has no data yet.".into())
}

/// An answer whose parts are kept elsewhere, so they are not copied into one.
struct InParts(VecDeque<Bytes>);

impl HttpBody for InParts {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        Poll::Ready(self.0.pop_front().map(|part| Ok(Frame::data(part))))
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.0.iter().map(|part| part.len() as u64).sum())
    }
}

/// The same in parts, one after the other: the length of a JSON text in four bytes, the lowest first, the text, and then the
/// rows of each table in it that has `bytes`, as many as that says. `canvas/src/loading.ts` reads it.
pub fn data_of(root: &Path, model: &str, kept: &data::Kept) -> Result<Vec<Bytes>, Refused> {
    // First, so that the page asks again when something changes while this is read.
    let stamp = json!(data::stamp(root, model));
    let file = canvas_model::disk::read(root, model)
        .map_err(|err| refused(format!("`{model}` cannot be read: {err}.")))?;
    let Some(file) = file else {
        let why = format!("The data model `{model}` is not here.");
        return Err(Refused(StatusCode::NOT_FOUND, why));
    };
    let metrics =
        file.metrics().map_err(|problem| refused(format!("`{model}` has a mistake: {problem}")))?;
    let data::Tables { about: tables, rows, missing } =
        data::tables(root, model, &metrics, kept).map_err(refused)?;
    let view = json!(file.view());
    let missing = match missing.is_empty() {
        true => String::new(),
        false => format!("\"missing\":{},", json!(missing)),
    };
    let text = format!("{{\"model\":{view},\"tables\":{tables},{missing}\"stamp\":{stamp}}}");
    let length = (text.len() as u32).to_le_bytes().to_vec();
    Ok([length.into(), text.into()].into_iter().chain(rows).collect())
}

#[derive(Deserialize)]
struct ChangeModel {
    path: String,
    #[serde(default)]
    edits: Vec<canvas_model::Edit>,
    /// What an earlier answer gave as `back`, in place of `edits`.
    back: Option<Back>,
}

/// Changes the metrics, all of the edits or none. The answer has the model as it is now, so that the page need not
/// load its rows again.
async fn change_model(State(asked): State<Asked>, Json(body): Json<ChangeModel>) -> Answer {
    let path = asked.path(&body.path)?;
    let at = model::path_in(&asked.now(&path)?)
        .map_err(refused)?
        .ok_or_else(|| refused("This dashboard has no data yet."))?;
    if body.back.is_none() {
        let (module, engine) = (asked.module.clone(), asked.engine.clone());
        let (edits, model) = (body.edits.clone(), at.clone());
        let shown = tokio::task::spawn_blocking(move || {
            let all = module.on_model(&engine, &model);
            model::shows_tables(&module.root, &model, &edits, &all, &module.kept)
        });
        if shown.await.unwrap_or_default() {
            return Err(refused("A widget or a metric still uses this data. Change that first."));
        }
    }
    let wanted = body.back.map_or(Wanted::Edits(body.edits), Wanted::Back);
    asked.model(&at, wanted).await.map(Json)
}

#[derive(Deserialize)]
struct Verify {
    path: String,
    metric: String,
    /// The day where the person is. Without one, the mark goes.
    on: Option<String>,
}

/// Marks a metric as verified by the person who pressed the button, or takes the mark away. No tool of the AI does this.
async fn verify(State(asked): State<Asked>, Json(body): Json<Verify>) -> Answer {
    let path = asked.path(&body.path)?;
    let at = model::path_in(&asked.now(&path)?)
        .map_err(refused)?
        .ok_or_else(|| refused("This dashboard has no data yet."))?;
    let edit = match body.on {
        None => json!({ "op": "unverify", "metric": body.metric }),
        Some(on) => {
            let root = asked.module.root.clone();
            let by = tokio::task::spawn_blocking(move || person_in(&root)).await.ok().flatten();
            let by = by.unwrap_or_else(|| "a person".into());
            json!({ "op": "verify", "metric": body.metric, "by": by, "on": on })
        }
    };
    let edit = serde_json::from_value(edit).map_err(|_| refused("This is no day."))?;
    asked.model(&at, Wanted::Mark(edit)).await.map(Json)
}

/// The files of the project that data can come from.
async fn files(State(asked): State<Asked>, Query(at): Query<At>) -> Answer {
    let path = asked.path(&at.path)?;
    let model = model::path_in(&asked.now(&path)?).map_err(refused)?;
    let root = asked.module.root.clone();
    let found = tokio::task::spawn_blocking(move || adding::files(&root, model.as_deref())).await;
    Ok(Json(json!({ "files": found.map_err(|_| refused("The files could not be found."))? })))
}

#[derive(Deserialize)]
struct AddData {
    path: String,
    files: Vec<String>,
}

/// Takes files into the model, and makes the model when the dashboard has none.
async fn add_data(State(asked): State<Asked>, Json(body): Json<AddData>) -> Answer {
    let path = asked.path(&body.path)?;
    let of = path.clone();
    let own = model::path_in(&asked.now(&path)?).map_err(refused)?;
    let root = asked.module.root.clone();
    let named = own.clone();
    let planned = tokio::task::spawn_blocking(move || {
        let at =
            named.unwrap_or_else(|| adding::new_model(&root, of_draft(&path).unwrap_or(&path)));
        let planned = adding::plan(&root, &at, &body.files)?;
        // The model that a dashboard names can be gone, with its folder.
        if let Some(folder) = root.join(&at).parent() {
            std::fs::create_dir_all(folder).map_err(|err| err.to_string())?;
        }
        canvas_model::disk::change(&root, &at, &[]).map_err(|err| err.to_string())?;
        Ok((at, planned))
    });
    let planned: Result<_, String> =
        planned.await.map_err(|_| refused("The file could not be read."))?;
    let (at, planned) = planned.map_err(refused)?;
    let mut out = asked.model(&at, Wanted::Edits(planned.edits)).await?;
    if own.is_none() {
        let live = asked.live(&of).await?;
        let edit = Edit::Set { part: MAIN.into(), field: "model".into(), value: at.into() };
        live::write(live.doc(), ORIGIN_PERSON, &[edit]);
        asked.saved(&live).await?;
    }
    out["notes"] = planned.notes.into();
    Ok(Json(out))
}

async fn describe(State(asked): State<Asked>, Query(at): Query<At>) -> Answer {
    let path = asked.path(&at.path)?;
    let parts = asked.now(&path)?;
    let folder = asked.module.root.join(&path);
    let problems = match asked.engine.docs.get(&doc_key(KIND, &path)) {
        Some(live) => asked.module.store.problems(&path, live.doc()),
        None => Folder::read(&folder).map(|read| read.problems()).unwrap_or_default(),
    };
    let stands =
        |part| changes(part).iter().map(|change| standing(&parts, change).name().into()).collect();
    let suggestions: serde_json::Map<String, Value> = parts
        .iter()
        .filter(|(name, _)| split(name).0 == "suggestions")
        .map(|(name, part)| (split(name).1.to_string(), Value::Array(stands(part))))
        .collect();
    let mut drafts: Vec<(String, String)> = std::fs::read_dir(folder.join("drafts"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let draft = format!("{path}{DRAFTS}{}", entry.file_name().to_str()?);
            let parts =
                asked.module.now(&asked.engine, &draft).ok().filter(|_| draft.ends_with(ENDING))?;
            Some((draft, title_of(&parts)))
        })
        .collect();
    drafts.sort();
    let drafts: Value =
        drafts.into_iter().map(|(path, title)| json!({ "path": path, "title": title })).collect();
    Ok(Json(json!({
        "path": path,
        "title": title_of(&parts),
        "person": person_in(&asked.module.root),
        "problems": problems,
        "drafts": drafts,
        "draftOf": of_draft(&path),
        "suggestions": suggestions,
    })))
}

#[derive(Deserialize)]
struct Settle {
    path: String,
    id: String,
    accept: bool,
    changes: Option<Vec<usize>>,
}

async fn settle_some(State(asked): State<Asked>, Json(body): Json<Settle>) -> Answer {
    let path = asked.path(&body.path)?;
    let live = asked.live(&path).await?;
    let (parts, _) = live::read(live.doc());
    let settled = settle(&parts, &body.id, body.accept, body.changes.as_deref())
        .ok_or_else(|| refused("This suggestion is settled already."))?;
    live::write(live.doc(), ORIGIN_PERSON, &settled.edits);
    asked.saved(&live).await?;
    asked.module.after_settling(&asked.engine, &path, &live, body.accept).await;
    let left: Value =
        settled.refused.iter().map(|one| json!({ "change": one.change, "why": one.why })).collect();
    Ok(Json(json!({ "settled": settled.settled, "refused": left })))
}

async fn versions(State(asked): State<Asked>, Query(at): Query<At>) -> Answer {
    let path = asked.path(&at.path)?;
    let all: Value = asked.versions().list(&path).iter().map(Version::about).collect();
    Ok(Json(json!({ "versions": all })))
}

fn one_version(asked: &Asked, path: &str, id: &str) -> Result<Version, Refused> {
    let gone = || Refused(StatusCode::NOT_FOUND, "This version is not here any more.".into());
    asked.versions().get(path, id).ok_or_else(gone)
}

async fn version(State(asked): State<Asked>, Query(at): Query<At>) -> Answer {
    let path = asked.path(&at.path)?;
    let version = one_version(&asked, &path, &at.id)?;
    let mut about = version.about();
    about["parts"] = version.file().remove("parts").unwrap_or_default();
    Ok(Json(about))
}

#[derive(Deserialize)]
struct Named {
    path: String,
    #[serde(default)]
    name: String,
}

async fn keep(State(asked): State<Asked>, Json(body): Json<Named>) -> Answer {
    let path = asked.path(&body.path)?;
    let name = name_of(&body.name, "Give the version a name first.")?;
    let kept = asked.versions().keep(&path, &name, &asked.now(&path)?);
    let kept = kept.map_err(|err| refused(format!("The version was not kept: {err}.")))?;
    Ok(Json(json!({ "id": kept.id })))
}

async fn restore(State(asked): State<Asked>, Json(body): Json<At>) -> Answer {
    let path = asked.path(&body.path)?;
    let version = one_version(&asked, &path, &body.id)?;
    let before = asked.put(&path, "Before restoring", |_| version.parts).await?;
    Ok(Json(json!({ "before": before })))
}

async fn begin_draft(State(asked): State<Asked>, Json(body): Json<Named>) -> Answer {
    let path = asked.path(&body.path)?;
    if of_draft(&path).is_some() {
        return Err(refused("This is an exploration already."));
    }
    let name = name_of(&body.name, "Give the exploration a name first.")?;
    let parts = titled(&asked.now(&path)?, &name);
    let drafts = format!("{path}{}", DRAFTS.trim_end_matches('/'));
    let draft = place_for(&asked.engine, KIND, &drafts, &name, "draft", ENDING);
    // First, since a draft without it could not be used.
    let start = asked.module.root.join(&draft).join(START);
    asked.module.make(&draft, &parts)?;
    if let Err(err) = Version::new(&name, &parts).write(&start) {
        let _ = std::fs::remove_dir_all(asked.module.root.join(&draft));
        return Err(refused(format!("The exploration was not made: {err}.")));
    }
    Ok(Json(json!({ "path": draft })))
}

async fn use_draft(State(asked): State<Asked>, Json(body): Json<Named>) -> Answer {
    let draft = asked.path(&body.path)?;
    let of = of_draft(&draft).ok_or_else(|| refused("This is not an exploration."))?;
    let path = asked.path(of)?;
    let start = asked.module.root.join(&draft).join(START);
    let was = Version::at(&start).ok_or_else(|| {
        refused("Nothing was changed: what the exploration started from cannot be read.")
    })?;
    let new = content(&asked.now(&draft)?);
    let mut both = Vec::new();
    let before = asked
        .put(&path, "Before the exploration", |now| {
            let merged = merge(&was.parts, &new, now);
            both = merged.both;
            let mut then = now.clone();
            dash_model::apply(&mut then, &merged.edits);
            then
        })
        .await?;
    // Used once more, only what changes from now on goes over.
    if let Err(err) = Version::new(&was.name, &new).write(&start) {
        crate::log!("{draft} keeps its old start: {err}");
    }
    Ok(Json(json!({ "path": path, "before": before, "both": both })))
}

async fn undo_claude(State(asked): State<Asked>, Json(body): Json<At>) -> Answer {
    let path = asked.path(&body.path)?;
    let live = asked.live(&path).await?;
    let undone = asked.module.undo_last(&asked.engine, &path, &live).await?;
    asked.saved(&live).await?;
    Ok(Json(undone))
}

/// Runs a part of an export beside the page's other questions, since it reads all of the data.
async fn exporting<T: Send + 'static>(
    asked: Asked,
    wanted: Exported,
    work: fn(&Export) -> Result<T, String>,
) -> Result<T, Refused> {
    let path = asked.path(&wanted.path)?;
    let model = model::path_in(&asked.now(&path)?).map_err(refused)?;
    let web = asked.engine.config.web_dir.clone();
    let run = move || {
        let DashboardModule { root, exported, .. } = &asked.module;
        work(&Export { root, model, web, last: exported, wanted })
    };
    let done = tokio::task::spawn_blocking(run).await;
    done.map_err(|_| refused("The file could not be made."))?.map_err(refused)
}

async fn look_at_export(State(asked): State<Asked>, Json(wanted): Json<Exported>) -> Answer {
    Ok(Json(exporting(asked, wanted, |export| export.look()).await?))
}

/// A line of JSON that says where the file is kept, and after it the file.
async fn export(
    State(asked): State<Asked>,
    Json(wanted): Json<Exported>,
) -> Result<Response, Refused> {
    let (file, note, html) = exporting(asked, wanted, |export| export.save()).await?;
    let said = json!({ "file": file, "note": note });
    Ok(([(CONTENT_TYPE, "application/octet-stream")], format!("{said}\n{html}")).into_response())
}

/// Takes in what a reader moved in a saved file, as suggestions.
async fn take_copy(State(asked): State<Asked>, Json(body): Json<Copied>) -> Answer {
    let path = asked.path(&body.path)?;
    let live = asked.live(&path).await?;
    let (parts, _) = live::read(live.doc());
    let taken = copies::take(&parts, &body, &canvas_talk::now_after(None)).map_err(refused)?;
    if !taken.edits.is_empty() {
        live::write(live.doc(), ORIGIN_PERSON, &taken.edits);
        asked.saved(&live).await?;
    }
    Ok(Json(json!({
        "suggested": taken.suggested, "had": taken.had, "moved": taken.moved, "gone": taken.gone,
    })))
}
