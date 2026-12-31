//! Claude's tools. Each reads the live document, works out what the call asks for (`asked`), and lands it at once or
//! as a suggestion (`desk`). Everything is in the files when a tool answers.

use std::sync::Arc;

use canvas_engine::docs::is_project_path;
use canvas_engine::home::{everything, everything_schema, wants_everything};
use canvas_engine::tools::{arg_opt_str, arg_str};
use canvas_engine::{Content, Engine, LiveDoc, ToolError, ToolOutput, ToolSpec, encode_query};
use dash_model::{Edit, MAIN, Part, Parts, changes, content, diff, settle, split, standing};
use serde_json::{Map, Value, json};

use crate::asked::{
    self, Asked, add, change, change_pages, page_about, page_title, pages, widget_json, widgets_on,
};
use crate::desk::{self, Back, Desk, Landed, Way, Wish, named, not_approved, proposed};
use crate::drafting::{self, Lines};
use crate::model::{self, Step, Wanted};
use crate::requests::of_draft;
use crate::store::Folder;
use crate::talk::dashboards;
use crate::{DashboardModule, ENDING, by_path, first, live, text, title_of, waiting};
use crate::{adding, data, numbers, tables};

/// The origin of what Claude changes with a tool.
pub const ORIGIN_CLAUDE: &str = "claude";
/// What people read as the author of its suggestions and answers.
pub const AI_NAME: &str = "AI";

/// An answer without the spaces that only make it longer.
pub fn answer(value: Value) -> ToolOutput {
    ToolOutput { content: vec![Content::Text(value.to_string())], structured: Some(value) }
}

fn object(properties: Value, required: &[&str]) -> Value {
    json!({
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": false,
    })
}

fn said(description: &str) -> Value {
    json!({ "type": "string", "description": description })
}

pub fn specs() -> Vec<ToolSpec> {
    let path = || said("Such as reports/shops.dash");
    let ids =
        |of: &str| json!({ "type": "array", "items": { "type": "string" }, "description": of });
    let place = json!({
        "type": "object",
        "description": "Columns of 48 across, rows of 16 px down, from the top left. Whole numbers of at least 4 for w and h; `free: true` lies over the grid.",
        "properties": {
            "x": { "type": "number" }, "y": { "type": "number" },
            "w": { "type": "number" }, "h": { "type": "number" },
            "free": { "type": "boolean" }, "layer": { "type": "number" }
        },
        "additionalProperties": false,
    });
    let optional = json!({ "type": ["string", "null"] });
    let widget = |more: Value, required: &[&str]| {
        let mut properties = json!({
            "type": { "type": "string", "enum": ["data", "filter", "words"] },
            "sentence": { "type": ["string", "null"], "description": "What a data widget or a filter shows, such as `Show Revenue by Month as a line`. `Set Price rise as a slider` in a filter lets readers move an input of the model. When it shows something else than before, give a `title` and `words` that fit, or null." },
            "words": { "type": ["string", "null"], "description": "The text of a words widget. In a data widget, one line under its title with what its numbers say. Braces hold what follows the data: `{gap}`, `{IF(gap < 0, \"behind\", \"ahead\")}` or `{LOWEST(Shops[Shop], gap)}`." },
            "look": { "type": ["string", "null"], "enum": ["answer", null], "description": "`answer` for the words that a page opens with: the first line is large." },
            "title": optional,
            "place": place,
            "chart": { "type": ["object", "null"], "description": "Settings of its chart, by part: `{ \"labels\": { \"show\": \"all\" }, \"marks\": { \"best\": \"callout highest\" } }`. Only what you name changes." },
            "start": { "type": ["array", "null"], "description": "The values that a filter starts with, such as `[2026]`." },
            "ignores": { "type": ["array", "null"], "items": { "type": "string" }, "description": "Fields whose filters it does not follow, such as `[\"Shops[Region]\"]`, for a number that needs all of them. `clicks` leaves out what is picked in other widgets. The list replaces the one before." },
            "group": { "type": ["string", "null"], "description": "An id that widgets of one group share." },
            "locked": { "type": "boolean" },
        });
        for (key, value) in more.as_object().into_iter().flatten() {
            properties[key] = value.clone();
        }
        json!({ "type": "array", "items": object(properties, required) })
    };
    let batch = said(
        "A word for the request, the same in all calls for it and new for the next one. They are then accepted or taken back as one.",
    );
    // How a change lands is the same in every tool that makes one.
    let lands = |mut properties: Value| {
        properties["path"] = path();
        properties["reason"] =
            said("One plain line on why, for the person. A suggestion needs it.");
        properties["batch"] = batch.clone();
        properties["mode"] = json!({ "type": "string", "enum": ["direct", "suggest"], "description": "Only when the person asks for one." });
        properties
    };
    vec![
        ToolSpec::new(
            "list_dashboards",
            "The dashboards in the project, with what waits in each.",
            object(json!({ "everything": everything_schema() }), &[]),
        )
        .read_only(),
        ToolSpec::new(
            "new_dashboard",
            "Make a dashboard with one empty page, and get the link to its canvas.",
            object(
                json!({ "path": path(), "title": said("Without one, it is called after its path.") }),
                &["path"],
            ),
        ),
        ToolSpec::new(
            "read_data",
            "What data files hold, before you draft: rows, and for each column its kind, how many different values it has, from where to where they go, and some of them. Also the models that the project has already.",
            object(
                json!({ "files": ids("Paths in the project, such as data/sales.csv, or data/shops.xlsx!Shops for one sheet.") }),
                &["files"],
            ),
        )
        .read_only(),
        ToolSpec::new(
            "draft_dashboard",
            "Make a whole dashboard from one request: you write the metrics and the questions, and get the charts, titles, filters and places. Load the dashboard-canvas skill first, which has the language. All of it is checked on the files, and nothing is made while something is wrong. Call it again to replace your draft, as long as nobody changed it.",
            object(
                lands(json!({
                    "title": said("What the dashboard is about, in two to five words."),
                    "headline": said("The answer to the request in one short sentence, which the page opens with in large letters: whether it is good or bad, and by how much. Numbers, names and every word that depends on the numbers stand in braces, so that it stays true: `We are {IF(gap < 0, \"behind\", \"ahead of\")} target by {ABS(gap)}, most of all in {LOWEST(Shops[Shop], gap)}.` draft.md has the words. Every page needs one."),
                    "summary": said("What the reader has to know next, in one to three short sentences under the headline, written the same way."),
                    "note": said("What a reader has to know to trust the numbers, in one to three short sentences at the end of the page: what was left out and why, and what the files cannot answer. Leave it out when there is nothing."),
                    "modelFile": said("The model that the lines go in. Without it, the dashboard's own, or one beside it."),
                    "model": { "type": "array", "items": { "type": "string" }, "description": "The lines that the model needs: tables, links, metrics, inputs and scenarios, each a string." },
                    "filters": ids("Only fields that the person asked to filter by. The usual filters come by themselves."),
                    "noFilters": ids("Fields that should get no filter, when one that came by itself does harm: `Calendar[Year]` when trends have to run over all years. `*` leaves only those in `filters`."),
                    "questions": {
                        "type": "array",
                        "description": "What the page has to answer, the most important first.",
                        "items": object(
                            json!({
                                "asks": said("The question as the person would put it."),
                                "metrics": ids("Names of metrics in the model."),
                                "by": ids("The fields that divide them, such as `Calendar[Month]` or `Shops[Shop]`. None for one number."),
                                "where": ids("Conditions, such as `Calendar[Year] = 2026`, or `orders > 1 BY Orders[Customer]` for only those with more than one order."),
                                "for": { "type": "string", "enum": ["compare", "parts", "mix", "target", "change", "steps", "stages", "together", "pattern", "exact"] },
                                "order": { "type": "array", "items": object(json!({ "by": { "type": "string" }, "down": { "type": "boolean" } }), &["by"]) },
                                "top": object(json!({ "field": { "type": "string" }, "count": { "type": "integer" }, "by": { "type": "string" }, "lowest": { "type": "boolean" }, "rest": { "type": "boolean" } }), &["field", "count", "by"]),
                                "total": { "type": "boolean", "description": "Whether a table has a line with the total. By itself it has one where the rows add up. `false` for people or things of which a sum means nothing." },
                                "limits": ids("Limits that the person named. A question with them is a table, and a number beyond a limit has a color: `margin below 20% danger` or `revenue below target danger`. A rule is a metric of this question, `below` or `above`, a number or another metric of it, and `danger`, `warning` or `success`. The first that holds counts."),
                                "as": said("Only a chart that the person named: pie, line, bars, table and so on, or `number` for a total that they asked for."),
                                "says": said("The answer to this question in one short sentence, for every chart and table. It stands under the title and is written like the headline: `{LOWEST(Shops[Shop], gap)} is furthest behind, by {ABS(MIN(gap BY Shops[Shop]))}.` It follows the filters of the page, but not a `where` of this question, so use a metric with that condition."),
                                "title": said("What the reader finds here, in two to seven words, for every chart and table: `Shops against their target`. No number and no result, since a filter changes both. A single number has its label and needs none."),
                                "page": said("The title of the page it goes on, only when they want several.")
                            }),
                            &["asks", "metrics"],
                        )
                    }
                })),
                &["path", "model", "questions"],
            ),
        ),
        ToolSpec::new(
            "change_metrics",
            "Add metrics, inputs and scenarios to a dashboard's model, or change, rename or remove some, in the language of draft.md. The person has the same metrics in their list and menus. Build them up: give each number that means something by itself a metric (`revenue`, `orders`), and combine those by name (`average_order = revenue / orders`), so that a change to one reaches all that are made of it. All are checked on the files, and none is changed while something is wrong. Sentences follow a new name. The answer has what each is made of, what uses it, and its number now.",
            object(
                json!({
                    "path": path(),
                    "batch": batch,
                    "metrics": ids("Whole lines, such as `average_order = revenue / orders \"Average order\" currency2` or `input price_rise = 0 from -0.2 to 0.3 step 0.01 \"Price rise\" percent`. One whose name is there takes its place."),
                    "rename": { "type": "array", "description": "Done first, so that `metrics` has the new names.", "items": object(json!({ "name": { "type": "string" }, "to": { "type": "string" } }), &["name", "to"]) },
                    "remove": ids("Names of metrics, inputs or scenarios that nothing uses."),
                    "confirmed": { "type": "boolean", "description": "Needed to change, rename or remove what is there already. Only when the person asked for that change." }
                }),
                &["path"],
            ),
        ),
        ToolSpec::new(
            "change_model",
            "Change the data under a dashboard, as the person can in its Data model view: add a file as a table, link tables, work out a field, say what a column holds, set the calendar or the currency, and build hierarchies. In the language of draft.md. Also gives an empty dashboard its first data. The page keeps all that is on it, so use this and not a new draft when a dashboard is there. All of it is checked on the files, and nothing changes while something is wrong. The answer has how each link fits the rows and how many rows of a field have a value: tell the person when much is without a match.",
            object(
                json!({
                    "path": path(),
                    "batch": batch,
                    "lines": ids("Whole lines, such as `table Shops from shops.csv`, `link Sales[Shop] -> Shops[Shop]`, `link Sales[Customer] <-> Tags[Customer]` where a row can match several, `Sales[Profit] = Sales[Revenue] - Sales[Cost]`, `column Sales[Placed] is date, day first`, `calendar year:Feb`, `currency EUR` or `level Shops[Region] > Shops[Shop] \"Places\"`. One about the same thing as a line that is there takes its place, so write all that it says. read_data shows the lines of every model."),
                    "rename": { "type": "array", "description": "Worked out fields only: `Sales[Profit]` to `Gain`. Done first, so that `lines` and `remove` have the new names.", "items": object(json!({ "name": { "type": "string" }, "to": { "type": "string" } }), &["name", "to"]) },
                    "remove": ids("Whole lines, or the name of a table, a worked out field or a hierarchy. The links, fields and hierarchies of a table go with it."),
                    "confirmed": { "type": "boolean", "description": "Needed to change or remove what is there already, and when numbers that are there can change. Only when the person asked for that change." }
                }),
                &["path"],
            ),
        ),
        ToolSpec::new(
            "open_dashboard",
            "Open a dashboard: the link to its canvas, its pages, and the names and ids of what is on them.",
            object(json!({ "path": path() }), &["path"]),
        )
        .read_only(),
        ToolSpec::new(
            "read_dashboard",
            "Read a dashboard in full, one page of it or some widgets: every field and place, and the open suggestions. `changedByOthers` says what the person changed since you last read it.",
            object(
                json!({
                    "path": path(),
                    "page": said("Only this page, by its id."),
                    "widgets": ids("Only these, by their ids."),
                    "suggested": { "type": "boolean", "description": "As it is once your open suggestions are accepted." }
                }),
                &["path"],
            ),
        )
        .read_only(),
        ToolSpec::new(
            "read_numbers",
            "Numbers to tell the person, worked out on the files: what widgets show when the page opens, or the answers to questions of your own. `sources` has the formula of each metric and the files that it comes from: say both with a number that you give. Nothing on the page changes.",
            object(
                json!({
                    "path": path(),
                    "widgets": ids("What these show, by their ids."),
                    "questions": {
                        "type": "array",
                        "items": object(
                            json!({
                                "metrics": ids("Names of metrics in the model."),
                                "by": ids("The fields that divide them, such as `Calendar[Month]`."),
                                "where": ids("Conditions, such as `Calendar[Year] = 2026` or `orders > 1 BY Orders[Customer]`."),
                                "order": { "type": "array", "items": object(json!({ "by": { "type": "string" }, "down": { "type": "boolean" } }), &["by"]) },
                                "limit": { "type": "integer", "minimum": 1 },
                                "total": { "type": "boolean" },
                                "inputs": { "type": "object", "description": "Inputs to move, such as `{ \"price_rise\": 0.05 }`. By `Inputs[Scenario]` shows the scenarios side by side." }
                            }),
                            &["metrics"],
                        )
                    },
                    "reach": {
                        "type": "array",
                        "description": "Finds the value of an input at which a metric reaches a goal.",
                        "items": object(
                            json!({
                                "metric": { "type": "string" },
                                "goal": { "type": "number" },
                                "input": said("The name of the input to move."),
                                "where": ids("Conditions."),
                                "inputs": { "type": "object", "description": "Where other inputs are meanwhile." }
                            }),
                            &["metric", "goal", "input"],
                        )
                    }
                }),
                &["path"],
            ),
        )
        .read_only(),
        ToolSpec::new(
            "look_at_page",
            "See a page as a person does, in a browser that nobody sees: a picture of it or of one widget, and `problems` that were measured on it, such as cut text, an empty widget or columns out of sight. With `steps` you use it first, as a reader does: pick in a filter, press a row, open another page. `steps` in the answer say what each one changed. Nothing is saved, and the person's own page stays as it is. Your open suggestions show as if they were accepted.",
            object(
                json!({
                    "path": path(),
                    "page": said("The id of a page. The first one without it."),
                    "widget": said("The id of a widget, for a picture of it alone."),
                    "steps": {
                        "type": "array",
                        "description": "In their order. In a filter, `click` its name first and then a value in the list that opens.",
                        "items": object(
                            json!({
                                "page": said("Open this page, by its id or title."),
                                "widget": said("Where to press, type or use a key: the id of a widget."),
                                "click": said("Press what has these words on it: a button, a name in a table, a choice in an open list."),
                                "add": { "type": "boolean", "description": "Hold Ctrl for it, which picks one more." },
                                "type": said("Write this into a field."),
                                "key": { "type": "string", "enum": ["Enter", "Escape", "Tab", "Space", "Backspace", "Delete", "Home", "End", "PageUp", "PageDown", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"] },
                                "times": { "type": "integer", "minimum": 1, "maximum": 50 }
                            }),
                            &[],
                        )
                    },
                    "everyStep": { "type": "boolean", "description": "A picture after each step, and not only at the end." },
                    "dark": { "type": "boolean" }
                }),
                &["path"],
            ),
        )
        .read_only(),
        ToolSpec::new(
            "add_widgets",
            "Add widgets to a page, or build a whole new page in one call. Without `x` and `y`, they go in rows under what is there, in the order you give. Lands at once on a page that is still being built, and as a suggestion elsewhere.",
            object(
                lands(json!({
                    "page": said("The id of the page they go on."),
                    "newPage": object(
                        json!({
                            "title": { "type": "string" },
                            "about": said("For a page about one thing at a time: the field with its table, such as `Shops[Shop]`. Readers open it from a row or a number of another page, with their filters."),
                            "after": said("The page before it. Last without it.")
                        }),
                        &["title"],
                    ),
                    "widgets": widget(json!({ "id": said("Leave it out to get one.") }), &[])
                })),
                &["path", "widgets"],
            ),
        ),
        ToolSpec::new(
            "change_widgets",
            "Change widgets that are there: only the fields you give, and null takes one away. Also moves, resizes and removes them. Give all that belong together in one call.",
            object(
                lands(json!({
                    "widgets": widget(json!({ "id": { "type": "string" }, "page": said("Moves it to this page.") }), &["id"]),
                    "remove": ids("Widgets to remove.")
                })),
                &["path"],
            ),
        ),
        ToolSpec::new(
            "change_pages",
            "Rename, reorder or remove pages, say what one is about, or rename the dashboard. A page goes with all that is on it.",
            object(
                lands(json!({
                    "title": said("The title of the dashboard."),
                    "pages": {
                        "type": "array",
                        "items": object(
                            json!({
                                "id": { "type": "string" },
                                "title": { "type": "string" },
                                "about": { "type": ["string", "null"], "description": "Makes it a page about one thing at a time: the field with its table, such as `Shops[Shop]`. Null takes that away." },
                                "after": { "type": ["string", "null"], "description": "Puts it right after this page, or first with null." }
                            }),
                            &["id"],
                        )
                    },
                    "remove": ids("Pages to remove.")
                })),
                &["path"],
            ),
        ),
        ToolSpec::new(
            "undo_change",
            "Take back something you did: a change by the `change` in its answer, the last one first and with all of its `batch`, or an open suggestion of yours. What the person changed since stays.",
            object(
                json!({ "path": path(), "change": { "type": "string" }, "suggestion": { "type": "string" } }),
                &["path"],
            ),
        ),
        ToolSpec::new(
            "resolve_suggestion",
            "Accept or reject open suggestions, one by `id` or all of a `batch`. Only when the person asks in this session; they normally do this in the canvas.",
            object(
                json!({
                    "path": path(),
                    "action": { "type": "string", "enum": ["accept", "reject"] },
                    "id": { "type": "string" },
                    "batch": { "type": "string" },
                    "changes": { "type": "array", "items": { "type": "integer" }, "description": "With `id`: only these of its changes, counted from 0." }
                }),
                &["path", "action"],
            ),
        ),
        ToolSpec::new(
            "set_mode",
            "How your changes land in this dashboard: auto (at once on a page you build, else as suggestions), suggest or direct. Only when the person asks in this session.",
            object(
                json!({ "path": path(), "mode": { "type": "string", "enum": ["auto", "suggest", "direct"] } }),
                &["path", "mode"],
            ),
        ),
        ToolSpec::new(
            "get_feedback",
            "The comments that wait for you, in one dashboard or all, oldest first, each with the widget it is on. `askedHere`: the person wrote it in this session's canvas. `readBefore`: you were given it earlier. Answer each with reply.",
            object(json!({ "path": path() }), &[]),
        )
        .read_only(),
        ToolSpec::new(
            "reply",
            "Answer in a comment thread: what you did, or why you did not. `resolve` also closes it, only when the person asked for that.",
            object(
                json!({
                    "path": path(),
                    "thread": { "type": "string" },
                    "body": { "type": "string" },
                    "numbersFrom": ids("The metrics of the numbers in `body`, by name. The formula and the files of each are written under it."),
                    "resolve": { "type": "boolean" }
                }),
                &["path", "thread", "body"],
            ),
        ),
    ]
}

/// The open suggestions, each with how its changes stand.
fn suggestions(parts: &Parts) -> Vec<Value> {
    let open = parts.iter().filter(|(name, _)| split(name).0 == "suggestions");
    open.map(|(name, part)| {
        let mut out = json!({ "id": split(name).1 });
        for key in ["reason", "batch"] {
            if let Some(value) = part.get(key) {
                out[key] = value.clone();
            }
        }
        out["author"] = part.get("author").map(|author| author["name"].clone()).unwrap_or_default();
        let each = changes(part).iter().map(|change| {
            let mut one = change.clone();
            if one.is_object() {
                one["stands"] = standing(parts, change).name().into();
            }
            one
        });
        out["changes"] = each.collect();
        out
    })
    .collect()
}

/// The widgets of a page in the order in which people read them.
fn in_order<'a>(parts: &'a Parts, page: &'a str) -> Vec<(&'a str, &'a Part)> {
    let mut all: Vec<_> = widgets_on(parts, page).collect();
    let at = |part: &Part, key: &str| {
        part.get("place").and_then(|p| p[key].as_f64()).unwrap_or(f64::MAX)
    };
    all.sort_by(|(a, one), (b, two)| {
        at(one, "y")
            .total_cmp(&at(two, "y"))
            .then(at(one, "x").total_cmp(&at(two, "x")))
            .then(a.cmp(b))
    });
    all
}

/// The dashboard's own fields, for a reading.
fn about(path: &str, parts: &Parts) -> Value {
    let mut out =
        json!({ "path": path, "title": title_of(parts), "mode": "auto", "state": "draft" });
    for key in ["mode", "state", "model"] {
        if let Some(value) = parts.get(MAIN).and_then(|main| main.get(key)) {
            out[key] = value.clone();
        }
    }
    out
}

fn put(out: &mut Value, key: &str, list: Vec<Value>) {
    if !list.is_empty() {
        out[key] = list.into();
    }
}

/// What a call to land a change says about it.
fn wish(args: &Value) -> Wish<'_> {
    Wish {
        mode: arg_opt_str(args, "mode"),
        reason: arg_opt_str(args, "reason").unwrap_or_default(),
        batch: arg_opt_str(args, "batch"),
    }
}

impl DashboardModule {
    /// The dashboard that a call names, in the way that everything else names it.
    pub fn path(&self, args: &Value) -> Result<String, ToolError> {
        let given = arg_str(args, "path")?;
        let path = given.strip_prefix("./").unwrap_or(given).trim_end_matches('/');
        if !path.ends_with(ENDING) || !is_project_path(path) {
            return Err(ToolError::new(format!(
                "`{given}` is no dashboard. Give a path inside the project that ends in {ENDING}."
            )));
        }
        Ok(path.to_string())
    }

    /// Does something at the desk of a dashboard, with what it has now, and writes the edits that come of it. One
    /// call at a time, so that none works on what another is about to change.
    fn at_desk<T>(
        &self,
        path: &str,
        live: &LiveDoc,
        work: impl FnOnce(&mut Desk, &Parts) -> Result<(Vec<Edit>, T), ToolError>,
    ) -> Result<T, ToolError> {
        let mut desks = self.desks.lock().unwrap();
        let desk = desks.entry(path.to_string()).or_default();
        let (edits, out) = work(desk, &live::read(live.doc()).0)?;
        live::write(live.doc(), ORIGIN_CLAUDE, &edits);
        Ok(out)
    }

    /// Saves, and says so in the answer when that did not work.
    pub async fn saved(&self, engine: &Engine, live: &LiveDoc, out: &mut Value) {
        if let Err(err) = engine.docs.flush(&live.key).await {
            out["notSaved"] =
                format!("The change is in the canvas and not in the files yet: {err:#}.").into();
        }
    }

    pub async fn tool(
        &self,
        engine: &Arc<Engine>,
        name: &str,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        match name {
            "list_dashboards" if wants_everything(args) => return Ok(everything(engine).await),
            "list_dashboards" => return self.list().await,
            "read_data" => return self.read_data(args).await,
            "get_feedback" => return self.feedback(engine, args).await,
            "reply" => return self.reply(engine, args).await,
            _ => {}
        }
        let path = self.path(args)?;
        if name == "new_dashboard" {
            let title = arg_opt_str(args, "title").map(str::trim).filter(|title| !title.is_empty());
            self.make(&path, &first(&title.map_or_else(|| by_path(&path), String::from)))?;
            self.desks.lock().unwrap().remove(&path);
        }
        if name == "draft_dashboard" {
            return self.draft(engine, &path, args).await;
        }
        let live = self.live(engine, &path).await?;
        let mut out = match name {
            "new_dashboard" | "open_dashboard" => return self.open(engine, &path, &live),
            "read_dashboard" => return self.read(engine, &path, &live, args),
            "look_at_page" => return self.look(engine, &path, &live, args).await,
            "read_numbers" => return self.read_numbers(engine, &path, &live, args).await,
            "add_widgets" | "change_widgets" | "change_pages" => {
                self.land(engine, &path, &live, name, args)?
            }
            "change_metrics" | "change_model" => {
                self.change_metrics(engine, &path, &live, args, name == "change_model").await?
            }
            "undo_change" => self.undo(engine, &path, &live, args).await?,
            "resolve_suggestion" => self.resolve(engine, &path, &live, args).await?,
            _ => {
                let mode = arg_str(args, "mode")?;
                self.at_desk(&path, &live, |desk, parts| {
                    not_approved(parts)?;
                    let set =
                        Edit::Set { part: MAIN.into(), field: "mode".into(), value: mode.into() };
                    let mut then = parts.clone();
                    dash_model::apply(&mut then, std::slice::from_ref(&set));
                    desk.read(&then, [MAIN]);
                    Ok((vec![set], json!({ "mode": mode })))
                })?
            }
        };
        self.saved(engine, &live, &mut out).await;
        Ok(answer(out))
    }

    async fn read_numbers(
        &self,
        engine: &Engine,
        path: &str,
        live: &LiveDoc,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let parts = live::read(live.doc()).0;
        let at = model::path_in(&parts).map_err(ToolError::new)?;
        let at = at.ok_or_else(|| ToolError::new("This dashboard has no data yet."))?;
        let (root, args) = (self.root.clone(), args.clone());
        let work = move || numbers::work(&root, &at, &parts, &args);
        let done = tokio::task::spawn_blocking(work).await;
        let done = done.map_err(|_| ToolError::new("The numbers could not be worked out."))?;
        let out = done.map_err(ToolError::new)?;
        self.show(engine, path, "Reading the numbers".into(), Value::Null);
        Ok(answer(out))
    }

    async fn read_data(&self, args: &Value) -> Result<ToolOutput, ToolError> {
        let root = self.root.clone();
        let files: Vec<String> = args["files"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(String::from)
            .collect();
        let read = move || {
            let files: Vec<Value> = files.iter().map(|file| data::about(&root, file)).collect();
            let mut out = json!({ "files": files });
            put(&mut out, "models", data::models(&root));
            out
        };
        let read = tokio::task::spawn_blocking(read).await;
        Ok(answer(read.map_err(|_| ToolError::new("The files could not be read."))?))
    }

    /// Makes the model, the pages and the widgets of a request together.
    async fn draft(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let title = arg_opt_str(args, "title").map(str::trim).filter(|title| !title.is_empty());
        let is_new = self.root.join(path).symlink_metadata().is_err();
        let (mut own, mut now) = (Lines::new(), first(&by_path(path)));
        let mut live = None;
        if is_new {
            self.desks.lock().unwrap().remove(path);
        } else {
            let there = self.live(engine, path).await?;
            (own, now) = self.at_desk(path, &there, |desk, parts| {
                not_approved(parts)?;
                if !desk.may_replace(parts) {
                    return Err(asked::no(
                        "this dashboard has widgets that somebody else made or changed, and a draft would replace \
                         them. Add to it with add_widgets, or draft under another path.",
                    ));
                }
                // Nobody has made anything here, so there is nothing of theirs to miss.
                if !parts.keys().any(|name| split(name).0 == "widgets") {
                    desk.read(parts, parts.keys().map(String::as_str));
                }
                Ok((Vec::new(), (desk.lines.clone(), parts.clone())))
            })?;
            live = Some(there);
        }
        let model = now.get(MAIN).map(|main| text(main, "model")).filter(|model| !model.is_empty());
        let beside = format!("{}.{}", path.trim_end_matches(ENDING), canvas_model::disk::ENDING);
        let at = arg_opt_str(args, "modelFile").or(model).unwrap_or(&beside);
        let at = at.strip_prefix("./").unwrap_or(at).to_string();
        if !is_project_path(&at) || !at.ends_with(".model") {
            return Err(asked::no("`modelFile` is a path inside the project that ends in .model."));
        }
        let title = title.map_or_else(|| title_of(&now), String::from);

        let (root, args_own, model_at, before) =
            (self.root.clone(), args.clone(), at.clone(), own.clone());
        let work = move || {
            let file = canvas_model::disk::read(&root, &model_at)
                .map_err(|err| format!("Nothing was made: `{model_at}` cannot be read: {err}."))?
                .unwrap_or_else(canvas_model::ModelFile::new);
            let worked = drafting::work(&root, &model_at, &file, &before, &title, &args_own)?;
            // Read once more and changed under a lock, since another canvas can write it meanwhile.
            let changed = canvas_model::disk::change(&root, &model_at, &worked.edits)
                .map_err(|err| format!("Nothing was made: {err}"))?;
            let lines = drafting::lines(&changed.file, &before, &worked.edits);
            let back = model::Back::between(&file, &changed.file, &worked.edits);
            let step = Step { at: model_at, back, lines: before };
            Ok::<_, String>((worked, lines, step))
        };
        let worked = tokio::task::spawn_blocking(work).await;
        let (worked, lines, step) = worked
            .map_err(|_| ToolError::new("Nothing was made: the draft could not be worked out."))?
            .map_err(ToolError::new)?;

        let landed = async {
            let live = match live {
                Some(live) => live,
                None => {
                    self.make(path, &now)?;
                    let live = self.live(engine, path).await?;
                    self.at_desk(path, &live, |desk, parts| {
                        desk.read(parts, parts.keys().map(String::as_str));
                        Ok((Vec::new(), ()))
                    })?;
                    live
                }
            };
            let out = self.at_desk(path, &live, |desk, parts| {
                let ask = |parts: &Parts| {
                    let mut then = parts.clone();
                    then.retain(|name, _| !matches!(split(name).0, "pages" | "widgets"));
                    then.extend(worked.parts.clone());
                    let main = then.entry(MAIN.into()).or_default();
                    main.insert("title".into(), worked.title.as_str().into());
                    main.insert("model".into(), at.as_str().into());
                    Ok((then, ()))
                };
                let mut out = worked.about.clone();
                let step = (!worked.edits.is_empty()).then(|| step.clone());
                // Only the model may be new, and then the answer still shows what the numbers are now.
                if ask(parts)?.0 == *parts {
                    out["same"] = if step.is_some() {
                        "The widgets are the same as before. The model has changed, so their numbers can have too."
                    } else {
                        "Nothing has changed: the widgets and the model are the same as before."
                    }
                    .into();
                    if step.is_some() {
                        let id = desk.note(parts, parts, &[], wish(args).batch);
                        out["change"] = id.as_str().into();
                        let landed = Landed { way: Way::Direct, ids: vec![id], edits: Vec::new() };
                        desk.with_model(parts, &landed, step);
                    }
                    desk.lines = lines;
                    return Ok((Vec::new(), out));
                }
                let (landed, ()) = desk.land(parts, wish(args), false, ask)?;
                let mut then = parts.clone();
                dash_model::apply(&mut then, &landed.edits);
                desk.with_model(&then, &landed, step);
                desk.lines = lines;
                if parts.keys().any(|name| split(name).0 == "widgets") {
                    out["replaced"] = "This took the place of your earlier draft.".into();
                }
                match landed.way {
                    Way::Direct => out["change"] = landed.ids[0].as_str().into(),
                    Way::Suggest => out["suggestions"] = json!(landed.ids),
                }
                Ok((landed.edits, out))
            })?;
            Ok::<_, ToolError>((live, out))
        };
        let (live, mut out) = match landed.await {
            Ok(landed) => landed,
            Err(why) => {
                // The model has the lines already, and nothing uses them.
                self.take_model_back(engine, path, vec![step]).await;
                return Err(why);
            }
        };
        out["canvas"] = engine.link(&format!("dashboard={}", encode_query(path))).into();
        self.show(engine, path, "Drafting the dashboard".into(), Value::Null);
        self.saved(engine, &live, &mut out).await;
        Ok(answer(out))
    }

    /// Changes the metrics of a dashboard's model for Claude, or with `under` the data that they count.
    async fn change_metrics(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        live: &LiveDoc,
        args: &Value,
        under: bool,
    ) -> Result<Value, ToolError> {
        let parts = live::read(live.doc()).0;
        not_approved(&parts)?;
        let named = model::path_in(&parts).map_err(ToolError::new)?;
        let is_new = named.is_none();
        let at = match named {
            Some(at) => at,
            None if under => adding::new_model(&self.root, of_draft(path).unwrap_or(path)),
            None => {
                return Err(asked::no(
                    "this dashboard has no data yet. Draft it with draft_dashboard, or add tables with change_model.",
                ));
            }
        };
        let (module, own, model_at) = (self.clone(), engine.clone(), at.clone());
        let own_args = args.clone();
        let planned = move || {
            let all = module.on_model(&own, &model_at);
            let plan = if under { tables::plan } else { model::plan };
            plan(&module.root, &model_at, &own_args, &all, &module.kept)
        };
        let planned = tokio::task::spawn_blocking(planned).await;
        let planned = planned
            .map_err(|_| ToolError::new("The change could not be worked out."))?
            .map_err(|why| ToolError::new(format!("Nothing was changed. {why}")))?;
        if under && self.root.join(&at).symlink_metadata().is_err() {
            let folder = self.root.join(&at);
            let begun = folder.parent().map_or(Ok(()), std::fs::create_dir_all);
            let begun = begun.map_err(|err| err.to_string()).and_then(|()| {
                canvas_model::disk::change(&self.root, &at, &[]).map_err(|err| err.to_string())
            });
            begun.map_err(|why| ToolError::new(format!("Nothing was changed. {why}")))?;
        }
        let wanted = Wanted::Edits(planned.edits);
        let made = self.change_model(engine, &at, wanted, ORIGIN_CLAUDE).await;
        let made = made.map_err(|why| ToolError::new(format!("Nothing was changed. {why}")))?;
        // A line of its own that is another text now is still its own when it drafts again.
        let now = model::lines(&made.file);
        let id = self.at_desk(path, live, |desk, parts| {
            let (mut then, mut edits) = (parts.clone(), Vec::new());
            if is_new {
                let (part, value) = (MAIN.to_string(), at.as_str().into());
                edits.push(Edit::Set { part, field: "model".into(), value });
                dash_model::apply(&mut then, &edits);
            }
            let id = desk.note(parts, &then, &edits, wish(args).batch);
            if is_new {
                desk.read(&then, [MAIN]);
            }
            let landed = Landed { way: Way::Direct, ids: vec![id.clone()], edits: Vec::new() };
            desk.with_model(
                &then,
                &landed,
                Some(Step { at, back: made.back, lines: desk.lines.clone() }),
            );
            for (key, text) in &mut desk.lines {
                if let Some(new) = now.get(key) {
                    text.clone_from(new);
                }
            }
            Ok((edits, id))
        })?;
        let doing = if under { "Changing the data model" } else { "Changing the metrics" };
        self.show(engine, path, doing.into(), Value::Null);
        let mut out = planned.about;
        out["change"] = id.into();
        put(&mut out, "keepOldName", made.left_behind.into_iter().map(Value::from).collect());
        Ok(out)
    }

    async fn list(&self) -> Result<ToolOutput, ToolError> {
        let root = self.root.clone();
        let list = move || {
            let all = dashboards(&root).into_iter().map(|path| {
                let parts = match Folder::read(&root.join(&path)) {
                    Ok(read) => read.parts,
                    Err(err) => return json!({ "path": path, "problem": format!("{err:#}") }),
                };
                let mut out = json!({ "path": path, "title": title_of(&parts) });
                let asks =
                    crate::talk::threads(&parts).values().filter(|one| one.needs_claude()).count();
                for (key, count) in [
                    ("openSuggestions", waiting(&parts).suggestions as usize),
                    ("commentsForYou", asks),
                ] {
                    if count > 0 {
                        out[key] = count.into();
                    }
                }
                out
            });
            all.collect::<Vec<_>>()
        };
        let all = tokio::task::spawn_blocking(list).await;
        let all = all.map_err(|_| ToolError::new("The project could not be searched."))?;
        Ok(answer(json!({ "dashboards": all })))
    }

    /// The link, and what is where.
    fn open(&self, engine: &Engine, path: &str, live: &LiveDoc) -> Result<ToolOutput, ToolError> {
        let mut out = self.at_desk(path, live, |desk, parts| {
            let mut out = about(path, parts);
            let each = pages(parts).into_iter().map(|id| {
                let widgets = in_order(parts, id).into_iter();
                let widgets = widgets.map(|(id, part)| json!({ "id": id, "name": asked::widget_name(id, part) }));
                json!({ "id": id, "title": page_title(parts, id), "widgets": widgets.collect::<Vec<_>>() })
            });
            out["pages"] = each.collect();
            for (key, count) in [
                ("openSuggestions", parts.keys().filter(|name| split(name).0 == "suggestions").count()),
                ("commentsForYou", crate::talk::threads(parts).values().filter(|t| t.needs_claude()).count()),
            ] {
                if count > 0 {
                    out[key] = count.into();
                }
            }
            put(&mut out, "changedByOthers", desk.changed_by_others(parts));
            desk.read(parts, parts.keys().map(String::as_str).filter(|name| matches!(split(name).0, MAIN | "pages")));
            Ok((Vec::new(), out))
        })?;
        out["canvas"] = engine.link(&format!("dashboard={}", encode_query(path))).into();
        let problems = self.store.problems(path, live.doc());
        put(&mut out, "problems", problems.into_iter().map(Value::from).collect());
        Ok(answer(out))
    }

    fn read(
        &self,
        engine: &Engine,
        path: &str,
        live: &LiveDoc,
        args: &Value,
    ) -> Result<ToolOutput, ToolError> {
        let mut shown = None;
        let mut out = self.at_desk(path, live, |desk, now| {
            let then;
            let parts = if args["suggested"] == true {
                then = proposed(now);
                &then
            } else {
                now
            };
            let only: Option<Vec<&str>> = args["widgets"]
                .as_array()
                .map(|all| all.iter().filter_map(Value::as_str).collect());
            for id in only.iter().flatten() {
                if !parts.contains_key(&format!("widgets/{id}")) {
                    return Err(ToolError::new(format!(
                        "There is no widget `{id}`. open_dashboard gives the ids of all."
                    )));
                }
            }
            let page = arg_opt_str(args, "page");
            if let Some(page) = page.filter(|page| !parts.contains_key(&format!("pages/{page}"))) {
                return Err(ToolError::new(format!(
                    "There is no page `{page}`. open_dashboard gives the ids of all."
                )));
            }
            let mut out = about(path, parts);
            let (mut each, mut names) = (Vec::new(), vec![MAIN.to_string()]);
            for id in pages(parts).into_iter().filter(|id| page.is_none_or(|page| page == *id)) {
                let wanted = |id: &str| only.as_ref().is_none_or(|only| only.contains(&id));
                let widgets: Vec<_> =
                    in_order(parts, id).into_iter().filter(|(id, _)| wanted(id)).collect();
                if only.is_some() && widgets.is_empty() {
                    continue;
                }
                names.push(format!("pages/{id}"));
                names.extend(widgets.iter().map(|(id, _)| format!("widgets/{id}")));
                let mut one = json!({ "id": id, "title": page_title(parts, id) });
                if let Some(about) = page_about(parts, id) {
                    one["about"] = about.into();
                }
                one["widgets"] =
                    widgets.into_iter().map(|(id, part)| widget_json(id, part)).collect();
                each.push(one);
            }
            // On a page that is not there, so that they are not lost from sight.
            let lost = parts.iter().filter(|(name, part)| {
                split(name).0 == "widgets"
                    && !parts.contains_key(&format!("pages/{}", text(part, "page")))
            });
            if page.is_none() && only.is_none() {
                let lost: Vec<_> = lost.collect();
                names.extend(lost.iter().map(|(name, _)| name.to_string()));
                put(
                    &mut out,
                    "onNoPage",
                    lost.iter().map(|(name, part)| widget_json(split(name).1, part)).collect(),
                );
            }
            out["pages"] = each.into();
            put(&mut out, "suggestions", suggestions(now));
            put(&mut out, "changedByOthers", desk.changed_by_others(now));
            desk.read(now, names.iter().map(String::as_str));
            shown = Some((format!("Reading {}", named(parts, page)), json!({ "page": page })));
            Ok((Vec::new(), out))
        })?;
        if let Some((status, at)) = shown {
            self.show(engine, path, status, at);
        }
        let problems = self.store.problems(path, live.doc());
        put(&mut out, "problems", problems.into_iter().map(Value::from).collect());
        Ok(answer(out))
    }

    fn land(
        &self,
        engine: &Engine,
        path: &str,
        live: &LiveDoc,
        name: &str,
        args: &Value,
    ) -> Result<Value, ToolError> {
        let folder = self.root.join(path);
        let mut shown = None;
        let out = self.at_desk(path, live, |desk, parts| {
            let suggested = proposed(parts);
            // A file that cannot be read has its name, too.
            let taken = |name: &str| {
                suggested.contains_key(name) || folder.join(format!("{name}.json")).symlink_metadata().is_ok()
            };
            let ask = |parts: &Parts| {
                let asked = match name {
                    "add_widgets" => add(parts, args, &taken),
                    "change_widgets" => change(parts, args),
                    _ => change_pages(parts, args),
                }?;
                Ok((asked.then.clone(), asked))
            };
            let (landed, asked) = desk.land(parts, wish(args), name == "add_widgets", ask)?;
            let Asked { then, widgets, page } = asked;
            let mut out = match landed.way {
                Way::Direct => json!({ "change": landed.ids[0] }),
                Way::Suggest => json!({ "suggestions": landed.ids }),
            };
            if name == "add_widgets" {
                out["page"] = json!(page);
            }
            let places = widgets.iter().map(|id| {
                json!({ "id": id, "place": then.get(&format!("widgets/{id}")).and_then(|part| part.get("place")) })
            });
            put(&mut out, "widgets", places.collect());
            let doing = match (landed.way, name) {
                (Way::Suggest, _) => "Suggesting for",
                (_, "add_widgets") => "Building",
                _ => "Changing",
            };
            let place = match &widgets[..] {
                [one] => json!({ "page": page, "widget": one }),
                _ => json!({ "page": page }),
            };
            shown = Some((format!("{doing} {}", named(&then, page.as_deref())), place));
            // Beside its own change, which it has read with that.
            let mut now = parts.clone();
            dash_model::apply(&mut now, &landed.edits);
            put(&mut out, "changedByOthers", desk.changed_by_others(&now));
            Ok((landed.edits, out))
        })?;
        if let Some((status, at)) = shown {
            self.show(engine, path, status, at);
        }
        Ok(out)
    }

    async fn undo(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        live: &LiveDoc,
        args: &Value,
    ) -> Result<Value, ToolError> {
        let (mut out, back) = match (arg_opt_str(args, "change"), arg_opt_str(args, "suggestion")) {
            (Some(id), None) => {
                let back = self.at_desk(path, live, |desk, parts| {
                    not_approved(parts)?;
                    let back = desk.take_back(parts, Some(id)).map_err(asked::no)?;
                    let mut then = parts.clone();
                    dash_model::apply(&mut then, &back.edits);
                    desk.read(&then, back.edits.iter().map(Edit::part));
                    Ok((back.edits.clone(), back))
                })?;
                let id = back.id.clone();
                (json!({ "undone": id }), self.back_in_model(engine, path, back).await)
            }
            (None, Some(id)) => {
                let steps = self.at_desk(path, live, |desk, parts| {
                    let edits = desk::withdraw(parts, id)?;
                    let mut then = parts.clone();
                    dash_model::apply(&mut then, &edits);
                    Ok((edits, desk.settled(&then)))
                })?;
                let (_, kept) = self.take_model_back(engine, path, steps).await;
                (json!({ "withdrawn": id }), Some(kept))
            }
            _ => return Err(asked::no("give `change` or `suggestion`, one of the two.")),
        };
        match back {
            None => return Err(asked::no(desk::ALL_CHANGED)),
            Some(true) => {
                out["note"] =
                    "What somebody else changed since, or still uses, was left as it is.".into();
            }
            Some(false) => {}
        }
        self.show(engine, path, "Taking a change back".into(), Value::Null);
        Ok(out)
    }

    /// The person settled a suggestion on the page. What came into the model with one that they rejected goes, too.
    pub async fn after_settling(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        live: &LiveDoc,
        accepted: bool,
    ) {
        let settled = self.at_desk(path, live, |desk, parts| Ok((Vec::new(), desk.settled(parts))));
        if let (Ok(steps), false) = (settled, accepted) {
            self.take_model_back(engine, path, steps).await;
        }
    }

    /// The part of an undo that is in the model, after the one in the dashboard. Says whether something stays, or
    /// nothing when all of it does.
    async fn back_in_model(&self, engine: &Arc<Engine>, path: &str, back: Back) -> Option<bool> {
        let (some, kept) = self.take_model_back(engine, path, back.model).await;
        (some || !back.edits.is_empty()).then_some(kept || back.kept)
    }

    /// Takes Claude's last change back because the person says so on the page.
    pub async fn undo_last(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        live: &LiveDoc,
    ) -> Result<Value, ToolError> {
        let sentence = |why: &str| {
            let mut letters = why.chars();
            let first = letters.next().map(|c| c.to_uppercase().to_string()).unwrap_or_default();
            ToolError::new(first + letters.as_str())
        };
        let back = self.at_desk(path, live, |desk, parts| {
            let back = desk.take_back(parts, None).map_err(|why| sentence(&why))?;
            Ok((back.edits.clone(), back))
        })?;
        let id = back.id.clone();
        let kept = self.back_in_model(engine, path, back).await;
        let kept = kept.ok_or_else(|| sentence(desk::ALL_CHANGED))?;
        Ok(json!({ "undone": id, "kept": kept }))
    }

    async fn resolve(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        live: &LiveDoc,
        args: &Value,
    ) -> Result<Value, ToolError> {
        let accept = arg_str(args, "action")? == "accept";
        let picked: Option<Vec<usize>> = args["changes"].as_array().map(|all| {
            all.iter().filter_map(Value::as_u64).filter_map(|n| n.try_into().ok()).collect()
        });
        let (out, steps) = self.at_desk(path, live, |desk, parts| {
            not_approved(parts)?;
            let ids: Vec<&str> = match (arg_opt_str(args, "id"), arg_opt_str(args, "batch")) {
                (Some(id), None) => vec![id],
                (None, Some(batch)) if picked.is_none() => parts
                    .iter()
                    .filter(|(name, part)| {
                        split(name).0 == "suggestions" && text(part, "batch") == batch
                    })
                    .map(|(name, _)| split(name).1)
                    .collect(),
                _ => return Err(asked::no("give `id` or `batch`, and `changes` only with `id`.")),
            };
            let mut then = parts.clone();
            let (mut settled, mut refused) = (Map::new(), Vec::new());
            for id in ids {
                let done = settle(&then, id, accept, picked.as_deref()).ok_or_else(|| {
                    asked::no(format_args!("there is no open suggestion `{id}`."))
                })?;
                dash_model::apply(&mut then, &done.edits);
                settled.insert(id.into(), json!(done.settled));
                refused.extend(
                    done.refused
                        .iter()
                        .map(|one| json!({ "id": id, "change": one.change, "why": one.why })),
                );
            }
            if settled.is_empty() {
                return Err(asked::no(
                    "there is no such open suggestion. read_dashboard lists them.",
                ));
            }
            let mut out = json!({ "settled": settled });
            put(&mut out, "refused", refused);
            let shown = diff(&content(parts), &content(&then));
            let mut steps = desk.settled(&then);
            if !shown.is_empty() {
                out["change"] = desk.note(parts, &then, &shown, None).into();
            }
            if accept && let Some(id) = out["change"].as_str() {
                // Taken back, it takes along what came into the model with it.
                let landed = Landed { way: Way::Direct, ids: vec![id.into()], edits: Vec::new() };
                for step in steps.drain(..) {
                    desk.with_model(&then, &landed, Some(step));
                }
            }
            Ok((diff(parts, &then), (out, if accept { Vec::new() } else { steps })))
        })?;
        self.take_model_back(engine, path, steps).await;
        self.show(engine, path, "Settling suggestions".into(), Value::Null);
        Ok(out)
    }
}
