//! What the AI does to the data under a dashboard: its tables, the links between them, what columns hold, worked out
//! fields, the calendar, the currency and hierarchies. It is all that a person can do in the Data model view, but for the
//! metrics, which `model.rs` has. Everything is tried on the files before anything is written.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use canvas_model::canvas_metrics::{FieldName, Kind, Line, Model, Question, TableLine, read_field};
use canvas_model::{Edit, Entry, Level, ModelFile, Own, Renamed, Written};
use dash_model::Parts;
use serde_json::{Value, json};

use crate::data::{self, Loaded};
use crate::drafting::over_a_link;
use crate::model::{Needs, Planned, lines};

const CALENDAR: &str = "Calendar";

fn low(field: &FieldName) -> String {
    field.to_string().to_lowercase()
}

fn in_table(field: &FieldName, table: &str) -> bool {
    field.table.eq_ignore_ascii_case(table)
}

/// The fields that a line is about by its own name. One that it only uses in a formula is not among them.
fn about(entry: &Entry) -> Vec<&FieldName> {
    match entry {
        Entry::Metrics(Line::Link(link)) => link.from.iter().chain(&link.to).collect(),
        Entry::Metrics(Line::Field(line)) => vec![&line.name],
        Entry::Metrics(Line::Column(line)) => vec![&line.field],
        Entry::Metrics(Line::Stages(line)) => vec![&line.field],
        Entry::Own(Own::Level(level)) => level.fields.iter().collect(),
        _ => Vec::new(),
    }
}

/// The one line of the model in a text, when it is one that this tool changes.
fn read(text: &str) -> Result<(String, Entry), String> {
    let file = ModelFile::read(text);
    if let Some(problem) = file.problems().iter().find(|one| one.at.is_some()) {
        return Err(format!("`{text}`: {problem}"));
    }
    let own: Vec<String> = lines(&file).into_keys().filter(|key| key != "model").collect();
    let [key] = &own[..] else {
        return Err(format!("`{text}` is not one line of the model. Give each line by itself."));
    };
    let entry = file.get(key).cloned().ok_or_else(|| format!("`{text}` cannot be read."))?;
    match entry {
        Entry::Metrics(
            Line::Table(_)
            | Line::Link(_)
            | Line::Field(_)
            | Line::Column(_)
            | Line::Calendar(_)
            | Line::Season(_)
            | Line::Stages(_)
            | Line::Currency(_),
        )
        | Entry::Own(Own::Level(_)) => Ok((key.clone(), entry)),
        Entry::Metrics(Line::Metric(_) | Line::Input(_) | Line::Scenario(_)) => {
            Err(format!("`{text}` goes with change_metrics. Use the same `batch` for both."))
        }
        _ => Err(format!("`{text}` is a line that this tool does not change.")),
    }
}

/// The key of the line that somebody means: the line itself, the name of a table, a worked out field, or a hierarchy.
fn find(file: &ModelFile, word: &str) -> Result<String, String> {
    if let Ok((key, _)) = read(word)
        && file.get(&key).is_some()
    {
        return Ok(key);
    }
    let word = word.trim();
    let mut keys = vec![format!("table {word}")];
    if let Ok(field) = read_field(word) {
        keys.push(format!("field {field}"));
    }
    keys.extend(["calendar", "currency"].map(String::from).into_iter().filter(|one| one == word));
    let mut found: Vec<String> = keys.into_iter().map(|key| key.to_lowercase()).collect();
    found.retain(|key| file.get(key).is_some());
    let same = |level: &&Level| level.label.as_ref().is_some_and(|l| l.eq_ignore_ascii_case(word));
    let levels = file.levels().filter(same);
    found.extend(levels.map(|level| Entry::Own(Own::Level(level.clone())).key()));
    match &found[..] {
        [key] => Ok(key.clone()),
        [] => Err(format!(
            "There is no `{word}` to remove. Give the whole line, as read_data shows it under `models`, or the name of a \
             table, a worked out field or a hierarchy. Metrics go with change_metrics."
        )),
        _ => Err(format!("`{word}` is the name of two things. Give the whole line.")),
    }
}

/// A column that means the same as one of another table is that one, as in what widgets say.
fn settled(field: &FieldName, model: &Model) -> FieldName {
    let (mut now, mut seen) = (field.clone(), BTreeSet::new());
    while seen.insert(low(&now)) {
        let next = model
            .links
            .iter()
            .find(|one| !one.both && one.from.len() == 1 && low(&one.from[0]) == low(&now));
        if let Some(link) = next {
            now = link.to[0].clone();
        }
    }
    now
}

/// The lines that still speak of a field.
fn mentions(file: &ModelFile, field: &FieldName) -> Vec<String> {
    let edit =
        Edit::Rename { what: Renamed::Field, name: field.to_string(), to: "\u{1}".to_string() };
    let Ok(changed) = file.change(&[edit]) else { return Vec::new() };
    let now = lines(&changed.file);
    lines(file)
        .into_iter()
        .filter(|(key, text)| now.get(key) != Some(text))
        .map(|one| one.1)
        .collect()
}

/// In how many ways each table leads to each other one. Two are enough to know. Links from many to many count only where no
/// other link leads there, as in the metrics engine.
fn ways(model: &Model) -> BTreeMap<(String, String), usize> {
    let side = |fields: &[FieldName]| {
        fields.iter().map(|one| one.table.to_lowercase()).find(|one| one != "calendar")
    };
    let ends = |both: bool| -> Vec<(String, String)> {
        let own = model.links.iter().filter(|one| one.both == both);
        own.filter_map(|one| Some((side(&one.from)?, side(&one.to)?))).collect()
    };
    let (links, both) = (ends(false), ends(true));
    fn go(
        at: &str,
        links: &[(String, String)],
        path: &mut Vec<String>,
        out: &mut BTreeMap<String, usize>,
    ) {
        for (_, to) in links.iter().filter(|(from, _)| from == at) {
            let count = out.entry(to.clone()).or_default();
            // A circle leads to its own beginning, and that is as wrong as two ways.
            *count += if path.contains(to) { 2 } else { 1 };
            if *count == 1 {
                path.push(to.clone());
                go(to, links, path, out);
                path.pop();
            }
        }
    }
    let mut out = BTreeMap::new();
    for table in &model.tables {
        let from = table.name.to_lowercase();
        let mut own = BTreeMap::new();
        go(&from, &links, &mut vec![from.clone()], &mut own);
        out.extend(own.into_iter().map(|(to, count)| ((from.clone(), to), count)));
    }
    if both.is_empty() {
        return out;
    }
    fn count(at: &str, to: &str, all: &[(String, String)], path: &mut Vec<String>) -> usize {
        if at == to {
            return 1;
        }
        let mut found = 0;
        for (_, next) in all.iter().filter(|(from, _)| from == at) {
            if !path.contains(next) {
                path.push(next.clone());
                found += count(next, to, all, path);
                path.pop();
            }
        }
        found
    }
    let back = both.iter().map(|(from, to)| (to.clone(), from.clone()));
    let all: Vec<_> = links.iter().chain(&both).cloned().chain(back).collect();
    let tables: Vec<String> = model.tables.iter().map(|table| table.name.to_lowercase()).collect();
    for from in &tables {
        for to in tables.iter().filter(|to| *to != from) {
            let pair = (from.clone(), to.clone());
            // The link would have nothing to do beside the others that lead there.
            let is_beside =
                |(a, b): &(String, String)| (a, b) == (from, to) || (b, a) == (from, to);
            if let Some(plain) = out.get_mut(&pair) {
                *plain += usize::from(both.iter().any(is_beside));
                continue;
            }
            let found = count(from, to, &all, &mut vec![from.clone()]);
            if found > 0 {
                out.insert(pair, found);
            }
        }
    }
    out
}

/// What contradicts itself in the hierarchies: a click on a field can open only one other.
pub fn level_problems(file: &ModelFile) -> Vec<String> {
    let mut opens: HashMap<String, (&FieldName, String)> = HashMap::new();
    let mut wrong = Vec::new();
    for level in file.levels() {
        let name = level.label.clone().unwrap_or_else(|| {
            level.fields.iter().map(|one| one.field.as_str()).collect::<Vec<_>>().join(", ")
        });
        if level.fields.len() < 2 {
            wrong.push(format!("The hierarchy {name} needs two fields or more."));
        }
        for pair in level.fields.windows(2) {
            let (from, into) = (&pair[0], &pair[1]);
            match opens.get(&low(from)) {
                Some((other, by)) if low(other) != low(into) => wrong.push(format!(
                    "{from} opens {other} already, in the hierarchy {by}, so it cannot open {into} in {name}."
                )),
                _ => drop(opens.insert(low(from), (into, name.clone()))),
            }
        }
    }
    let round = opens.keys().find(|start| {
        let (mut seen, mut now) = (BTreeSet::new(), start.as_str());
        while seen.insert(now.to_string()) {
            let Some((next, _)) = opens.get(now) else { return false };
            if low(next) == **start {
                return true;
            }
            match opens.get_key_value(&low(next)) {
                Some((key, _)) => now = key,
                None => return false,
            }
        }
        false
    });
    if let Some(field) = round {
        let name = opens.values().map(|one| one.0).find(|one| low(one) == *field);
        wrong.push(format!(
            "In the hierarchies, {} would open into itself.",
            name.map_or_else(|| field.clone(), ToString::to_string)
        ));
    }
    wrong
}

/// What is wrong with a new hierarchy on the tables that are there.
fn level_on(level: &Level, model: &Model, loaded: &Loaded) -> Option<String> {
    for field in &level.fields {
        let worked = model.fields.iter().any(|line| low(&line.name) == low(field));
        let kind =
            loaded.tables.iter().find(|(name, _)| in_table(field, name)).and_then(|(_, all)| {
                all.iter()
                    .find(|(name, _)| name.eq_ignore_ascii_case(&field.field))
                    .map(|one| one.1)
            });
        if in_table(field, CALENDAR) || matches!(kind, Some(Kind::Date | Kind::DateTime)) {
            return Some(format!(
                "{field} is a date. Dates go from year to day by themselves, without a hierarchy."
            ));
        }
        if kind.is_none() && !worked {
            return Some(format!("There is no field {field}."));
        }
    }
    let ways = ways(model);
    let reaches = |table: &TableLine, field: &FieldName| {
        in_table(field, &table.name)
            || ways.contains_key(&(table.name.to_lowercase(), field.table.to_lowercase()))
    };
    let together =
        model.tables.iter().any(|table| level.fields.iter().all(|one| reaches(table, one)));
    let names: Vec<String> = level.fields.iter().map(ToString::to_string).collect();
    (!together)
        .then(|| format!("No table has {} together. Link their tables first.", names.join(", ")))
}

/// One number of the loaded files, by a formula.
fn count(loaded: &mut Loaded, formula: String) -> Option<u64> {
    let question = json!({ "metrics": [{ "name": "counted_here", "is": formula }] });
    let question: Question = serde_json::from_value(question).ok()?;
    let rows = serde_json::to_value(loaded.engine.ask(&question).ok()?.rows).ok()?;
    Some(rows[0][0].as_f64().unwrap_or_default() as u64)
}

/// What does not work, each with a name that tells the same trouble before and after.
fn troubles(loaded: &mut Loaded, model: &Model) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for metric in &model.metrics {
        if let Some(problem) = loaded.engine.describe(metric).problem {
            let why = over_a_link(format!("The metric {}: {problem}", metric.name));
            out.insert(format!("metric {}", metric.name.to_lowercase()), why);
        }
    }
    for problem in loaded.engine.wrong_fields() {
        let key = format!("field {}", problem.field.as_deref().unwrap_or_default().to_lowercase());
        out.insert(key, over_a_link(problem.to_string()));
    }
    out
}

/// Works out a call of `change_model` for the dashboards on this model. The error says everything that is wrong.
pub fn plan(
    root: &Path,
    at: &str,
    args: &Value,
    all: &[Parts],
    kept: &data::Kept,
) -> Result<Planned, String> {
    let texts = |key: &str| -> Vec<&str> {
        args[key].as_array().into_iter().flatten().filter_map(Value::as_str).collect()
    };
    let file = canvas_model::disk::read(root, at)
        .map_err(|err| format!("`{at}` cannot be read: {err}."))?
        .unwrap_or_else(ModelFile::new);
    let was = lines(&file);
    // The lines that are there already and that this changes, as they are now.
    let mut there: BTreeMap<String, String> = BTreeMap::new();
    let mut edits: Vec<Edit> = Vec::new();

    for one in args["rename"].as_array().into_iter().flatten() {
        let [name, to] = ["name", "to"].map(|key| one[key].as_str().unwrap_or_default().trim());
        let field = read_field(name).map(|field| (format!("field {}", low(&field)), field));
        let Some((key, field)) = field.ok().filter(|(key, _)| file.get(key).is_some()) else {
            return Err(format!(
                "`{name}` cannot get another name here. That works for worked out fields, such as `Sales[Profit]`. Metrics \
                 are renamed with change_metrics. Tables and the columns of a file keep their names."
            ));
        };
        // With its table or without.
        let to = read_field(to).map_or_else(|_| to.to_string(), |new| new.field);
        there.insert(key.clone(), was[&key].clone());
        edits.push(Edit::Rename { what: Renamed::Field, name: field.to_string(), to });
    }
    let renamed = file.change(&edits).map_err(|why| why.to_string())?.file;
    let renames = edits.len();

    let mut goes: Vec<String> = Vec::new();
    for word in texts("remove") {
        let key = find(&renamed, word)?;
        if let Some(Entry::Metrics(Line::Table(table))) = renamed.get(&key) {
            // What is said of a table goes with it.
            let own = lines(&renamed).into_keys().filter(|one| {
                let entry = renamed.get(one);
                entry.is_some_and(|e| about(e).iter().any(|field| in_table(field, &table.name)))
            });
            goes.extend(own);
        }
        goes.push(key);
    }
    let mut seen = BTreeSet::new();
    goes.retain(|key| seen.insert(key.clone()));

    let mut own: BTreeMap<String, Entry> = BTreeMap::new();
    for text in texts("lines") {
        let (key, entry) = read(text)?;
        if own.insert(key, entry).is_some() {
            return Err(format!("`{text}`: another line says something of the same already."));
        }
    }
    // A hierarchy goes by the links that are there afterwards.
    let has_levels = own.values().any(|entry| matches!(entry, Entry::Own(Own::Level(_))));
    if has_levels {
        let mut model = renamed.metrics().map_err(|problem| problem.to_string())?;
        model.links.retain(|one| !goes.contains(&one.to_string().to_lowercase()));
        for entry in own.values() {
            if let Entry::Metrics(Line::Link(link)) = entry {
                model.links.push(link.clone());
            }
        }
        own = own
            .into_values()
            .map(|mut entry| {
                if let Entry::Own(Own::Level(level)) = &mut entry {
                    level.fields.iter_mut().for_each(|field| *field = settled(field, &model));
                }
                (entry.key(), entry)
            })
            .collect();
    }
    // Not one that another line takes the place of.
    goes.retain(|key| !own.contains_key(key));
    for key in &goes {
        there.insert(key.clone(), lines(&renamed)[key].clone());
        edits.push(Edit::Remove { key: key.clone() });
    }
    let rank = |entry: &Entry| match entry {
        Entry::Metrics(Line::Table(_)) => 0,
        Entry::Own(_) => 2,
        _ => 1,
    };
    let mut ordered: Vec<(&String, &Entry)> = own.iter().collect();
    ordered.sort_by_key(|(_, entry)| rank(entry));
    for (key, entry) in ordered {
        let line = Written::Text(entry.to_string());
        match renamed.get(key) {
            Some(now) if now == entry => {}
            Some(_) => {
                there.insert(key.clone(), lines(&renamed)[key].clone());
                edits.push(Edit::Set { key: key.clone(), line });
            }
            None => edits.push(Edit::Add { line }),
        }
    }
    if edits.is_empty() {
        return Err(match own.is_empty() {
            true => "Give `lines`, `rename` or `remove`.".into(),
            false => "The model has all of this already.".into(),
        });
    }

    let changed = file.change(&edits).map_err(|why| why.to_string())?;
    if let Some(problem) = changed.problems.first() {
        return Err(format!("{problem} Change or remove what uses it first."));
    }
    let then = &changed.file;
    let mut wrong: Vec<String> = Vec::new();
    for key in &goes {
        if let Some(Entry::Metrics(Line::Field(line))) = renamed.get(key) {
            for text in mentions(then, &line.name) {
                wrong.push(format!("`{text}` still uses {}.", line.name));
            }
        }
    }
    let old_levels = level_problems(&file);
    wrong.extend(level_problems(then).into_iter().filter(|one| !old_levels.contains(one)));
    let model = then.metrics().map_err(|problem| problem.to_string())?;
    let before = file.metrics().unwrap_or_default();
    let old_ways = ways(&before);
    let double = ways(&model)
        .into_iter()
        .find(|(pair, count)| *count > 1 && old_ways.get(pair).is_none_or(|old| *old < 2));
    if let Some(((from, to), _)) = double {
        let name = |low: &str| {
            let table = model.tables.iter().find(|one| one.name.to_lowercase() == low);
            table.map_or(low.to_string(), |one| one.name.clone())
        };
        wrong.push(match from == to {
            true => format!("The links would lead from {} back to itself.", name(&from)),
            false => format!(
                "{} would lead to {} in two ways, and they could give different answers. Leave out a link, or remove one.",
                name(&from),
                name(&to)
            ),
        });
    }
    if !wrong.is_empty() {
        return Err(wrong.join(" "));
    }

    // On the files, with what was wrong before left aside.
    let mut out = json!({ "model": at });
    let mut notes = Vec::new();
    let mut columns = Vec::new();
    if !model.tables.is_empty() {
        let mut loaded = data::open(root, at, &model).map_err(|wrong| wrong.join(" "))?;
        for gone in &loaded.missing {
            if own.contains_key(&format!("table {}", gone.name.to_lowercase())) {
                wrong.push(gone.says.clone());
            }
        }
        let (mut ties, mut now) = (loaded.ties(), troubles(&mut loaded, &model));
        if !(ties.is_empty() && now.is_empty())
            && !before.tables.is_empty()
            && let Ok(mut old) = data::open(root, at, &before)
        {
            let own: BTreeSet<String> = old.ties().into_iter().map(|(key, _)| key).collect();
            ties.retain(|(key, _)| !own.contains(key));
            let old = troubles(&mut old, &before);
            now.retain(|key, _| !old.contains_key(key));
        }
        // What only follows from a wrong link or date is not said as well.
        if !ties.is_empty() {
            wrong.extend(ties.into_iter().map(|(_, says)| says));
            return Err(wrong.join(" "));
        }
        wrong.extend(now.into_values());
        for entry in own.values() {
            if let Entry::Own(Own::Level(level)) = entry {
                wrong.extend(level_on(level, &model, &loaded));
            }
        }
        if !wrong.is_empty() {
            return Err(wrong.join(" "));
        }
        report(&own, &mut loaded, &mut out, &mut notes);
        columns = loaded.tables;
        notes.extend(loaded.notes);
    }

    let mut needs = Needs::new(root, at, &file, all, kept).with_columns(columns);
    let broken = needs.broken(&edits);
    if !broken.is_empty() {
        let shown: Vec<String> = broken.iter().map(|one| format!("“{one}”")).collect();
        return Err(format!(
            "A dashboard still shows what would go: {}. Change or remove those widgets first.",
            shown.join(", ")
        ));
    }

    let moved = renamed.change(&edits[renames..]).map(|one| one.moved).unwrap_or_default();
    if !(there.is_empty() && moved.is_empty()) && args["confirmed"] != true {
        let mut says = Vec::new();
        if !there.is_empty() {
            let each: Vec<String> = there.values().map(|text| format!("`{text}`")).collect();
            says.push(format!(
                "This changes or removes what is there already: {}.",
                each.join(", ")
            ));
        }
        if !moved.is_empty() {
            says.push(format!("The numbers of {} can change with it.", moved.join(", ")));
        }
        return Err(format!(
            "{} Do it only when the person asked for that, with `confirmed: true`.",
            says.join(" ")
        ));
    }

    let is = lines(then);
    let new: Vec<&String> =
        is.iter().filter(|(key, text)| was.get(*key) != Some(text)).map(|one| one.1).collect();
    for (key, list) in [
        ("lines", new.into_iter().cloned().collect::<Vec<_>>()),
        ("before", there.into_values().collect()),
        ("moved", moved),
        ("notes", notes),
    ] {
        if !list.is_empty() {
            out[key] = json!(list);
        }
    }
    Ok(Planned { edits, about: out })
}

/// What the new lines come to on the files: what a table holds, how a link fits, and whether a field has values.
fn report(
    own: &BTreeMap<String, Entry>,
    loaded: &mut Loaded,
    out: &mut Value,
    notes: &mut Vec<String>,
) {
    let (mut tables, mut links, mut fields) = (Vec::new(), Vec::new(), Vec::new());
    let reports = loaded.engine.links();
    for entry in own.values() {
        match entry {
            Entry::Metrics(Line::Table(line)) => {
                let columns =
                    loaded.tables.iter().find(|one| one.0.eq_ignore_ascii_case(&line.name));
                let columns: serde_json::Map<String, Value> = columns
                    .into_iter()
                    .flat_map(|one| &one.1)
                    .map(|(name, kind)| (name.clone(), json!(kind)))
                    .collect();
                let name = FieldName { table: line.name.clone(), field: "x".into() }.to_string();
                let rows = count(loaded, format!("COUNT({})", name.trim_end_matches("[x]")));
                tables.push(json!({ "name": line.name, "rows": rows, "columns": columns }));
            }
            Entry::Metrics(Line::Link(link)) => {
                let link = link.to_string();
                let text = link.strip_prefix("link ").unwrap_or(&link).to_lowercase();
                let one = reports.iter().find(|one| {
                    let own = one.link.strip_prefix("link ").unwrap_or(&one.link);
                    own.to_lowercase() == text
                });
                let Some(one) = one else { continue };
                let mut said =
                    json!({ "link": one.link, "rows": one.rows, "withoutMatch": one.unmatched });
                if one.unmatched > 0 {
                    said["examples"] = json!(one.examples);
                }
                if let (Some(several), Some(most)) = (one.several, one.most) {
                    (said["matchSeveral"], said["mostMatches"]) = (json!(several), json!(most));
                }
                if let Some(back) = &one.back {
                    said["otherWay"] = json!({ "rows": back.rows, "withoutMatch": back.unmatched,
                        "matchSeveral": back.several, "mostMatches": back.most });
                }
                links.push(said);
            }
            Entry::Metrics(Line::Field(line)) => {
                let name = line.name.to_string();
                let table = name.split('[').next().unwrap_or_default();
                let rows = count(loaded, format!("COUNT({table})"));
                let filled = count(loaded, format!("COUNT({name})"));
                let different = count(loaded, format!("COUNTUNIQUE({name})"));
                fields.push(
                    json!({ "field": name, "rows": rows, "filled": filled, "different": different }),
                );
            }
            Entry::Own(Own::Level(level)) => {
                let all: Vec<Option<u64>> = level
                    .fields
                    .iter()
                    .map(|field| count(loaded, format!("COUNTUNIQUE({field})")))
                    .collect();
                for (at, pair) in all.windows(2).enumerate() {
                    if let [Some(above), Some(below)] = pair
                        && below < above
                    {
                        notes.push(format!(
                            "{} has fewer different values ({below}) than {} above it ({above}). Hierarchies go from broad to fine.",
                            level.fields[at + 1],
                            level.fields[at]
                        ));
                    }
                }
            }
            _ => {}
        }
    }
    for (key, list) in [("tables", tables), ("links", links), ("fields", fields)] {
        if !list.is_empty() {
            out[key] = list.into();
        }
    }
}
