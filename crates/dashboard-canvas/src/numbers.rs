//! Numbers for Claude to say, each with where it comes from: the formula of its metric and the files under it. The
//! metrics engine works all of them out, so Claude never adds up anything itself.

use std::collections::BTreeSet;
use std::path::Path;

use canvas_model::Source;
use canvas_model::canvas_metrics::{self as metrics, Engine, Kind, Model};
use dash_model::{Parts, split};
use dash_sentence::{Names, Sentence};
use serde_json::{Map, Value, json};

use crate::asked::{page_about, widget_name};
use crate::{data, drafting, text};

/// So many digits leave out only what sums of decimals add at their end, such as 0.30000000000000004.
const DIGITS: i32 = 13;

/// The names that a sentence can speak of.
pub fn names(model: &Model, tables: &[(String, Vec<(String, Kind)>)]) -> Names {
    let tables = tables.iter().map(|(table, columns)| {
        let columns = columns.iter().map(|(name, kind)| (name.as_str(), *kind)).collect();
        (table.as_str(), columns)
    });
    Names::of(model, tables)
}

/// A metric of the model by its name or its label.
fn find<'a>(model: &'a Model, word: &str) -> Option<&'a metrics::Metric> {
    let same = |one: &str| one.to_lowercase() == word.trim().to_lowercase();
    let named = model.metrics.iter().find(|one| same(&one.name));
    named.or_else(|| model.metrics.iter().find(|one| one.label.as_deref().is_some_and(same)))
}

/// The files that these tables are read from, as the project names them.
fn files(model: &Model, at: &str, tables: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in model.tables.iter().filter(|line| tables.contains(&line.name)) {
        let from = line.from.as_deref().unwrap_or_default();
        let source = Source::read(from);
        let file = match (&source, source.path_in(at)) {
            (
                Source::File { part: Some(part), .. } | Source::Flow { step: Some(part), .. },
                Some(path),
            ) => format!("{path}!{part}"),
            (_, Some(path)) => path,
            _ => from.to_string(),
        };
        if !file.is_empty() && !out.contains(&file) {
            out.push(file);
        }
    }
    out
}

/// The formula and the files of each of these metrics, and of all that they are made of.
pub fn sources<'a>(
    engine: &mut Engine,
    at: &str,
    wanted: impl IntoIterator<Item = &'a metrics::Metric>,
) -> Value {
    let model = engine.model().clone();
    let mut left: Vec<metrics::Metric> = wanted.into_iter().cloned().collect();
    left.reverse();
    let mut out = Map::new();
    while let Some(metric) = left.pop() {
        if out.contains_key(&metric.name) {
            continue;
        }
        let about = engine.describe(&metric);
        let mut one = json!({ "formula": about.is, "from": files(&model, at, &about.tables) });
        if let Some(label) = &metric.label {
            one["label"] = label.as_str().into();
        }
        if !about.inputs.is_empty() {
            one["movedBy"] = json!(about.inputs);
        }
        if let Some(note) = &metric.note {
            one["note"] = note.as_str().into();
        }
        out.insert(metric.name.clone(), one);
        left.extend(about.uses.iter().rev().filter_map(|name| find(&model, name)).cloned());
    }
    out.into()
}

/// The inputs of a model with where each starts and how far it goes, and its scenarios with what they set.
pub fn what_if(model: &Model) -> Option<Value> {
    if model.inputs.is_empty() {
        return None;
    }
    let inputs: Map<String, Value> = model
        .inputs
        .iter()
        .map(|one| {
            let mut out = json!({ "start": one.start.to_f64(), "lowest": one.lowest.to_f64(), "highest": one.highest.to_f64(), "step": one.step.to_f64() });
            if let Some(label) = &one.label {
                out["label"] = label.as_str().into();
            }
            (one.name.clone(), out)
        })
        .collect();
    let mut out = json!({ "inputs": inputs });
    if !model.scenarios.is_empty() {
        let each = model.scenarios.iter().map(|one| {
            let set = one.set.iter().map(|own| (own.input.clone(), json!(own.to.to_f64())));
            (one.name.clone(), Value::Object(set.collect()))
        });
        out["scenarios"] = Value::Object(each.collect());
    }
    Some(out)
}

/// The value of an input at which a metric reaches a goal, in numbers and in words.
fn reached(engine: &mut Engine, given: &Value) -> Result<Value, String> {
    let mut question = Map::new();
    question.insert("metrics".into(), json!([given["metric"]]));
    for key in ["where", "inputs"] {
        if let Some(value) = given.get(key) {
            question.insert(key.into(), value.clone());
        }
    }
    let seek = metrics::Seek {
        question: serde_json::from_value(question.into())
            .map_err(|why: serde_json::Error| why.to_string())?,
        input: given["input"].as_str().unwrap_or_default().into(),
        goal: given["goal"].as_f64().ok_or("The `goal` is not a number.")?,
    };
    let found = engine.seek(&seek).map_err(|problem| problem.to_string())?;
    let mut out = json!({ "reached": found.reached });
    if let Some((at, gives)) = found.best {
        out["at"] = drafting::shown(&at.into(), DIGITS);
        out["gives"] = drafting::shown(&gives.into(), DIGITS);
    }
    if !found.reached {
        out["why"] = if found.flat {
            "The metric does not go by this input.".into()
        } else if found.jumps {
            "The metric jumps over the goal there.".into()
        } else {
            "No value from the lowest to the highest reaches it. `at` comes closest.".to_string()
        }
        .into();
    }
    Ok(out)
}

/// Where a filter starts, as a condition for the metrics engine, or what it is in words when only the page knows.
fn starts(parts: &Parts, page: &str, names: &Names) -> Vec<(String, Result<Value, String>)> {
    let on = parts.iter().filter(|(name, part)| {
        split(name).0 == "widgets" && text(part, "page") == page && text(part, "type") == "filter"
    });
    on.filter_map(|(name, part)| {
        let start = part.get("start").filter(|start| !start.is_null())?;
        let Ok(Sentence::Filter(control)) = dash_sentence::read(text(part, "sentence"), names)
        else {
            return None;
        };
        let field = control.by.field.clone();
        let is = match start.as_array() {
            Some(all) if all.is_empty() => return None,
            Some(all) => {
                let mut is = json!({ "field": field, "is": all });
                if let Some(each) = &control.by.each {
                    is["each"] = json!(each);
                }
                Ok(is)
            }
            None => Err(format!("the start of the filter {}", widget_name(split(name).1, part))),
        };
        Some((field, is))
    })
    .collect()
}

/// A page about one thing opens with the first that has a row.
fn first_thing(engine: &mut Engine, about: &str) -> Option<(String, Result<Value, String>)> {
    let field = metrics::read_field(about).ok()?;
    let table = match field.table.eq_ignore_ascii_case("calendar") {
        // Which date the calendar goes by, only the page knows.
        true => return Some((field.to_string(), Err("what the page is about".into()))),
        false => about.rsplit_once('[')?.0.to_string(),
    };
    let question = json!({ "metrics": [{ "name": "rows_of_it", "is": format!("COUNT({table})") }], "by": [about] });
    let answer = engine.ask(&serde_json::from_value(question).ok()?).ok()?;
    let mut values = answer.rows.iter().filter_map(|row| Some(json!(row.first()?)));
    let first = values.find(|value| !value.is_null())?;
    Some((field.to_string(), Ok(json!({ "field": field.to_string(), "is": [first] }))))
}

/// Asks one question and says what it found, or why it cannot.
fn answered(
    engine: &mut Engine,
    question: &metrics::Question,
    notes: &mut Vec<String>,
) -> Result<Value, String> {
    let answer = engine.ask(question).map_err(|problem| problem.to_string())?;
    for note in &answer.notes {
        let note = format!("{}: {}", note.metric, note.message);
        if !notes.contains(&note) {
            notes.push(note);
        }
    }
    let columns: Vec<String> = answer
        .columns
        .iter()
        .map(|column| match column {
            metrics::Column::Field { name, .. } | metrics::Column::Metric { name, .. } => {
                name.clone()
            }
        })
        .collect();
    let mut out = json!({ "columns": columns });
    let rows = |rows: &Vec<Vec<metrics::Value>>| -> Vec<Vec<Value>> {
        rows.iter()
            .map(|row| row.iter().map(|value| drafting::shown(&json!(value), DIGITS)).collect())
            .collect()
    };
    out["rows"] = drafting::ends(rows(&answer.rows)).into();
    if let Some(total) = answer.total {
        out["total"] = json!(rows(&vec![total])[0]);
    }
    if answer.more > 0 {
        out["more"] = answer.more.into();
    }
    Ok(out)
}

/// What stands in braces, and what it asks.
struct Braces {
    inner: String,
    said: dash_sentence::Said,
}

/// Works out a call of `read_numbers`. The error is a whole sentence.
pub fn work(root: &Path, at: &str, parts: &Parts, args: &Value) -> Result<Value, String> {
    let model = canvas_model::disk::read(root, at)
        .map_err(|err| format!("`{at}` cannot be read: {err}."))?
        .ok_or_else(|| format!("The model `{at}` is not here."))?
        .metrics()
        .map_err(|problem| format!("`{at}` has a mistake: {problem}"))?;
    let mut loaded = data::load(root, at, &model).map_err(|wrong| wrong.join(" "))?;
    let names = names(&model, &loaded.tables);
    let (mut out, mut notes) = (Vec::new(), std::mem::take(&mut loaded.notes));
    let mut used: Vec<metrics::Metric> = Vec::new();

    for id in args["widgets"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        let part = parts.get(&format!("widgets/{id}")).ok_or_else(|| {
            format!("There is no widget `{id}`. open_dashboard gives the ids of all.")
        })?;
        let mut one = json!({ "widget": id, "name": widget_name(id, part) });
        // Words show each metric in braces on its own.
        let mut questions: Vec<(Option<Braces>, metrics::Question)> = Vec::new();
        match text(part, "type") {
            "data" => {
                let drawn = dash_sentence::read(text(part, "sentence"), &names)
                    .and_then(|sentence| dash_sentence::draw(&sentence, &names));
                match drawn {
                    Ok(drawn) => questions
                        .push((None, metrics::Question { every_period: false, ..drawn.question })),
                    Err(problem) => one["problem"] = problem.message.into(),
                }
            }
            "words" => {
                if dash_sentence::braces(text(part, "words")).next().is_none() {
                    one["problem"] = "These words have no number in braces.".into();
                }
            }
            _ => one["problem"] = "A filter or a slider shows no numbers.".into(),
        }
        // Those of a chart stand under its title.
        for inner in dash_sentence::braces(text(part, "words")) {
            match dash_sentence::said(inner, &names) {
                Ok(said) => {
                    let question = said.question.clone();
                    questions.push((Some(Braces { inner: inner.into(), said }), question));
                }
                Err(problem) => {
                    one["problem"] = format!("{{{inner}}}: {}", problem.message).into();
                }
            }
        }
        let ignores = |field: &str| {
            let mut all = part.get("ignores").and_then(Value::as_array).into_iter().flatten();
            all.any(|one| one.as_str().is_some_and(|one| one.eq_ignore_ascii_case(field)))
        };
        let mut filters = starts(parts, text(part, "page"), &names);
        if let Some(about) = page_about(parts, text(part, "page")) {
            filters.extend(first_thing(&mut loaded.engine, about));
        }
        filters.retain(|(field, _)| !ignores(field));
        let mut values = Map::new();
        for (word, mut question) in questions {
            let own = asked(&model, &question);
            let reach = |field: &str, engine: &mut Engine| {
                own.iter()
                    .all(|metric| engine.describe(metric).fields.iter().any(|one| one == field))
            };
            let (mut with, mut without) = (Vec::new(), Vec::new());
            for (field, start) in &filters {
                if !reach(field, &mut loaded.engine) {
                    continue;
                }
                match start {
                    Ok(is) => {
                        if let Ok(is) = serde_json::from_value(is.clone()) {
                            question.filters.push(is);
                            with.push(is_text(start.as_ref().unwrap()));
                        }
                    }
                    Err(name) => without.push(name.clone()),
                }
            }
            if !with.is_empty() {
                one["filteredBy"] = with.into();
            }
            if !without.is_empty() {
                notes.push(format!(
                    "`{id}` is without {}, so the page can open with other numbers.",
                    without.join(", ")
                ));
            }
            used.extend(own);
            match (word, answered(&mut loaded.engine, &question, &mut notes)) {
                (_, Err(why)) => one["problem"] = why.into(),
                (Some(Braces { inner, said }), Ok(found)) => {
                    let is_number = said.texts.is_empty() && said.names.is_none();
                    let value = match is_number {
                        true => found["rows"][0][0].clone(),
                        // As the words say it.
                        false => {
                            let said = dash_sentence::Said { question, ..said };
                            json!(drafting::told(&mut loaded.engine, &said).ok().flatten())
                        }
                    };
                    values.insert(inner, value);
                }
                (None, Ok(found)) => {
                    for (key, value) in found.as_object().into_iter().flatten() {
                        one[key] = value.clone();
                    }
                }
            }
        }
        if !values.is_empty() {
            one["values"] = values.into();
        }
        out.push(one);
    }
    for given in args["questions"].as_array().into_iter().flatten() {
        let mut one = json!({ "question": given });
        let question = serde_json::from_value::<metrics::Question>(given.clone());
        let found = question.map_err(|why| why.to_string()).and_then(|question| {
            used.extend(asked(&model, &question));
            answered(&mut loaded.engine, &question, &mut notes)
        });
        match found {
            Err(why) => one["problem"] = why.into(),
            Ok(found) => {
                for (key, value) in found.as_object().into_iter().flatten() {
                    one[key] = value.clone();
                }
            }
        }
        out.push(one);
    }
    for given in args["reach"].as_array().into_iter().flatten() {
        let mut one = json!({ "reach": given });
        used.extend(given["metric"].as_str().and_then(|name| find(&model, name)).cloned());
        match reached(&mut loaded.engine, given) {
            Err(why) => one["problem"] = why.into(),
            Ok(found) => {
                for (key, value) in found.as_object().into_iter().flatten() {
                    one[key] = value.clone();
                }
            }
        }
        out.push(one);
    }
    if out.is_empty() {
        return Err("Give `widgets`, `questions` or `reach`.".into());
    }
    let mut out =
        json!({ "numbers": out, "sources": sources(&mut loaded.engine, at, &used), "model": at });
    if let Some(all) = what_if(&model) {
        out["whatIf"] = all;
    }
    if !notes.is_empty() {
        out["notes"] = notes.into();
    }
    Ok(out)
}

/// A start of a filter in words: `Calendar[Year] = 2026`.
fn is_text(start: &Value) -> String {
    let values = start["is"].as_array().into_iter().flatten();
    let values = values.map(|value| match drafting::shown(value, DIGITS) {
        Value::String(text) => text,
        other => other.to_string(),
    });
    format!(
        "{} = {}",
        start["field"].as_str().unwrap_or_default(),
        values.collect::<Vec<_>>().join(" or ")
    )
}

/// The metrics of a question, those that are only for it included.
fn asked(model: &Model, question: &metrics::Question) -> Vec<metrics::Metric> {
    let each = question.metrics.iter().filter_map(|asked| match asked {
        metrics::Asked::Named(name) => find(model, name).cloned(),
        metrics::Asked::Own(own) => Some(metrics::Metric {
            name: own.name.clone(),
            is: metrics::read_formula(&own.is).ok()?,
            label: None,
            format: None,
            good: None,
            note: None,
        }),
    });
    each.collect()
}

/// Where the numbers of an answer to the person come from, a line for each metric: `Revenue: SUM(Sales[Revenue]), from
/// data/sales.csv`. The error is a whole sentence.
pub fn said(root: &Path, at: &str, words: &[String]) -> Result<String, String> {
    let model = canvas_model::disk::read(root, at)
        .map_err(|err| format!("`{at}` cannot be read: {err}."))?
        .ok_or_else(|| format!("The model `{at}` is not here."))?
        .metrics()
        .map_err(|problem| format!("`{at}` has a mistake: {problem}"))?;
    let mut loaded = data::load(root, at, &model).map_err(|wrong| wrong.join(" "))?;
    let (mut lines, mut seen) = (Vec::new(), BTreeSet::new());
    for word in words {
        let metric = find(&model, word).ok_or_else(|| {
            format!("There is no metric `{word}` in `{at}`. Add it with change_metrics, or leave out its number.")
        })?;
        if !seen.insert(metric.name.clone()) {
            continue;
        }
        let about = loaded.engine.describe(metric);
        if let Some(problem) = about.problem {
            return Err(format!("The metric {}: {problem}", metric.name));
        }
        let name = metric.label.as_deref().unwrap_or(&metric.name);
        let mut line = format!("{name}: {}", about.is);
        let from = files(&model, at, &about.tables);
        if !from.is_empty() {
            line += &format!(", from {}", from.join(" and "));
        }
        lines.push(line);
    }
    Ok(lines.join("\n"))
}
