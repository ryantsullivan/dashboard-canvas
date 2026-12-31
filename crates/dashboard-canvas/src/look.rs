//! How Claude sees its work: the real page, in the machine's browser, without a window. `canvas/src/see.tsx` is that page. It
//! gets everything from here and has no way to change anything, so Claude can use it as a reader does.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use canvas_browser::{Failed, Reply, Seen, Sight};
use canvas_engine::axum::body::Bytes;
use canvas_engine::tools::arg_opt_str;
use canvas_engine::{Engine, LiveDoc, ToolError, ToolOutput, encode_query};
use dash_model::{Parts, split};
use serde_json::{Value, json};

use crate::asked::{page_about, page_title, pages, widget_name};
use crate::tools::answer;
use crate::{DashboardModule, desk, live, model, requests, text};

/// The room that the page has beside the list of pages, in a window of the usual size.
const WIDTH: u32 = 1180;
const HEIGHT: u32 = 850;
/// How much of the data goes in one answer, in bytes. The browser hangs up at about 100 MB, and it gets a third more.
const PART: usize = 48 << 20;
/// A page with a million rows takes some seconds.
const PATIENCE: Duration = Duration::from_secs(60);
const NO_BROWSER: &str = "This machine has no Chrome, Chromium or Edge that can be started here, so the page cannot be looked at. \
     Check what the widgets show with read_numbers, and tell the person that you have not seen the page.";
const READY: &str = "new Promise((done, failed) => {
    const look = () => (window.lookAtPage ? window.lookAtPage().then(done, failed) : setTimeout(look, 20));
    look();
})";

fn said(failed: Failed) -> String {
    format!(
        "The page could not be looked at. {failed} Check the numbers with read_numbers, and say that you have not seen it."
    )
}

/// What the page asks for.
struct Desk {
    web: PathBuf,
    asked: Vec<u8>,
    /// What the page gets of the data, or the sentence that says why there is none, in pieces of at most [`PART`].
    data: Vec<Bytes>,
}

fn pieces(all: Vec<Bytes>) -> Vec<Bytes> {
    let cut = |one: Bytes| {
        let starts = (0..one.len()).step_by(PART);
        starts.map(|at| one.slice(at..one.len().min(at + PART))).collect::<Vec<_>>()
    };
    all.into_iter().flat_map(cut).collect()
}

impl Desk {
    fn answer(&self, address: &str) -> Reply {
        let (path, query) = address.split_once('?').unwrap_or((address, ""));
        let reply = |status: u16, kind: &str, body: &[u8]| Reply {
            status,
            kind: kind.into(),
            body: body.to_vec(),
        };
        match path {
            "/api/dashboard/see" => reply(200, "application/json", &self.asked),
            "/api/dashboard/data" => {
                let part = query.strip_prefix("part=").and_then(|part| part.parse().ok());
                let part: Option<usize> = part;
                let own = part.and_then(|part| self.data.get(part));
                reply(200, "application/octet-stream", own.map_or(&[], |own| own))
            }
            _ => match path.strip_prefix("/k/dashboard/").and_then(|file| self.file(file)) {
                Some((kind, body)) => Reply { status: 200, kind: kind.into(), body },
                None => reply(404, "text/plain", b""),
            },
        }
    }

    /// A file of the page.
    fn file(&self, name: &str) -> Option<(&'static str, Vec<u8>)> {
        let name = if name.is_empty() { "index.html" } else { name };
        if !Path::new(name).components().all(|part| matches!(part, Component::Normal(_))) {
            return None;
        }
        let kind = match name.rsplit_once('.')?.1 {
            "html" => "text/html; charset=utf-8",
            "js" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "wasm" => "application/wasm",
            "woff2" => "font/woff2",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            _ => "application/octet-stream",
        };
        Some((kind, std::fs::read(self.web.join(name)).ok()?))
    }
}

/// The widgets as the page takes them, and the pages in their order.
fn told(parts: &Parts, page: &str, args: &Value, data: (u16, usize)) -> Value {
    let widgets = parts.iter().filter(|(name, _)| split(name).0 == "widgets");
    let widgets: serde_json::Map<String, Value> =
        widgets.map(|(name, part)| (split(name).1.to_string(), json!(part))).collect();
    let pages: Vec<Value> = pages(parts)
        .iter()
        .map(|page| {
            let mut out = json!({ "id": page, "title": page_title(parts, page) });
            if let Some(about) = page_about(parts, page) {
                out["about"] = about.into();
            }
            out
        })
        .collect();
    let mut out = json!({
        "pages": pages,
        "page": page,
        "widgets": widgets,
        "steps": args["steps"].as_array().cloned().unwrap_or_default(),
        "every": args["everyStep"] == true,
        "data": { "status": data.0, "parts": data.1 },
    });
    if let Some(widget) = arg_opt_str(args, "widget") {
        out["widget"] = widget.into();
    }
    out
}

impl DashboardModule {
    pub async fn look(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        live: &LiveDoc,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let now = live::read(live.doc()).0;
        let parts = desk::proposed(&now);
        let is_suggested = dash_model::content(&parts) != dash_model::content(&now);
        let first = || pages(&parts).first().map(ToString::to_string);
        let page = match (arg_opt_str(args, "widget"), arg_opt_str(args, "page")) {
            (Some(widget), page) => {
                let part = parts.get(&format!("widgets/{widget}")).ok_or_else(|| {
                    ToolError::new(format!(
                        "There is no widget `{widget}`. read_dashboard gives the ids of all."
                    ))
                })?;
                // The steps can begin on another page.
                Some(page.unwrap_or_else(|| text(part, "page")).to_string())
            }
            (None, Some(page)) => Some(page.to_string()),
            (None, None) => first(),
        };
        let page = page.ok_or_else(|| ToolError::new("This dashboard has no page to look at."))?;
        if !parts.contains_key(&format!("pages/{page}")) {
            return Err(ToolError::new(format!(
                "There is no page `{page}`. read_dashboard gives the ids of all."
            )));
        }
        let web = engine.config.web_dir.clone().filter(|web| web.join("index.html").is_file());
        let web = web.ok_or_else(|| ToolError::new("The page of this canvas is not here."))?;
        let browser = canvas_browser::find().ok_or_else(|| ToolError::new(NO_BROWSER))?;
        let status = match arg_opt_str(args, "widget") {
            Some(widget) => {
                let part = &parts[&format!("widgets/{widget}")];
                format!("Looking at {}", widget_name(widget, part))
            }
            None => format!("Looking at {}", page_title(&parts, &page)),
        };
        self.show(engine, path, status, json!({ "page": page }));

        let sight = Sight {
            address: format!("/k/dashboard/?see&dashboard={}", encode_query(path)),
            width: WIDTH,
            height: HEIGHT,
            dark: args["dark"] == true,
            ready: READY.into(),
        };
        let (root, kept, args) = (self.root.clone(), self.kept.clone(), args.clone());
        let work = move || -> Result<Seen, String> {
            let data = match model::path_in(&parts) {
                Ok(Some(model)) => requests::data_of(&root, &model, &kept),
                Ok(None) => Err(requests::no_data()),
                Err(why) => Err(requests::refused(why)),
            };
            let (status, data) = match data {
                Ok(data) => (200, pieces(data)),
                Err(refused) => (refused.0.as_u16(), pieces(vec![refused.1.into()])),
            };
            let asked = told(&parts, &page, &args, (status, data.len()));
            let desk = Desk { web, asked: asked.to_string().into_bytes(), data };
            canvas_browser::see(&browser, PATIENCE, &sight, move |address| desk.answer(address))
                .map_err(said)
        };
        let seen = tokio::task::spawn_blocking(work).await;
        let seen = seen
            .map_err(|_| ToolError::new("The page could not be looked at."))?
            .map_err(ToolError::new)?;

        let shows = seen.says.iter().flat_map(|one| one["shows"].as_array()).flatten();
        let shows: Vec<&Value> = shows.collect();
        let mut out = seen.says.last().map(|last| last["found"].clone()).unwrap_or_default();
        out["pictures"] = json!(shows);
        if is_suggested {
            out["withSuggestions"] =
                "This is how it looks once your open suggestions are accepted.".into();
        }
        Ok(seen.pictures.into_iter().fold(answer(out), ToolOutput::with_png))
    }
}
