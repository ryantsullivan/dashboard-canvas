//! One request, one draft: from the metrics and the questions that Claude writes to the model, the pages and the widgets
//! together. The metrics engine answers each question first, so nothing gets on the page that cannot be worked out, and
//! the rules in `dash-draft` choose the charts, the titles, the places and the filters.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use canvas_model::canvas_metrics::{self as metrics, Engine};
use canvas_model::{Edit, Entry, ModelFile, Written};
use dash_draft::{Answer, Draft, FieldFacts, Question, Request, Wanted};
use dash_model::{Fields, Part, Parts, flatten};
use dash_sentence::Names;
use serde_json::{Map, Value, json};

use crate::asked::AI_TITLE;
use crate::say;
use crate::{data, numbers, tables};

/// The lines that a draft put into the model, by what they are called there. The next draft of the same request may
/// change them.
pub type Lines = BTreeMap<String, String>;

/// How many values of a field the rules get to see.
const VALUES: usize = 40;
/// How many rows of an answer Claude gets to see.
const ROWS: usize = 20;
/// How many of them are the last ones, when there are more.
const LAST: usize = 8;

/// A draft that is worked out and not in any file yet.
pub struct Worked {
    /// What to change in the model.
    pub edits: Vec<Edit>,
    /// The pages and the widgets.
    pub parts: Parts,
    pub title: String,
    /// What Claude reads of it.
    pub about: Value,
}

/// A list of what is wrong, as one sentence for each.
fn refuse(wrong: Vec<String>) -> String {
    let each: Vec<String> =
        wrong.into_iter().map(|one| format!("- {}", over_a_link(one))).collect();
    format!("Nothing was made. Mend all of this in one call:\n{}", each.join("\n"))
}

/// A metric counts the rows of one table and asks the tables that it links to. What stands in such a list can come over as a
/// field, which the engine does not say.
pub fn over_a_link(problem: String) -> String {
    let named = problem.split_once(" has no link to ").map(|(before, after)| {
        let word = |one: char| !one.is_alphanumeric() && one != '_';
        (
            before.rsplit(word).next().unwrap_or_default(),
            after.split(word).next().unwrap_or_default(),
        )
    });
    match named {
        Some((from, to)) if !from.is_empty() && !to.is_empty() => format!(
            "{problem} When {to} has a link to {from}, a field brings a column over: \
             `{to}[New name] = {from}[Column]`. Then count that field of {to}."
        ),
        _ => problem,
    }
}

/// The edits that bring these lines into the model. Lines that are there already stay as they are, and one of another
/// name-giver is never changed: sheets and other dashboards count on it.
fn edits(file: &ModelFile, own: &Lines, wanted: &ModelFile) -> Result<Vec<Edit>, Vec<String>> {
    let there: BTreeMap<String, String> =
        file.view().lines.into_iter().map(|line| (line.key, line.text)).collect();
    let (mut edits, mut wrong, mut keep) = (Vec::new(), Vec::new(), BTreeSet::new());
    for line in wanted.view().lines {
        let written = || Written::Text(line.text.clone());
        let same = |text: &String| {
            let read = |text: &str| Entry::read(text).ok();
            *text == line.text || read(text).is_some() && read(text) == read(&line.text)
        };
        keep.insert(line.key.clone());
        match there.get(&line.key) {
            None => edits.push(Edit::Add { line: written() }),
            Some(text) if same(text) => {}
            Some(text) if own.get(&line.key) == Some(text) => {
                edits.push(Edit::Set { key: line.key.clone(), line: written() });
            }
            Some(text) => wrong.push(format!(
                "The model has this already: `{}`. Use it as it is, or give yours another name.",
                text.lines().next().unwrap_or_default()
            )),
        }
    }
    for (key, text) in own {
        if !keep.contains(key) && there.get(key) == Some(text) {
            edits.push(Edit::Remove { key: key.clone() });
        }
    }
    if wrong.is_empty() { Ok(edits) } else { Err(wrong) }
}

/// The question of a call, in the shape of the metrics engine.
fn wanted(given: &Value) -> Result<Wanted, String> {
    let mut question = Map::new();
    let mut out = Map::new();
    for (key, value) in given.as_object().into_iter().flatten() {
        let into = match key.as_str() {
            "metrics" | "by" | "where" | "order" | "top" => &mut question,
            _ => &mut out,
        };
        into.insert(key.clone(), value.clone());
    }
    // A histogram of single numbers would have a bar for each.
    if out.get("as").is_some_and(|chart| chart == "histogram")
        && let Some(by) = question.get_mut("by").and_then(|by| by.get_mut(0))
        && by.is_string()
    {
        *by = json!({ "field": by, "ranges": "auto" });
    }
    out.insert("question".into(), question.into());
    serde_json::from_value(out.into()).map_err(|err| err.to_string())
}

/// Works out a draft on a copy of the model. `at` is the path of the model from the root of the project.
pub fn work(
    root: &Path,
    at: &str,
    file: &ModelFile,
    own: &Lines,
    title: &str,
    args: &Value,
) -> Result<Worked, String> {
    let list = |key: &str| args[key].as_array().cloned().unwrap_or_default();
    let texts = |key: &str| -> Vec<String> {
        list(key).iter().filter_map(Value::as_str).map(String::from).collect()
    };
    let lines = ModelFile::read(&texts("model").join("\n"));
    let bad: Vec<String> =
        lines.problems().iter().map(|problem| in_line(&lines, problem)).collect();
    if !bad.is_empty() {
        return Err(refuse(bad));
    }
    let edits = edits(file, own, &lines).map_err(refuse)?;
    let changed = file.change(&edits).map_err(|problem| refuse(vec![problem.to_string()]))?;
    let before = tables::level_problems(file);
    let crossed = tables::level_problems(&changed.file);
    let crossed: Vec<String> = crossed.into_iter().filter(|one| !before.contains(one)).collect();
    if !crossed.is_empty() {
        return Err(refuse(crossed));
    }
    let named = |name: &String| {
        let key = format!("metric {}", name.to_lowercase());
        lines.get(&key).is_some() || own.contains_key(&key)
    };
    let others: Vec<&str> =
        changed.moved.iter().filter(|name| !named(name)).map(String::as_str).collect();
    if !others.is_empty() {
        return Err(refuse(vec![format!(
            "This would change numbers that others use: {}. Leave out the line that does it, such as another \
             calendar or link, or ask the person first.",
            others.join(", ")
        )]));
    }
    let model = changed.file.metrics().map_err(|problem| refuse(vec![problem.to_string()]))?;
    let mut loaded = data::load(root, at, &model).map_err(refuse)?;
    // A page is drafted from what its files hold.
    if !loaded.missing.is_empty() {
        return Err(refuse(loaded.missing.into_iter().map(|one| one.says).collect()));
    }

    let mut wrong = Vec::new();
    // Each metric that the call brings has to work, also when no question has it.
    for metric in &model.metrics {
        if lines.get(&format!("metric {}", metric.name.to_lowercase())).is_some()
            && let Some(problem) = loaded.engine.describe(metric).problem
        {
            let problem = problem.to_string();
            // What only fails because of another metric is mended with that one.
            let cause = problem.rsplit_once(": ").map_or(problem.as_str(), |(_, cause)| cause);
            if !wrong.iter().any(|one: &String| one.ends_with(cause)) {
                wrong.push(format!("The metric {}: {problem}", metric.name));
            }
        }
    }
    // So does each field that it works out.
    for problem in loaded.engine.wrong_fields() {
        let own = problem.field.as_ref().map(|field| format!("field {field}").to_lowercase());
        if own.is_some_and(|key| lines.get(&key).is_some()) {
            wrong.push(problem.to_string());
        }
    }
    let mut request = Request {
        title: title.into(),
        headline: args["headline"].as_str().map(String::from),
        summary: args["summary"].as_str().map(String::from),
        note: args["note"].as_str().map(String::from),
        filters: texts("filters"),
        no_filters: texts("noFilters")
            .into_iter()
            .chain(fixed(&model, &list("questions")))
            .collect(),
        known: model.metrics.iter().map(|metric| metric.name.clone()).collect(),
        questions: Vec::new(),
        fields: Vec::new(),
        ordered: ordered(&model),
        last_day: BTreeMap::new(),
        inputs: Vec::new(),
    };
    for given in list("questions") {
        match wanted(&given) {
            Ok(one) => request.questions.push(one),
            Err(why) => wrong.push(format!("The question {}: {why}.", given["asks"])),
        }
    }
    // A question about a metric that does not work would only say the same again.
    let broken = !wrong.is_empty();
    let mut notes = ask(&mut loaded.engine, &mut request, &mut wrong, broken);
    for note in unnamed_stages(&model, &request) {
        // The engine says the same of a metric that counts who got that far.
        if !notes.iter().any(|one| one.contains(&format!("{} also has", note.0))) {
            notes.push(note.1);
        }
    }
    request.inputs = inputs(&model, &request, &mut loaded.engine);
    let year_ago =
        lines.view().lines.iter().any(|line| line.text.to_uppercase().contains("AT LAST YEAR"));
    if year_ago {
        for (field, rhythm) in &loaded.weekly {
            notes.push(format!(
                "{field} has {rhythm}, so the same dates a year ago can hold one more or one fewer. `AT 364 DAYS AGO` \
                 compares the same weekdays."
            ));
        }
    }
    if !wrong.is_empty() {
        return Err(refuse(wrong));
    }

    let draft = dash_draft::draft(&request);
    let names = numbers::names(&model, &loaded.tables);
    let deaf = deaf(&model, &draft, &mut loaded.engine);
    let (parts, widgets) = parts(&draft, &names, &deaf, &mut loaded.engine).map_err(refuse)?;

    let shown: Vec<_> = request
        .questions
        .iter()
        .flat_map(|one| &one.question.metrics)
        .filter_map(|metric| {
            let name = dash_draft::metric_name(metric);
            model.metrics.iter().find(|one| one.name.eq_ignore_ascii_case(name))
        })
        .collect();
    let sources = numbers::sources(&mut loaded.engine, at, shown);
    let mut about = json!({ "model": at, "widgets": widgets, "sources": sources });
    if let Some(all) = numbers::what_if(&model) {
        about["whatIf"] = all;
    }
    let left: Vec<Value> =
        draft.left_out.iter().map(|one| json!({ "asks": one.asks, "why": one.why })).collect();
    for (key, list) in [
        ("leftOut", left),
        ("notes", strings(draft.notes.into_iter().chain(notes).chain(loaded.notes))),
    ] {
        if !list.is_empty() {
            about[key] = list.into();
        }
    }
    Ok(Worked { edits, parts, title: draft.title, about })
}

/// The inputs that move a metric of the questions.
fn inputs(
    model: &metrics::Model,
    request: &Request,
    engine: &mut Engine,
) -> Vec<dash_draft::InputFacts> {
    let asked: BTreeSet<&str> = request
        .questions
        .iter()
        .flat_map(|one| &one.question.metrics)
        .map(dash_draft::metric_name)
        .collect();
    let metrics = model.metrics.iter().filter(|metric| asked.contains(&*metric.name));
    let moved: Vec<(String, Vec<String>)> =
        metrics.map(|metric| (metric.name.clone(), engine.describe(metric).inputs)).collect();
    let each = model.inputs.iter().map(|input| dash_draft::InputFacts {
        name: input.name.clone(),
        label: input.label.clone().unwrap_or_else(|| input.name.clone()),
        moves: moved
            .iter()
            .filter(|(_, by)| by.contains(&input.name))
            .map(|(metric, _)| metric.clone())
            .collect(),
    });
    each.collect()
}

/// Fields whose values have an order of their own: stages, scenarios, and bands, which stand as their formula names them.
fn ordered(model: &metrics::Model) -> Vec<String> {
    let is_bands = |is: &metrics::Expr| {
        let (mut rest, mut count) = (is, 0);
        while let metrics::Expr::Call(metrics::Function::If, args) = rest {
            let (Some(metrics::Expr::Text(_)), Some(next)) = (args.get(1), args.get(2)) else {
                return false;
            };
            (rest, count) = (next, count + 1);
        }
        count > 0 && matches!(rest, metrics::Expr::Text(_))
    };
    let bands = model.fields.iter().filter(|line| is_bands(&line.is)).map(|line| &line.name);
    let stages = model.stages.iter().map(|one| &one.field);
    let all = stages.chain(bands).map(ToString::to_string);
    all.chain([dash_draft::SCENARIO.to_string()]).collect()
}

/// Stages that are in an answer and not in the model's line, by their field. They would stand after all others, as if they
/// came last.
fn unnamed_stages(model: &metrics::Model, request: &Request) -> Vec<(String, String)> {
    let each = model.stages.iter().filter_map(|line| {
        let field = line.field.to_string();
        let mut others = BTreeSet::new();
        for one in &request.questions {
            let at = one.question.by.iter().position(|by| dash_draft::group_field(by) == field);
            let (Some(at), Some(answer)) = (at, &one.answer) else { continue };
            let values = answer.rows.iter().filter_map(|row| row.get(at)?.as_str());
            others.extend(values.filter(|value| !line.values.iter().any(|name| name == value)));
        }
        let others: Vec<_> = others.iter().map(|one| format!("“{one}”")).collect();
        (!others.is_empty()).then(|| {
            let note = format!(
                "{field} also has {}, which the `stages` line does not name, so they stand after all others. Put them in \
                 their place in it.",
                others.join(", ")
            );
            (field, note)
        })
    });
    each.collect()
}

/// Fields that a metric of these questions fixes itself, such as `Steps[Device] = "Phone"`. A filter for one would empty
/// that metric, or say 100%.
fn fixed(model: &metrics::Model, questions: &[Value]) -> BTreeSet<String> {
    let names = questions
        .iter()
        .flat_map(|one| one["metrics"].as_array().into_iter().flatten())
        .map(|metric| dash_draft::metric_name(metric).to_lowercase());
    fixes(model, names.collect(), true).into_keys().collect()
}

/// The fields that these metrics and all that they are made of fix, each with the conditions on it. `deep` looks into the
/// fields that the model works out as well.
fn fixes(
    model: &metrics::Model,
    mut names: Vec<String>,
    deep: bool,
) -> BTreeMap<String, BTreeSet<String>> {
    let mut out: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut seen = BTreeSet::new();
    let mut at = 0;
    while let Some(name) = names.get(at).cloned() {
        at += 1;
        let Some(metric) = model.metrics.iter().find(|one| one.name.to_lowercase() == name) else {
            continue;
        };
        // What the model works out for a metric is fixed by what stands in its formula.
        let mut texts = vec![metric.is.to_string()];
        while let Some(text) = texts.pop() {
            for (field, after) in fields_in(&text) {
                if ["= ", "IN ", "<> "].iter().any(|word| after.starts_with(word)) {
                    out.entry(field.to_string()).or_default().insert(condition(after).into());
                }
                let own = model.fields.iter().find(|line| line.name.to_string() == field);
                if let Some(line) = own.filter(|_| deep && seen.insert(field.to_string())) {
                    texts.push(line.is.to_string());
                }
            }
            for word in text.split(|one: char| !one.is_alphanumeric() && one != '_') {
                let word = word.to_lowercase();
                if !word.is_empty() && !names.contains(&word) {
                    names.push(word);
                }
            }
        }
    }
    out.retain(|field, _| !field.starts_with("Calendar["));
    out
}

/// The condition that a text begins with: `= "Phone"` of `= "Phone") / COUNT(Steps)`.
fn condition(text: &str) -> &str {
    let mut quoted = false;
    let ends = |(at, one): (usize, char)| {
        quoted ^= one == '"';
        let word = &text[at..];
        let next = word.starts_with(" AND ") || word.starts_with(" OR ");
        (!quoted && (one == ')' || next)).then_some(at)
    };
    text.char_indices().find_map(ends).map_or(text, |end| &text[..end])
}

/// Which widgets must not follow a click on another one: those that hold two groups side by side, such as the north and the
/// south cave, when a row of some table is of one group alone. A click on it would leave the other without a number.
/// Whether it does is asked, since shops have both paid and refunded orders. Filters for such fields are not made in the
/// first place.
fn deaf(model: &metrics::Model, draft: &Draft, engine: &mut Engine) -> BTreeSet<String> {
    let names = |widget: &dash_draft::Widget| -> Vec<String> {
        let shown =
            widget.question.iter().flat_map(|one| &one.metrics).map(dash_draft::metric_name);
        // The line under a title goes by its chart. In a formula, what is no metric is passed over later.
        let words = widget.words.iter().filter(|_| widget.kind == "words");
        let said = words.flat_map(|words| dash_sentence::braces(words));
        let said =
            said.flat_map(|inner| inner.split(|one: char| !one.is_alphanumeric() && one != '_'));
        shown.chain(said).filter(|name| !name.is_empty()).map(str::to_lowercase).collect()
    };
    let by = |widget: &dash_draft::Widget| -> BTreeSet<String> {
        let groups = widget.question.iter().flat_map(|one| &one.by);
        let fields = groups.map(|group| dash_draft::group_field(group).to_string());
        fields.filter(|field| !field.starts_with("Calendar[")).collect()
    };
    let mut out = BTreeSet::new();
    let mut asked: BTreeMap<(String, String), bool> = BTreeMap::new();
    for page in &draft.pages {
        let own: Vec<_> = draft.widgets.iter().filter(|widget| widget.page == page.id).collect();
        let all = fixes(model, own.iter().flat_map(|widget| names(widget)).collect(), false);
        let divided: BTreeSet<String> = own.iter().flat_map(|widget| by(widget)).collect();
        for widget in own {
            let grouped = by(widget);
            let mut empties = |name: &String| {
                let fixed = fixes(model, vec![name.clone()], false).into_keys();
                let mut fixed = fixed.filter(|field| !grouped.contains(field));
                if !fixed.any(|field| all[&field].len() > 1 || divided.contains(&field)) {
                    return false;
                }
                divided.difference(&grouped).any(|field| {
                    *asked
                        .entry((name.clone(), field.clone()))
                        .or_insert_with(|| is_empty_by(engine, model, name, field))
                })
            };
            if names(widget).iter().any(&mut empties) {
                out.insert(widget.id.clone());
            }
        }
    }
    out
}

/// Whether a metric has no number for a third or more of the values of a field. A field that it does not follow changes
/// nothing.
fn is_empty_by(engine: &mut Engine, model: &metrics::Model, name: &str, field: &str) -> bool {
    let Some(metric) = model.metrics.iter().find(|one| one.name.to_lowercase() == name) else {
        return false;
    };
    let follows = engine.describe(metric).fields.iter().any(|own| own == field);
    let Some(table) = field.split('[').next().filter(|_| follows) else { return false };
    let mut filled = |metric: Value| -> Option<usize> {
        let question = json!({ "metrics": [metric], "by": [field] });
        let answer = engine.ask(&serde_json::from_value(question).ok()?).ok()?;
        let rows: Vec<Vec<Value>> = serde_json::from_value(json!(answer.rows)).ok()?;
        Some(
            rows.iter().filter(|row| !row[0].is_null() && row[1].is_number()).count() + answer.more,
        )
    };
    let all = filled(json!({ "name": "rows_of_it", "is": format!("COUNT({table})") }));
    let own = filled(metric.name.as_str().into());
    matches!((all, own), (Some(all), Some(own)) if (all - own.min(all)) * 3 >= all && all > 1)
}

/// Each field in a formula, as `Steps[Device]`, with what follows it.
fn fields_in(text: &str) -> impl Iterator<Item = (&str, &str)> {
    text.match_indices('[').filter_map(move |(open, _)| {
        let close = open + text[open..].find(']')? + 1;
        let table = |one: char| one.is_alphanumeric() || one == '_';
        let from = text[..open].trim_end_matches(table).len();
        Some((&text[from..close], text[close..].trim_start()))
    })
}

fn strings(all: impl Iterator<Item = String>) -> Vec<Value> {
    let mut seen = BTreeSet::new();
    all.filter(|one| seen.insert(one.clone())).map(Value::from).collect()
}

/// A problem with the line that it is about, since Claude does not count lines.
fn in_line(file: &ModelFile, problem: &metrics::Problem) -> String {
    let line = problem.line.and_then(|line| {
        let text = file.text();
        text.lines().nth(line.checked_sub(1)?).map(String::from)
    });
    line.map_or_else(|| problem.to_string(), |line| format!("`{}`: {problem}", line.trim()))
}

/// Answers every question, and finds out about the fields and the last days what the rules want to know.
fn ask(
    engine: &mut Engine,
    request: &mut Request,
    wrong: &mut Vec<String>,
    broken: bool,
) -> Vec<String> {
    // The metrics that each note is about, so that it is said once.
    let mut noted: Vec<(String, Vec<String>)> = Vec::new();
    // The fields that divide each metric, by its name.
    let mut fields: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut asked: Vec<(String, Value)> = Vec::new();
    for one in &mut request.questions {
        let about = |why: &dyn std::fmt::Display| format!("The question “{}”: {why}", one.asks);
        if let Some(chart) = &one.chart
            && !canvas_chart_file::CHARTS.iter().any(|known| known.id == chart)
        {
            wrong.push(about(&format!("there is no chart `{chart}`.")));
        }
        let question = serde_json::to_value(one.question.to_ask())
            .and_then(serde_json::from_value::<metrics::Question>);
        let question = match question {
            Ok(question) => question,
            Err(why) => {
                wrong.push(about(&why));
                continue;
            }
        };
        let answer = match engine.ask(&question) {
            Ok(answer) => answer,
            Err(problem) => {
                let problem = problem.to_string();
                let cause = problem.rsplit_once(": ").map_or(problem.as_str(), |(_, cause)| cause);
                if !broken || !wrong.iter().any(|one| one.ends_with(cause)) {
                    wrong.push(about(&problem));
                }
                continue;
            }
        };
        for note in &answer.notes {
            match noted.iter_mut().find(|(message, _)| *message == note.message) {
                Some((_, all)) if all.contains(&note.metric) => {}
                Some((_, all)) => all.push(note.metric.clone()),
                None => noted.push((note.message.clone(), vec![note.metric.clone()])),
            }
        }
        for metric in &one.question.metrics {
            let name = dash_draft::metric_name(metric).to_string();
            if !fields.contains_key(&name) {
                let own =
                    engine.model().metrics.iter().find(|m| m.name.eq_ignore_ascii_case(&name));
                let line = match (metric["is"].as_str(), own) {
                    (Some(is), _) => metrics::read_formula(is).ok().map(|is| metrics::Metric {
                        name: name.clone(),
                        is,
                        label: None,
                        format: None,
                        good: None,
                        note: None,
                    }),
                    (None, own) => own.cloned(),
                };
                let described = line.map(|line| engine.describe(&line).fields).unwrap_or_default();
                fields.insert(name.clone(), described);
                asked.push((name, metric.clone()));
            }
        }
        let of = |metric: &Value| fields[dash_draft::metric_name(metric)].iter();
        one.fields = match one.question.metrics.split_first() {
            Some((first, others)) => of(first)
                .filter(|field| others.iter().all(|other| of(other).any(|own| own == *field)))
                .cloned()
                .collect(),
            None => Vec::new(),
        };
        one.answer =
            serde_json::to_value(&answer).ok().and_then(|a| serde_json::from_value(a).ok());
        if let Some(answer) = one.answer.as_ref().filter(|_| !one.limits.is_empty()) {
            let columns = dash_draft::Shape::of(answer).metrics.into_iter();
            let columns: Vec<_> =
                columns.map(|own| (own.name, own.label, own.format == "percent")).collect();
            for line in &mut one.limits {
                match crate::rules::for_table(line, &columns) {
                    Ok(ready) => *line = ready,
                    Err(why) => wrong.push(format!("The question “{}”: {why}", one.asks)),
                }
            }
        }
    }
    for field in &request.filters {
        if !fields.values().flatten().any(|known| known == field) {
            wrong.push(format!(
                "No metric can be filtered by `{field}`. Write a field as `Table[Column]`."
            ));
        }
    }
    let notes: Vec<String> =
        noted.into_iter().map(|(message, all)| format!("{}: {message}", all.join(", "))).collect();
    if !wrong.is_empty() {
        return notes;
    }

    // The tables that others link to: a list of shops, of products.
    let links = engine.model().links.iter().flat_map(|link| &link.to);
    let lists: BTreeSet<String> = links
        .filter_map(|field| field.to_string().split_once('[').map(|(table, _)| format!("{table}[")))
        .collect();
    let keys: BTreeSet<String> = engine
        .model()
        .links
        .iter()
        .flat_map(|link| link.from.iter().chain(&link.to))
        .map(ToString::to_string)
        .collect();
    let tables = engine.model().tables.iter().map(|table| table.name.clone());
    let counts: Vec<Value> = tables
        .map(|name| json!({ "name": "rows_of_it", "is": format!("COUNT({name})") }))
        .collect();
    let mut rows = |metric: &Value, field: &str| -> Vec<Vec<Value>> {
        let question = json!({ "metrics": [metric], "by": [field] });
        let question = serde_json::from_value::<metrics::Question>(question);
        let answer = question.ok().and_then(|question| engine.ask(&question).ok());
        let rows = answer.and_then(|answer| serde_json::to_value(answer.rows).ok());
        rows.and_then(|rows| serde_json::from_value(rows).ok()).unwrap_or_default()
    };
    // The years that the files have. A metric that looks back has numbers for a year after them too.
    let years: Vec<Value> = counts
        .iter()
        .flat_map(|metric| rows(metric, "Calendar[Year]"))
        .map(|mut row| row.swap_remove(0))
        .collect();
    // Only what can become a filter is looked at: what everything follows, what was asked for, and what a
    // condition is about.
    let follows = |field: &String| request.questions.iter().all(|one| one.fields.contains(field));
    let named = |field: &String| {
        request.filters.contains(field)
            || request.questions.iter().flat_map(|one| &one.question.filters).any(|filter| {
                filter.as_str().is_some_and(|text| text.contains(field.as_str()))
                    || filter["field"] == **field
            })
    };
    let all: BTreeSet<&String> = fields.values().flatten().collect();
    for field in all.into_iter().filter(|field| follows(field) || named(field)) {
        // A metric that counts only some rows does not have every value, so all of them are asked.
        let mut most: Vec<Value> = Vec::new();
        // What a link goes by, such as the number of a meter, says nothing of the thing itself.
        let mut sorts =
            lists.iter().any(|list| field.starts_with(list.as_str())) && !keys.contains(field);
        for (_, metric) in asked.iter().filter(|(name, _)| fields[name].contains(field)) {
            let mut values: Vec<Value> =
                rows(metric, field).into_iter().map(|mut row| row.swap_remove(0)).collect();
            let all = values.len();
            values.retain(|value| !value.is_null());
            sorts &= values.len() == all;
            if field == "Calendar[Year]" {
                values.retain(|value| years.contains(value));
            }
            if values.len() > most.len() {
                most = values;
            }
        }
        let count = most.len();
        let values = most.split_off(count.saturating_sub(VALUES));
        request.fields.push(FieldFacts { field: field.clone(), count, values, sorts });
    }
    for (name, metric) in &asked {
        if !fields[name].iter().any(|field| field == "Calendar[Date]") {
            continue;
        }
        let days = rows(metric, "Calendar[Date]");
        let last = days.iter().rev().find(|row| row.get(1).is_some_and(Value::is_number));
        if let Some(day) = last.and_then(|row| row[0]["from"].as_str().or(row[0].as_str())) {
            request.last_day.insert(name.clone(), day.into());
        }
    }
    notes
}

/// The pages and the widgets of a draft as files have them, and what Claude reads of each widget.
fn parts(
    draft: &Draft,
    names: &Names,
    deaf: &BTreeSet<String>,
    engine: &mut Engine,
) -> Result<(Parts, Vec<Value>), Vec<String>> {
    let (mut parts, mut about, mut wrong) = (Parts::new(), Vec::new(), Vec::new());
    for page in &draft.pages {
        let fields =
            [("title".into(), page.title.as_str().into()), ("order".into(), page.order.into())];
        parts.insert(format!("pages/{}", page.id), Part::from(fields));
    }
    for widget in &draft.widgets {
        let mut file = Fields::from_iter([
            ("page".to_string(), widget.page.as_str().into()),
            ("type".to_string(), widget.kind.into()),
            ("place".to_string(), widget.place.clone()),
        ]);
        let place = |key: &str| widget.place[key].as_u64().unwrap_or_default();
        let at = format!("{}x{} at {},{}", place("w"), place("h"), place("x"), place("y"));
        let mut said = json!({ "id": widget.id, "place": at });
        if let Some(words) = &widget.words {
            file.insert("words".into(), words.as_str().into());
            said["words"] = words.as_str().into();
            match reads(engine, words, draft, names) {
                Ok(text) => said["reads"] = text.into(),
                Err(Unsaid { inner, why: Some(why) }) => {
                    wrong.push(format!("“{words}” has {{{inner}}}, which cannot be read: {why}"));
                }
                Err(Unsaid { inner, why: None }) => wrong.push(format!(
                    "“{words}” has nothing to say for {{{inner}}}: it has no value on the page as it opens. A window may \
                     begin before the data does. Mend the metric, or say something else."
                )),
            }
        }
        if widget.kind == "words" {
            if let Some(title) = &widget.title {
                file.insert("title".into(), title.as_str().into());
            }
            if let Some(look) = widget.look {
                file.insert("look".into(), look.into());
            }
        } else {
            let text = say::sentence(widget).and_then(|sentence| {
                let text = dash_sentence::text(&sentence, names).map_err(|p| p.message)?;
                let read = dash_sentence::read(&text, names).map_err(|p| p.message)?;
                match dash_sentence::problems(&read, names).first() {
                    Some(problem) => Err(problem.message.clone()),
                    None => Ok((text, dash_sentence::title(&read, names))),
                }
            });
            match text {
                Ok((text, title)) => {
                    // A title that the sentence gives by itself goes on following it.
                    // A filter has its name inside, and a title over it would leave it no room.
                    if let Some(own) = widget
                        .title
                        .as_ref()
                        .filter(|_| widget.kind != "filter")
                        .filter(|own| own.to_lowercase() != title.to_lowercase())
                    {
                        file.insert("title".into(), own.as_str().into());
                        file.insert(AI_TITLE.into(), own.as_str().into());
                    }
                    said["title"] = widget.title.clone().unwrap_or(title).into();
                    file.insert("sentence".into(), text.as_str().into());
                    said["sentence"] = text.into();
                }
                Err(why) => {
                    let asks = widget.asks.first().unwrap_or(&widget.id);
                    wrong.push(format!("The question “{asks}”: {why}"));
                    continue;
                }
            }
        }
        if !widget.chart.is_empty() {
            file.insert("chart".into(), widget.chart.clone().into());
            if let Some(shade) = widget.chart.get("shade") {
                said["limits"] = shade["rules"].clone();
            }
        }
        if let Some(group) = &widget.group {
            file.insert("group".into(), group.as_str().into());
        }
        if let Some(field) = &widget.field {
            said["field"] = field.as_str().into();
        }
        // The answer is that of the page, and not of a row that somebody pressed.
        if deaf.contains(&widget.id) || widget.look.is_some() {
            file.insert("ignores".into(), json!(["clicks"]));
            said["ignores"] = json!(["clicks"]);
        }
        if let Some(start) = &widget.set {
            file.insert("start".into(), json!([start]));
            said["start"] = json!([short(start)]);
        }
        if let Some(question) = &widget.question {
            said["asks"] = widget.asks.clone().into();
            let shows = shows(engine, question, draft);
            if shows.to_string().contains("\"needs_period\"") {
                wrong.push(format!(
                    "The question “{}”: it compares with an earlier period, and the page has none. Put a window around \
                     the whole formula, such as `((a - (a AT LAST YEAR)) / (a AT LAST YEAR)) OVER LAST 12 MONTHS`.",
                    widget.asks.first().unwrap_or(&widget.id)
                ));
                continue;
            }
            said["shows"] = shows;
        }
        parts.insert(format!("widgets/{}", widget.id), flatten("widgets", &file));
        about.push(said);
    }
    if wrong.is_empty() { Ok((parts, about)) } else { Err(wrong) }
}

/// What is in braces and cannot be said. Without a reason, there is no value for it.
struct Unsaid {
    inner: String,
    why: Option<String>,
}

/// A text as the page shows it when it opens.
fn reads(engine: &mut Engine, words: &str, draft: &Draft, names: &Names) -> Result<String, Unsaid> {
    let mut out = String::new();
    for (n, piece) in words.split('{').enumerate() {
        match piece.split_once('}') {
            Some((inner, rest)) if n > 0 => {
                let unsaid = |why| Unsaid { inner: inner.into(), why };
                let mut said = dash_sentence::said(inner, names)
                    .map_err(|problem| unsaid(Some(problem.message)))?;
                for (field, value) in starts(draft) {
                    let start = json!({ "field": field, "is": [value] });
                    said.question.filters.extend(serde_json::from_value(start).ok());
                }
                let text = told(engine, &said).map_err(|why| unsaid(Some(why)))?;
                out += &text.ok_or_else(|| unsaid(None))?;
                out += rest;
            }
            _ => out += piece,
        }
    }
    Ok(out)
}

/// What the filters of a draft start with.
fn starts(draft: &Draft) -> impl Iterator<Item = (&String, &Value)> {
    draft.widgets.iter().filter_map(|filter| filter.field.as_ref().zip(filter.set.as_ref()))
}

/// What stands on the page in place of a pair of braces, or nothing when there is no value.
pub fn told(engine: &mut Engine, asked: &dash_sentence::Said) -> Result<Option<String>, String> {
    let answer = engine.ask(&asked.question).map_err(|problem| problem.to_string())?;
    let rows: Vec<Vec<Value>> =
        serde_json::from_value(json!(answer.rows)).map_err(|err| err.to_string())?;
    let word = |value: &Value| match shown(value, 6) {
        Value::String(text) => text,
        Value::Null => "(blank)".into(),
        other => other.to_string(),
    };
    if let Some(most) = asked.names {
        // What has no number is neither the highest nor the lowest.
        let rows: Vec<_> = rows.iter().filter(|row| row[1].is_number()).collect();
        let mut all: Vec<String> = rows.iter().take(most).map(|row| word(&row[0])).collect();
        // One more that is just as high: naming only some of them would be wrong.
        if rows.len() > most && rows[most][1] == rows[most - 1][1] {
            all.push("others".into());
        }
        let last = all.pop();
        return Ok(last.map(|last| match all.is_empty() {
            true => last,
            false => format!("{} and {last}", all.join(", ")),
        }));
    }
    let Some(value) = rows.first().and_then(|row| row.first()) else { return Ok(None) };
    let format = answer.columns.iter().find_map(|column| match column {
        metrics::Column::Metric { format, .. } => *format,
        metrics::Column::Field { .. } => None,
    });
    let format = format.or(asked.format);
    Ok(match (value.as_f64(), value) {
        (Some(place), _) if !asked.texts.is_empty() => {
            asked.texts.get((place as usize).wrapping_sub(1)).cloned()
        }
        (Some(number), _) => Some(said(number, format)),
        (None, Value::Null) => None,
        (None, Value::Object(map)) if map.contains_key("error") => {
            return Err(format!("its value is an error, {}", map["error"]));
        }
        (None, value) => Some(word(value)),
    })
}

/// A number about as the page says it: `14.1%`, `$1,250`.
fn said(number: f64, format: Option<metrics::Format>) -> String {
    // Without a format the page tells the decimals from the number.
    let decimals = if number.fract() == 0.0 { 0 } else { 3 - u8::from(number.abs() >= 1.0) };
    let format =
        format.unwrap_or(metrics::Format { kind: metrics::Shown::Number, places: Some(decimals) });
    let percent = format.kind == metrics::Shown::Percent;
    let usual = if percent { 1 } else { 0 };
    let places = usize::from(format.places.unwrap_or(usual));
    let text = format!("{:.places$}", (number * if percent { 100.0 } else { 1.0 }).abs());
    let (whole, rest) = text.split_at(text.find('.').unwrap_or(text.len()));
    let mut out = String::new();
    // A number that is rounded to nothing has no sign.
    if number < 0.0 && text.contains(|one: char| ('1'..='9').contains(&one)) {
        out.push('-');
    }
    if format.kind == metrics::Shown::Currency {
        out.push('$');
    }
    for (n, digit) in whole.chars().enumerate() {
        if n > 0 && (whole.len() - n) % 3 == 0 {
            out.push(',');
        }
        out.push(digit);
    }
    out += rest;
    if percent {
        out.push('%');
    }
    out
}

/// The first rows of what a widget shows when the page opens, so that Claude sees whether the numbers can be right.
fn shows(engine: &mut Engine, question: &Question, draft: &Draft) -> Value {
    let mut question = Question { total: false, every_period: false, ..question.clone() };
    for filter in &draft.widgets {
        if let (Some(field), Some(value)) = (&filter.field, &filter.set) {
            question.filters.push(json!({ "field": field, "is": [value] }));
        }
    }
    let asked =
        serde_json::to_value(&question).and_then(serde_json::from_value::<metrics::Question>);
    let answer = asked.map_err(|err| err.to_string()).and_then(|asked| {
        let answer = engine.ask(&asked).map_err(|problem| problem.to_string())?;
        serde_json::from_value::<Answer>(json!(answer)).map_err(|err| err.to_string())
    });
    match answer {
        Err(why) => json!({ "problem": why }),
        Ok(answer) if question.by.is_empty() => answer.rows.first().map_or(Value::Null, |row| {
            let names = question.metrics.iter().map(dash_draft::metric_name);
            names.zip(row).map(|(name, value)| (name.to_string(), short(value))).collect()
        }),
        Ok(answer) => {
            ends(answer.rows.iter().map(|row| row.iter().map(short).collect()).collect()).into()
        }
    }
}

/// The first and the last ones of many rows: what is wrong is often at the end.
pub fn ends(rows: Vec<Vec<Value>>) -> Vec<Value> {
    let mut out: Vec<Value> = rows.into_iter().map(Value::from).collect();
    if out.len() > ROWS + 1 {
        let left = out.len() - ROWS;
        out.splice(ROWS - LAST..out.len() - LAST, [format!("{left} more rows").into()]);
    }
    out
}

/// A value in few letters: a period by its name, and a number with six digits at most.
fn short(value: &Value) -> Value {
    shown(value, 6)
}

/// A value to read, with at most this many digits.
pub fn shown(value: &Value, most: i32) -> Value {
    match value {
        Value::Object(map) => match (map.get("name"), map.get("rest")) {
            (Some(name), _) => name.clone(),
            (_, Some(rest)) => format!("{rest} others").into(),
            _ => value.clone(),
        },
        Value::Number(n) if n.is_f64() => {
            let n = n.as_f64().unwrap_or_default();
            let digits = most - 1 - n.abs().log10().floor().clamp(-6.0, 5.0) as i32;
            let unit = 10f64.powi(digits);
            dash_model::plain(((n * unit).round() / unit).into())
        }
        other => other.clone(),
    }
}

/// The lines that this draft put into the model, as they stand in it now.
pub fn lines(file: &ModelFile, before: &Lines, edits: &[Edit]) -> Lines {
    let mut own: BTreeSet<String> = before.keys().cloned().collect();
    for edit in edits {
        match edit {
            Edit::Add { line: Written::Text(text) } => {
                own.extend(Entry::read(text).ok().map(|entry| entry.key()));
            }
            Edit::Remove { key } => drop(own.remove(key)),
            _ => {}
        }
    }
    let lines = file.view().lines.into_iter().filter(|line| own.contains(&line.key));
    lines.map(|line| (line.key, line.text)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_in_a_headline_read_as_on_the_page() {
        let as_is = |kind, places| Some(metrics::Format { kind, places });
        assert_eq!(said(0.140707, as_is(metrics::Shown::Percent, None)), "14.1%");
        assert_eq!(said(-1234567.4, as_is(metrics::Shown::Currency, None)), "-$1,234,567");
        assert_eq!(said(108.5, as_is(metrics::Shown::Number, Some(1))), "108.5");
        assert_eq!(said(-0.0001, as_is(metrics::Shown::Percent, Some(0))), "0%");
        assert_eq!((said(999.0, None), said(54.8012, None)), ("999".into(), "54.80".into()));
    }
}
