//! The files that numbers come from: what one holds, and the tables of a model for the metrics engine. Everything here
//! reads whole files, so it runs beside the tools and never in their way.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt::Write;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use canvas_engine::axum::body::Bytes;
use canvas_model::canvas_metrics::{
    Code, ColumnData, ColumnLine, Engine, FieldName, Holds, Kind, Model, Problem, Raw, RawValues,
    TableData, TableLine, Values, write_day,
};
use canvas_model::disk::NoResult;
use canvas_model::{Checks, ROWS_ID, ResultColumn, ResultFiles, ResultKind, Source};
use canvas_source::beside::side_by_side;
use canvas_source::{Found, discover, format_of};
use canvas_values::files::SourceFile;
use serde::Serialize;
use serde_json::{Value, json};

use crate::{sheet, traps};

/// How many values of a column are shown.
const EXAMPLES: usize = 20;
/// A text of a column is cut to this many letters.
const LETTERS: usize = 60;
/// What a JSON file says beside its list is cut to this many letters.
const BESIDE: usize = 600;
const CUT: &str = "A value that ends in … is longer in the file. A condition needs all of it.";

/// A table in the rows that it was read from, and what somebody should know of it.
pub struct Read {
    pub table: TableData,
    /// Columns whose values can mean two things, by their names, in the reader's words. They are text until a `column`
    /// line settles that.
    pub doubts: Vec<(String, String)>,
    pub notes: Vec<String>,
}

/// How the reader says that values have no header.
const NO_HEADER: &str = "because no header is above them";
const TITLE_ABOVE: &str = "What stands above the header, such as a title, is left out.";
/// The most rows above a header that are tried.
const MOST_ABOVE: u32 = 20;

/// A doubt about a column with the line of the model that settles it, for the AI. The reader names settings that a model
/// does not have.
fn settles(field: &FieldName, doubt: &str) -> String {
    let line = |is: &str| format!("`column {field} is {is}`");
    let (number, comma) = (line("number"), line("number, decimal comma"));
    // The first that fits, so the longer one stands before its part.
    let words = [
        (
            "set `decimal` to a comma, or choose number if it stands before a fraction",
            format!("write {comma}, or {number} if it stands before a fraction"),
        ),
        (
            "choose number if it stands between thousands, or set `decimal` to a comma",
            format!("write {number} if it stands between thousands, or {comma}"),
        ),
        ("set `decimal` to a comma", format!("write {comma}")),
        ("choose number", format!("write {number}")),
        (
            "choose date with the order dmy or mdy",
            format!("write {} or {}", line("date, day first"), line("date, month first")),
        ),
        (
            "list the texts that mean nothing in `empty`, or keep it as text",
            format!(
                "name the texts that mean nothing, as in {}, or write {} when it is a name or a code",
                line(if doubt.contains("dates") {
                    "date, day first, empty \"n/a\""
                } else {
                    "number, empty \"n/a\""
                }),
                line("text")
            ),
        ),
    ];
    let own = words.iter().find(|(own, _)| doubt.contains(own));
    own.map_or_else(|| doubt.to_string(), |(own, new)| doubt.replacen(own, new, 1))
}

/// The reader names settings that a line of the model does not have. What helps here is a tidy copy of the file.
fn advice(says: &str) -> String {
    let mut says = says
        .replace(
            "If the header is further down, set `skip` to the number of rows above it.",
            "Make a tidy copy that starts with its header.",
        )
        .replace(
            "put the file right, or set `skip` to the lines above the header",
            "look at its first and last lines, and make a tidy copy that starts with its header",
        );
    if says.contains("a cell cannot hold what is in them") {
        says.push_str(" Make a tidy copy with one row for each thing in them.");
    }
    says
}

/// Reads `data/shops.xlsx`, or one sheet of it. `lines` say what some of its columns hold. The error is a whole sentence.
fn table(
    root: &Path,
    path: &str,
    part: Option<String>,
    name: &str,
    lines: &[ColumnLine],
) -> Result<Read, String> {
    table_with(root, path, part, name, lines, &[])
}

/// The same, where the columns in `texts` are text, unless one of `lines` says what they hold.
fn table_with(
    root: &Path,
    path: &str,
    part: Option<String>,
    name: &str,
    lines: &[ColumnLine],
    texts: &[&str],
) -> Result<Read, String> {
    let not = |why: &str| format!("`{path}` cannot be read: {}.", why.trim_end_matches('.'));
    if path.ends_with(sheet::ENDING) {
        return sheet::read(root, path, part.as_deref(), name, lines).map_err(|why| not(&why));
    }
    if path.to_ascii_lowercase().ends_with(".flow") {
        return step_of(root, path, part.as_deref(), name, lines);
    }
    let format = format_of(path)
        .ok_or_else(|| not("only CSV, TSV, JSON, Parquet and Excel files hold data"))?;
    let mut source = SourceFile {
        path: path.into(),
        format,
        delimiter: None,
        decimal: None,
        skip: None,
        sheet: part,
        other: Default::default(),
    };
    // The model's lines, and one for each column that has to be text here.
    let settle = |found: &Found| {
        let mut all = lines.to_vec();
        for (column, _) in found.columns.iter().filter(|one| texts.contains(&one.0.as_str())) {
            let field = FieldName { table: name.into(), field: column.clone() };
            let own = field.to_string().to_lowercase();
            if !lines.iter().any(|line| line.field.to_string().to_lowercase() == own) {
                let is = Holds::Text;
                all.push(ColumnLine { field, is, first: None, comma: false, empty: Vec::new() });
            }
        }
        canvas_tables::settle(found, name, &all)
    };
    let (mut found, ahead) = canvas_tables::discover(root, &source, name, settle)
        .map_err(|err| not(&advice(&err.why)))?;
    // A sheet often has a title above its header. The header is then the first row that covers all that is below it.
    let no_header = |found: &Found| found.notes.iter().any(|note| note.contains(NO_HEADER));
    if no_header(&found) {
        for above in 1..=MOST_ABOVE {
            source.skip = Some(above);
            let Ok(mut other) = discover(root, &source, &[]) else { break };
            if !no_header(&other) && other.columns.len() > found.columns.len() {
                other.notes.push(TITLE_ABOVE.into());
                found = other;
                break;
            }
        }
    }
    // A header of two lines leaves the reader with the first row of data.
    let is_measured = |name: &&str| name.contains('.') && name.parse::<f64>().is_ok();
    let names: Vec<&str> = found.columns.iter().map(|one| one.0.as_str()).collect();
    if names.iter().filter(|name| is_measured(name)).count() > 2 {
        let some = names[..names.len().min(4)].join(", ");
        found.notes.push(format!(
            "The row that was taken for the header looks like data: {some}. The header may have two lines or none. Make a \
             tidy copy that starts with one line of names."
        ));
    }
    let settled = settle(&found);
    let loaded = match ahead.and_then(|ahead| ahead.when(&settled.reads)) {
        Some(loaded) => loaded,
        None => {
            canvas_tables::read(root, &settled.reads, name).map_err(|err| not(&advice(&err.why)))?
        }
    };
    let notes = found.notes.iter().chain(&loaded.notes).map(|note| advice(note));
    Ok(Read {
        table: loaded.table,
        doubts: settled.doubts,
        notes: notes.chain(settled.notes).collect(),
    })
}

/// What a step of a flow gave last. The flow runs elsewhere, so until then there is nothing to read.
fn step_of(
    root: &Path,
    path: &str,
    step: Option<&str>,
    name: &str,
    lines: &[ColumnLine],
) -> Result<Read, String> {
    if !root.join(path).exists() {
        return Err(format!("The table {name} comes from the flow `{path}`, which is not there."));
    }
    let step = step.unwrap_or_default();
    // `path` starts at the project already.
    let files = Source::read(&format!("{path}!{step}")).result_in("").ok_or_else(|| {
        format!(
            "The table {name} comes from the flow `{path}`. Say which step, as in `{path}!orders`."
        )
    })?;
    // Only flow-canvas reads the flow itself, so nobody here knows which of these it is.
    let missing = "has no result. Run the flow. If that does not help, check that the step is still there and is marked \
                   `@result`.";
    result_of(
        root,
        &files,
        &format!("the step `{step}` of the flow `{path}`"),
        missing,
        name,
        lines,
    )
}

/// The rows of a result that somebody else wrote. `made_by` is what made it, and `missing` ends the sentence that says so when
/// there is none.
fn result_of(
    root: &Path,
    files: &ResultFiles,
    made_by: &str,
    missing: &str,
    name: &str,
    lines: &[ColumnLine],
) -> Result<Read, String> {
    for wait in [0, 100, 400] {
        std::thread::sleep(Duration::from_millis(wait));
        let note = canvas_model::disk::result(root, files).map_err(|none| match none {
            NoResult::NotYet => {
                format!(
                    "The table {name} has no data yet. It comes from {made_by}, which {missing}"
                )
            }
            NoResult::Unread(why) => format!("The table {name} comes from {made_by}. {why}"),
        })?;
        let same = || {
            canvas_source::parquet_says(root, &files.rows, ROWS_ID)
                .map(|id| note.is_of(id.as_deref()))
                .map_err(|err| format!("The table {name} comes from {made_by}. {}.", err.why))
        };
        if !same()? {
            continue;
        }
        // Nobody knows what such a column means, so nothing adds it up.
        let other = |column: &&ResultColumn| matches!(column.kind, ResultKind::Other(_));
        let texts: Vec<&str> =
            note.columns.iter().filter(other).map(|column| column.name.as_str()).collect();
        let read = table_with(root, &files.rows, None, name, lines, &texts);
        // The file is opened more than once, and new rows can come in between.
        if !same()? {
            continue;
        }
        let mut read = read?;
        if note.checks == Some(Checks::Failed) {
            read.notes.push(format!("The checks of {made_by} failed."));
        }
        return Ok(read);
    }
    Err(format!(
        "The table {name} comes from {made_by}, and its result is only half there. That passes when a run ends. If it stays, \
         run it again."
    ))
}

/// `data/shops.xlsx!Shops` is a sheet in a file, and `shops.sheet!sales` a published range of a live workbook.
fn parts_of(from: &str) -> (&str, Option<String>) {
    match from.split_once('!') {
        Some((path, part)) => (path, Some(part.to_string())),
        None => (from, None),
    }
}

/// The table in a file of the project, as it seems to be.
pub fn read(root: &Path, from: &str, name: &str) -> Result<Read, String> {
    let (path, part) = parts_of(from);
    table(root, path, part, name, &[])
}

/// The file on disk that says whether a table is another one now. A live workbook is a folder, with a file for each published
/// range. The note beside the result of a flow or a query is written last, and anew with each result.
fn file_of(at: &str, from: &str) -> Option<String> {
    let source = Source::read(from);
    if matches!(source, Source::Flow { .. } | Source::Query(_)) {
        return Some(source.result_in(at)?.note);
    }
    let path = source.path_in(at)?;
    match source {
        Source::File { part: Some(part), .. } if path.ends_with(sheet::ENDING) => {
            Some(sheet::file_of(&path, &part))
        }
        _ => Some(path),
    }
}

/// What a file holds, for Claude to write metrics from: `data/shops.xlsx!Shops` is a sheet in one.
pub fn about(root: &Path, from: &str) -> Value {
    let (path, part) = parts_of(from);
    let any_sheet = part.is_none();
    let read = match table(root, path, part, "Table", &[]) {
        Ok(read) => read,
        Err(why) => return json!({ "file": from, "problem": why }),
    };
    let rows = read.table.columns.first().map_or(0, |column| length(&column.values));
    let doubts: Vec<(&str, String)> = read
        .doubts
        .iter()
        .map(|(name, doubt)| {
            let field = FieldName { table: "Table".into(), field: name.clone() };
            (name.as_str(), settles(&field, doubt))
        })
        .collect();
    // One reason for many columns, such as a mark in each question of a test, is said once.
    let mut same: Vec<(&str, Vec<&str>)> = Vec::new();
    for (column, doubt) in &read.doubts {
        match same.iter_mut().find(|(own, _)| own == doubt) {
            Some((_, all)) => all.push(column),
            None => same.push((doubt, vec![column])),
        }
    }
    same.retain(|(_, all)| all.len() > 2);
    let columns = read.table.columns.iter().map(|column| {
        let mut out = column_facts(column);
        if same.iter().any(|(_, all)| all.contains(&column.name.as_str())) {
            return out;
        }
        if let Some((_, doubt)) = doubts.iter().find(|(name, _)| *name == column.name) {
            out["doubt"] = doubt.as_str().into();
        }
        out
    });
    let mut out = json!({ "file": from, "rows": rows, "columns": columns.collect::<Vec<_>>() });
    let said = |(doubt, all): (&str, Vec<&str>)| {
        let first = FieldName { table: "Table".into(), field: all[0].into() };
        format!("{}: {}. Each needs a line of its own", all.join(", "), settles(&first, doubt))
    };
    let shared: Vec<String> = same.into_iter().map(said).collect();
    let beside = beside(root, path, any_sheet);
    let notes: Vec<String> =
        beside.into_iter().chain(read.notes).chain(shared).chain(traps::of(&read.table)).collect();
    if !notes.is_empty() {
        out["notes"] = notes.into();
    }
    out
}

/// What a file holds that the rows do not show: the other sheets of a workbook, and what a JSON file says beside its list.
fn beside(root: &Path, path: &str, any_sheet: bool) -> Option<String> {
    let end = path.rsplit('.').next()?.to_lowercase();
    if end == "json" {
        // A file this large is a list, and what stands beside it is not worth reading all of it twice.
        let file = root.join(path);
        if std::fs::metadata(&file).ok()?.len() > 5_000_000 {
            return None;
        }
        let whole: Value = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
        let is_list = |value: &Value| {
            value
                .as_array()
                .is_some_and(|all| all.iter().any(|one| one.is_object() || one.is_array()))
        };
        let own: serde_json::Map<String, Value> = whole
            .as_object()?
            .iter()
            .filter(|(_, value)| !is_list(value) && !value.is_object() && !value.is_null())
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        if own.is_empty() || own.len() == whole.as_object()?.len() {
            return None;
        }
        let text = Value::from(own).to_string();
        let mut said: String = text.chars().take(BESIDE).collect();
        if said.len() < text.len() {
            said.push('…');
        }
        return Some(format!("Beside its list the file says this, which is in no column: {said}"));
    }
    if !any_sheet || !end.starts_with("xls") {
        return None;
    }
    // Asked for a sheet that is not there, the reader names all of them.
    let source = SourceFile {
        path: path.into(),
        format: format_of(path)?,
        delimiter: None,
        decimal: None,
        skip: None,
        sheet: Some("\u{1}".into()),
        other: Default::default(),
    };
    let why = discover(root, &source, &[]).err()?.why;
    let (_, all) = why.split_once("its sheets are ")?;
    all.contains(',').then(|| {
        format!("This is only the first sheet. The workbook has {all}. Read each as `{path}!Name of the sheet`.")
    })
}

fn length(values: &Values) -> usize {
    match values {
        Values::Json(all) => all.len(),
        Values::Raw(raw) => length_of(&raw.values),
    }
}

pub fn length_of(values: &RawValues) -> usize {
    match values {
        RawValues::F64(all) => all.len(),
        RawValues::I64(all) => all.len(),
        RawValues::I32(all) => all.len(),
        RawValues::Bool(all) => all.len(),
        RawValues::Text(all, _) => all.len(),
    }
}

/// Its kind, how many different values it has, and from where to where they go.
fn column_facts(column: &ColumnData) -> Value {
    let mut out = json!({ "name": column.name, "kind": column.kind });
    let Values::Raw(raw) = &column.values else {
        // Only a column with errors in it comes this way.
        let Values::Json(all) = &column.values else { return out };
        let errors = all.iter().filter(|value| value.get("error").is_some()).count();
        out["errors"] = errors.into();
        return out;
    };
    let filled = |row: usize| !raw.blank.get(row).copied().unwrap_or(false);
    let blanks = raw.blank.iter().filter(|blank| **blank).count();
    let day = |days: i64| write_day(days as i32);
    let time = |seconds: i64| day(seconds.div_euclid(86_400));
    match &raw.values {
        RawValues::F64(all) => {
            let some = all.iter().enumerate().filter(|(row, _)| filled(*row)).map(|(_, n)| *n);
            let errors = some.clone().filter(|n| n.is_nan()).count();
            let some = some.filter(|n| !n.is_nan());
            let (low, high) =
                some.clone().fold((f64::MAX, f64::MIN), |(l, h), n| (l.min(n), h.max(n)));
            let different = some.map(f64::to_bits).collect::<HashSet<_>>().len();
            out["different"] = different.into();
            if different > 0 {
                out["from"] = dash_model::plain(low.into());
                out["to"] = dash_model::plain(high.into());
                let all = all.iter().enumerate().filter(|(row, n)| filled(*row) && !n.is_nan());
                let sum: f64 = all.map(|(_, n)| *n).sum();
                out["sum"] = dash_model::plain(((sum * 100.0).round() / 100.0).into());
            }
            if errors > 0 {
                out["errors"] = errors.into();
            }
        }
        RawValues::I32(all) => {
            let some: Vec<i64> = all.iter().map(|day| i64::from(*day)).collect();
            ends(&mut out, &some, filled, day);
            if let Some(rhythm) = rhythm(column) {
                out["rhythm"] = rhythm.into();
            }
        }
        RawValues::I64(all) => ends(&mut out, all, filled, time),
        RawValues::Bool(_) => {}
        RawValues::Text(codes, words) => {
            let mut seen = HashSet::new();
            let mut first = Vec::new();
            for code in codes {
                if let Some(word) = words.get(*code as usize)
                    && seen.insert(*code)
                    && first.len() < EXAMPLES
                {
                    let mut own: String = word.chars().take(LETTERS).collect();
                    if own.len() < word.len() {
                        own.push('…');
                        out["cut"] = CUT.into();
                    }
                    first.push(own);
                }
            }
            out["different"] = seen.len().into();
            // All of them, or only some: conditions need the exact words.
            let key = if seen.len() > first.len() { "examples" } else { "values" };
            out[key] = first.into();
        }
    }
    if blanks > 0 {
        out["blank"] = blanks.into();
    }
    out
}

/// Whether the dates of a column come once a week, every two weeks or once a month. That decides what a year ago can be compared with.
fn rhythm(column: &ColumnData) -> Option<String> {
    let Values::Raw(raw) = &column.values else { return None };
    let RawValues::I32(all) = &raw.values else { return None };
    let days: BTreeSet<i32> = all
        .iter()
        .enumerate()
        .filter(|(row, _)| !raw.blank.get(*row).copied().unwrap_or(false))
        .map(|(_, day)| *day)
        .collect();
    let first = *days.first()?;
    if days.len() < 4 {
        return None;
    }
    if days.iter().all(|day| (day - first) % 7 == 0) {
        const NAMES: [&str; 7] =
            ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"];
        // Day 0 is 1 January 1970, a Thursday.
        let day = NAMES[first.rem_euclid(7) as usize];
        let mut gaps: Vec<i32> =
            days.iter().zip(days.iter().skip(1)).map(|(one, next)| next - one).collect();
        gaps.sort_unstable();
        return Some(match gaps[gaps.len() / 2] {
            7 => format!("one date a week, a {day}"),
            14 => format!("one date every two weeks, a {day}"),
            _ => format!("dates that are all a {day}"),
        });
    }
    let end = |day: &i32| write_day(*day).ends_with("-01");
    days.iter().all(end).then(|| "the first of each month".into())
}

fn ends(out: &mut Value, all: &[i64], filled: impl Fn(usize) -> bool, say: impl Fn(i64) -> String) {
    let some: HashSet<i64> =
        all.iter().enumerate().filter(|(row, _)| filled(*row)).map(|(_, n)| *n).collect();
    out["different"] = some.len().into();
    if let (Some(low), Some(high)) = (some.iter().min(), some.iter().max()) {
        out["from"] = say(*low).into();
        out["to"] = say(*high).into();
    }
}

/// The file that a line of a model names, as a table that holds what the model says of its columns. `at` is the model's own
/// path, from which its files are found.
pub fn table_of(root: &Path, at: &str, model: &Model, line: &TableLine) -> Result<Read, String> {
    let name = &line.name;
    let from = line.from.as_deref().unwrap_or_default();
    let source = Source::read(from);
    match (&source, source.path_in(at)) {
        (Source::File { part, .. }, Some(path)) if !from.is_empty() => {
            table(root, &path, part.clone(), name, &model.columns)
        }
        (Source::Flow { step, .. }, Some(path)) => {
            table(root, &path, step.clone(), name, &model.columns)
        }
        (Source::Flow { .. }, None) => {
            Err(format!("The table {name} needs a flow inside the project after `from`."))
        }
        (Source::File { .. }, _) => {
            Err(format!("The table {name} needs a file inside the project after `from`."))
        }
        (Source::Query(query), _) => {
            let files = source
                .result_in(at)
                .ok_or_else(|| format!("The table {name} needs a model inside the project."))?;
            let missing = "has not run on this computer. A dashboard cannot run it yet.";
            result_of(root, &files, &format!("the query `{query}`"), missing, name, &model.columns)
        }
        (Source::Command(command), _) => Err(format!(
            "The table {name} comes from the command `{command}`, and commands do not run yet."
        )),
    }
}

/// The columns of a table, by name and kind.
type Columns = Vec<(String, Kind)>;

/// A table as the page takes it.
#[derive(Clone)]
pub struct Sent {
    /// JSON with its columns, and with its rows too when `rows` has none.
    about: Arc<str>,
    /// The table as bytes, for `load` of the metrics engine.
    rows: Option<Bytes>,
}

impl Sent {
    fn len(&self) -> usize {
        self.about.len() + self.rows.as_ref().map_or(0, Bytes::len)
    }
}

/// The tables of a model for the page.
pub struct Tables {
    /// The JSON of a list, in the order of `rows`.
    pub about: String,
    pub rows: Vec<Bytes>,
    /// Those that cannot be read now.
    pub missing: Vec<Missing>,
}

/// Tables as the page takes them, kept until their files change: reading a million rows takes seconds, and each load of
/// the page asks for all of them.
#[derive(Default)]
pub struct Kept {
    tables: Mutex<Vec<(String, Sent)>>,
    /// What the columns are, by the table. A new name for a metric needs no more than that.
    columns: Mutex<HashMap<String, (String, Columns)>>,
}

/// The most that is kept, in bytes. What was asked for last stays.
const MOST_KEPT: usize = 200_000_000;
/// The metrics engine in a page has 4 GB for everything. While a table goes in it is there twice, and what the widgets ask
/// needs some room too. So many bytes fit, with the largest table counted twice.
const MOST_AS_BYTES: usize = 2_000_000_000;
/// Rows as JSON take far more room than their text.
const MOST_AS_JSON: usize = 350_000_000;
/// A file that changed this short a time ago can change again without another time on it, so its table is not kept.
const SETTLED: Duration = Duration::from_secs(2);

impl Kept {
    fn get(&self, key: &str) -> Option<Sent> {
        let mut all = self.tables.lock().unwrap();
        let at = all.iter().position(|(own, _)| own == key)?;
        let one = all.remove(at);
        let table = one.1.clone();
        all.push(one);
        Some(table)
    }

    fn put(&self, key: String, table: Sent) {
        let mut all = self.tables.lock().unwrap();
        // The same table, as its file was before.
        all.retain(|(own, _)| table_in(own) != table_in(&key));
        all.push((key, table));
        while all.iter().map(|(_, table)| table.len()).sum::<usize>() > MOST_KEPT {
            all.remove(0);
        }
    }

    fn columns(&self, key: &str) -> Option<Columns> {
        let all = self.columns.lock().unwrap();
        all.get(table_in(key)).filter(|(own, _)| own == key).map(|(_, columns)| columns.clone())
    }

    fn put_columns(&self, key: &str, columns: Columns) {
        let mut all = self.columns.lock().unwrap();
        all.insert(table_in(key).into(), (key.into(), columns));
    }
}

/// The table in a key, without how its file was then and what the model said of it.
fn table_in(key: &str) -> &str {
    key.rsplit_once('\n').map_or(key, |(table, _)| table)
}

/// What a table is kept under: its file with its size and time, and what the model says of its columns. Nothing when the
/// file only just changed.
fn key_of(root: &Path, at: &str, model: &Model, line: &TableLine) -> Option<String> {
    let from = line.from.as_deref()?;
    let path = file_of(at, from)?;
    let about = std::fs::metadata(root.join(&path)).ok()?;
    let time = about.modified().ok()?;
    if time.elapsed().is_ok_and(|since| since < SETTLED) {
        return None;
    }
    let time = time.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos();
    let table = json!([path, from, line.name]);
    let own = |said: &&ColumnLine| said.field.table.to_lowercase() == line.name.to_lowercase();
    let said: Vec<&ColumnLine> = model.columns.iter().filter(own).collect();
    Some(format!("{table}\n{} {time} {}", about.len(), json!(said)))
}

/// A table of the model that cannot be read now, with the sentence that says why. The numbers that need it wait.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Missing {
    pub name: String,
    pub says: String,
}

/// The sentences of these, as one text.
pub fn said_of(missing: &[Missing]) -> String {
    missing.iter().map(|one| one.says.as_str()).collect::<Vec<_>>().join(" ")
}

/// The tables of a model as the page takes them. When none of them can be read, there is nothing to show, and it is an error.
/// So it is when they are too large for a page.
pub fn tables(root: &Path, at: &str, model: &Model, kept: &Kept) -> Result<Tables, String> {
    let (mut out, mut missing) = (Vec::new(), Vec::new());
    for line in &model.tables {
        // Before it is read, so that a file that changes meanwhile is read again the next time.
        let key = key_of(root, at, model, line);
        if let Some(table) = key.as_deref().and_then(|key| kept.get(key)) {
            out.push((line.name.as_str(), table));
            continue;
        }
        match table_of(root, at, model, line) {
            Ok(read) => {
                let columns = columns_of(&read.table);
                let table = to_send(read);
                if let Some(key) = key {
                    kept.put_columns(&key, columns);
                    kept.put(key, table.clone());
                }
                out.push((line.name.as_str(), table));
            }
            Err(says) => missing.push(Missing { name: line.name.clone(), says }),
        }
    }
    if out.is_empty() && !missing.is_empty() {
        return Err(said_of(&missing));
    }
    let sizes = |of: fn(&Sent) -> usize| out.iter().map(move |(name, table)| (*name, of(table)));
    let as_bytes = sizes(|table| table.rows.as_ref().map_or(0, Bytes::len));
    let as_json = sizes(|table| if table.rows.is_some() { 0 } else { table.about.len() });
    if let Some(says) = too_large(as_bytes, as_json) {
        return Err(says);
    }
    let about: Vec<&str> = out.iter().map(|(_, table)| &*table.about).collect();
    let about = format!("[{}]", about.join(","));
    Ok(Tables {
        about,
        rows: out.into_iter().filter_map(|(_, table)| table.rows).collect(),
        missing,
    })
}

/// What to say when tables of these sizes do not fit into a page.
fn too_large<'a>(
    as_bytes: impl Iterator<Item = (&'a str, usize)> + Clone,
    as_json: impl Iterator<Item = (&'a str, usize)> + Clone,
) -> Option<String> {
    let sum =
        |all: &mut dyn Iterator<Item = (&'a str, usize)>| all.map(|(_, size)| size).sum::<usize>();
    let largest = as_bytes.clone().map(|(_, size)| size).max().unwrap_or(0);
    let which = if sum(&mut as_bytes.clone()) + largest > MOST_AS_BYTES {
        as_bytes.max_by_key(|(_, size)| *size)
    } else if sum(&mut as_json.clone()) > MOST_AS_JSON {
        as_json.max_by_key(|(_, size)| *size)
    } else {
        None
    };
    which.map(|(name, _)| {
        format!(
            "The data is too large for a dashboard. The largest table is {name}. Use a file with fewer columns, a shorter \
             period or totals."
        )
    })
}

fn columns_of(table: &TableData) -> Columns {
    table.columns.iter().map(|one| (one.name.clone(), one.kind)).collect()
}

/// The names and kinds of the columns of a model's tables.
pub fn columns(
    root: &Path,
    at: &str,
    model: &Model,
    kept: &Kept,
) -> Result<Vec<(String, Columns)>, Vec<String>> {
    let (out, wrong) = columns_there(root, at, model, kept);
    if wrong.is_empty() { Ok(out) } else { Err(wrong) }
}

/// The same for the tables that can be read, with what is wrong with the others.
pub fn columns_there(
    root: &Path,
    at: &str,
    model: &Model,
    kept: &Kept,
) -> (Vec<(String, Columns)>, Vec<String>) {
    let (mut out, mut wrong) = (Vec::new(), Vec::new());
    for line in &model.tables {
        let key = key_of(root, at, model, line);
        if let Some(columns) = key.as_deref().and_then(|key| kept.columns(key)) {
            out.push((line.name.clone(), columns));
            continue;
        }
        match table_of(root, at, model, line) {
            Ok(read) => {
                let columns = columns_of(&read.table);
                if let Some(key) = key {
                    kept.put_columns(&key, columns.clone());
                }
                out.push((line.name.clone(), columns));
            }
            Err(why) => wrong.push(why),
        }
    }
    (out, wrong)
}

/// The page gets the rows as bytes. Only a column with errors among texts, dates or yes and no has no such form, and its table
/// goes as JSON.
fn to_send(read: Read) -> Sent {
    let Some(rows) = as_bytes(&read.table) else {
        return Sent { about: plain_table(&read).into(), rows: None };
    };
    let columns = read.table.columns.iter().map(|column| {
        let mut out = json!({ "name": column.name, "kind": column.kind, "values": [] });
        if let Some(places) = column.places {
            out["places"] = places.into();
        }
        if let Some((_, doubt)) = read.doubts.iter().find(|(name, _)| *name == column.name) {
            out["doubt"] = doubt.as_str().into();
            out["values"] = some_texts(&column.values).into();
        }
        out
    });
    let columns: Vec<Value> = columns.collect();
    let about = json!({ "name": read.table.name, "columns": columns, "bytes": rows.len() });
    Sent { about: about.to_string().into(), rows: Some(rows) }
}

/// The texts of a doubtful column from which the page says what is not certain, see `metrics/src/doubts.ts`: its first ones,
/// and the first without a digit.
fn some_texts(values: &Values) -> Vec<&str> {
    let Values::Raw(Raw { values: RawValues::Text(_, words), .. }) = values else {
        return Vec::new();
    };
    let words = || words.iter().map(|word| &**word);
    let bare = words().skip(200).filter(|word| !word.contains(|c: char| c.is_ascii_digit()));
    words().take(200).chain(bare.take(21)).collect()
}

/// A table as `canvas_metrics::wire::Session::load` takes it.
fn as_bytes(table: &TableData) -> Option<Bytes> {
    let raws = table.columns.iter().map(|column| match &column.values {
        Values::Raw(raw) => Some(raw),
        Values::Json(_) => None,
    });
    let raws: Vec<&Raw> = raws.collect::<Option<_>>()?;
    let rows = raws.first().map_or(0, |raw| length_of(&raw.values));
    let columns = table.columns.iter().zip(&raws).map(|(column, raw)| {
        let (values, width) = match &raw.values {
            RawValues::F64(_) => ("f64", 8),
            RawValues::I64(_) => ("i64", 8),
            RawValues::I32(_) => ("i32", 4),
            RawValues::Bool(_) => ("bool", 1),
            RawValues::Text(..) => ("text", 4),
        };
        let blank = raw.blank.contains(&true);
        let mut out =
            json!({ "name": column.name, "kind": column.kind, "values": values, "blank": blank });
        if let Some(places) = column.places {
            out["places"] = places.into();
        }
        if let RawValues::Text(_, words) = &raw.values {
            out["words"] = words.iter().map(|word| &**word).collect();
        }
        (out, rows * (width + usize::from(blank)))
    });
    let (columns, sizes): (Vec<Value>, Vec<usize>) = columns.unzip();
    let head = json!({ "name": table.name, "rows": rows, "columns": columns }).to_string();
    drop(columns);
    let start = 4 + head.len();
    let mut out = vec![0; start + sizes.iter().sum::<usize>()];
    let (before, mut rest) = out.split_at_mut(start);
    before[..4].copy_from_slice(&(head.len() as u32).to_le_bytes());
    before[4..].copy_from_slice(head.as_bytes());
    let mut places = Vec::new();
    for (raw, size) in raws.into_iter().zip(sizes) {
        let (place, after) = rest.split_at_mut(size);
        rest = after;
        places.push(Mutex::new((raw, place)));
    }
    side_by_side(&places, |place| {
        let (raw, place) = &mut *place.lock().ok()?;
        write_column(raw, rows, place);
        Some(())
    })?;
    drop(places);
    Some(out.into())
}

/// The values of a column, and then which of them are blank, if any is.
fn write_column(raw: &Raw, rows: usize, out: &mut [u8]) {
    fn put<T: Copy, const N: usize>(all: &[T], out: &mut [u8], bytes: impl Fn(T) -> [u8; N]) {
        for (value, place) in all.iter().zip(out.as_chunks_mut::<N>().0) {
            *place = bytes(*value);
        }
    }
    let blanks = if raw.blank.contains(&true) { rows } else { 0 };
    let (values, blank) = out.split_at_mut(out.len() - blanks);
    match &raw.values {
        RawValues::F64(all) => put(all, values, f64::to_le_bytes),
        RawValues::I64(all) => put(all, values, i64::to_le_bytes),
        RawValues::I32(all) => put(all, values, i32::to_le_bytes),
        RawValues::Bool(all) => put(all, values, |yes| [u8::from(yes)]),
        RawValues::Text(all, _) => put(all, values, u32::to_le_bytes),
    }
    put(&raw.blank, blank, |blank| [u8::from(blank)]);
}

/// A table as JSON: days and times as text, `null` for a blank. It is written straight away, since a tree of every value
/// takes far longer to make than to write. A column that nobody has settled has its doubt beside it.
fn plain_table(read: &Read) -> String {
    let table = &read.table;
    let mut out = format!("{{\"name\":{},\"columns\":[", json!(table.name));
    for (at, column) in table.columns.iter().enumerate() {
        out.push_str(if at > 0 { ",{" } else { "{" });
        let _ = write!(out, "\"name\":{},\"kind\":{}", json!(column.name), json!(column.kind));
        if let Some(places) = column.places {
            let _ = write!(out, ",\"places\":{places}");
        }
        if let Some((_, doubt)) = read.doubts.iter().find(|(name, _)| *name == column.name) {
            let _ = write!(out, ",\"doubt\":{}", json!(doubt));
        }
        out.push_str(",\"values\":[");
        match &column.values {
            Values::Json(all) => {
                for (row, value) in all.iter().enumerate() {
                    let _ = write!(out, "{}{value}", if row > 0 { "," } else { "" });
                }
            }
            Values::Raw(raw) => {
                // Each word once, since most stand in many rows.
                let words: Vec<String> = match &raw.values {
                    RawValues::Text(_, words) => {
                        words.iter().map(|word| json!(&**word).to_string()).collect()
                    }
                    _ => Vec::new(),
                };
                for row in 0..length_of(&raw.values) {
                    if row > 0 {
                        out.push(',');
                    }
                    let blank = raw.blank.get(row).copied().unwrap_or(false);
                    match &raw.values {
                        _ if blank => out.push_str("null"),
                        RawValues::Text(codes, _) => {
                            let word = words.get(codes[row] as usize);
                            out.push_str(word.map_or("null", String::as_str));
                        }
                        values => {
                            let value = plain_value(values, row, column.kind, column.places);
                            let _ = write!(out, "{value}");
                        }
                    }
                }
            }
        }
        out.push_str("]}");
    }
    out.push_str("]}");
    out
}

fn plain_value(values: &RawValues, row: usize, kind: Kind, places: Option<u8>) -> Value {
    let whole = |n: i64| match kind {
        Kind::Date => write_day(n as i32).into(),
        Kind::DateTime => {
            let (day, second) = (n.div_euclid(86_400), n.rem_euclid(86_400));
            let (hour, minute) = (second / 3600, second / 60 % 60);
            format!("{}T{hour:02}:{minute:02}:{:02}", write_day(day as i32), second % 60).into()
        }
        Kind::Decimal => {
            dash_model::plain((n as f64 / 10f64.powi(i32::from(places.unwrap_or(2)))).into())
        }
        _ => n.into(),
    };
    match values {
        RawValues::F64(all) if all[row].is_finite() => dash_model::plain(all[row].into()),
        RawValues::F64(_) => json!({ "error": "bad_value" }),
        RawValues::I64(all) => whole(all[row]),
        RawValues::I32(all) => whole(all[row].into()),
        RawValues::Bool(all) => all[row].into(),
        RawValues::Text(codes, words) => {
            words.get(codes[row] as usize).map_or(Value::Null, |word| (&**word).into())
        }
    }
}

/// The metrics engine with a model and all of its tables, and what is not certain in them.
pub struct Loaded {
    pub engine: Engine,
    pub tables: Vec<(String, Columns)>,
    pub notes: Vec<String>,
    /// Date columns with one date a week, and which.
    pub weekly: Vec<(String, String)>,
    /// What cannot be read now. The engine refuses only the questions that need it.
    pub missing: Vec<Missing>,
}

impl Loaded {
    /// Whether it only lacks rows that cannot be read now, which is said with their table.
    fn waits(&self, problem: &Problem) -> bool {
        problem.code == Code::NoData && !self.missing.is_empty()
    }

    /// What is wrong with the dates and the links of the model, by what it is about.
    pub fn ties(&mut self) -> Vec<(String, String)> {
        let mut out = Vec::new();
        for problem in self.engine.wrong_dates() {
            if !self.waits(&problem) {
                let about = problem.field.as_deref().unwrap_or(&problem.message).to_lowercase();
                out.push((format!("date {about}"), problem.to_string()));
            }
        }
        for link in self.engine.links() {
            if let Some(problem) = link.problem.filter(|one| !self.waits(one)) {
                out.push((link.link.to_lowercase(), format!("{}: {problem}", link.link)));
            }
        }
        out
    }
}

/// Loads the files that a model names. `at` is the model's own path, from which its files are found. The error has a
/// sentence for each thing that is wrong. Tables that cannot be read are no error as long as there is another one.
pub fn load(root: &Path, at: &str, model: &Model) -> Result<Loaded, Vec<String>> {
    let mut out = open(root, at, model)?;
    let wrong: Vec<String> = out.ties().into_iter().map(|(_, says)| says).collect();
    if wrong.is_empty() { Ok(out) } else { Err(wrong) }
}

/// The same, where wrong dates and links are no error: `ties` has them.
pub fn open(root: &Path, at: &str, model: &Model) -> Result<Loaded, Vec<String>> {
    let mut out = Loaded {
        engine: Engine::new(),
        tables: vec![],
        notes: vec![],
        weekly: vec![],
        missing: vec![],
    };
    let mut wrong = Vec::new();
    for line in &model.tables {
        let name = &line.name;
        let read = match table_of(root, at, model, line) {
            Ok(read) => read,
            Err(says) => {
                out.notes.push(says.clone());
                out.missing.push(Missing { name: name.clone(), says });
                continue;
            }
        };
        for (column, doubt) in &read.doubts {
            let field = FieldName { table: name.clone(), field: column.clone() };
            // Codes that a link goes by are text as they should be.
            let mut keys = model.links.iter().flat_map(|link| link.from.iter().chain(&link.to));
            if doubt.contains("look like codes") && keys.any(|key| *key == field) {
                continue;
            }
            out.notes.push(format!("{field} is text for now: {}", settles(&field, doubt)));
        }
        out.notes.extend(read.notes);
        for column in &read.table.columns {
            if let Some(rhythm) = rhythm(column).filter(|one| one.starts_with("one date ")) {
                out.weekly.push((format!("{name}[{}]", column.name), rhythm));
            }
        }
        let columns = read.table.columns.iter().map(|one| (one.name.clone(), one.kind)).collect();
        match out.engine.set_table(read.table) {
            Ok(()) => out.tables.push((name.clone(), columns)),
            Err(problem) => wrong.push(format!("The table {name}: {problem}")),
        }
    }
    if out.tables.is_empty() {
        wrong.extend(out.missing.iter().map(|one| one.says.clone()));
    }
    if let Err(problem) = out.engine.set_model(model.clone()) {
        wrong.push(problem.to_string());
    }
    if !wrong.is_empty() {
        return Err(wrong);
    }
    // It stops only what needs it, and that says so again.
    out.notes.extend(out.engine.wrong_fields().iter().map(ToString::to_string));
    let same = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
    for line in &model.columns {
        if !model.tables.iter().any(|table| same(&table.name, &line.field.table)) {
            out.notes.push(format!(
                "The model says what {} holds, and there is no such table.",
                line.field
            ));
        }
    }
    for link in out.engine.links() {
        if link.problem.is_none() && link.unmatched > 0 {
            out.notes.push(format!(
                "{}: {} of {} rows have no match, such as {}. They count under a blank.",
                link.link,
                link.unmatched,
                link.rows,
                link.examples.join(", ")
            ));
        }
    }
    Ok(out)
}

/// The models of the project with what each has, since a metric that is there is not written twice.
pub fn models(root: &Path) -> Vec<Value> {
    let kind = canvas_engine::files::Kind {
        kind: "model".into(),
        endings: vec![".model".into()],
        ..Default::default()
    };
    let read = |path: String| {
        let file = canvas_model::disk::read(root, &path).ok()??;
        let lines: Vec<String> = file.view().lines.into_iter().map(|line| line.text).collect();
        Some(json!({ "file": path, "lines": lines }))
    };
    canvas_engine::home::find(root, &[kind]).into_iter().filter_map(|one| read(one.path)).collect()
}

/// Something short that is another one once the model or a file that it reads has changed. None without a model.
/// It only looks at sizes and times, so that it can be asked twice a second.
pub fn stamp(root: &Path, at: &str) -> Option<String> {
    let of = |path: &str| {
        let about = std::fs::metadata(root.join(path)).ok()?;
        let since = about.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
        Some((about.len(), since.as_nanos()))
    };
    if !canvas_engine::docs::is_project_path(at) || !at.ends_with(".model") {
        return None;
    }
    let mut hasher = DefaultHasher::new();
    (at, of(at)?).hash(&mut hasher);
    let file = canvas_model::disk::read(root, at).ok().flatten();
    for line in file.and_then(|file| file.metrics().ok()).into_iter().flat_map(|model| model.tables)
    {
        if let Some(path) = file_of(at, line.from.as_deref().unwrap_or_default()) {
            (of(&path), path).hash(&mut hasher);
        }
    }
    Some(format!("{:x}", hasher.finish()))
}

#[cfg(test)]
mod tests {
    use canvas_model::canvas_metrics::wire::Session;

    use super::*;

    const MODEL: &str = "table T from t.csv date:Day\nmoney = SUM(T[Money])\nmany = COUNT(T)\n";
    const ASKED: &str = r#"{ "op": "ask", "question": { "metrics": ["money", "many"], "by": [{ "field": "T[BY]" }] } }"#;

    fn read_of(text: &str, lines: &str) -> Read {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("t.csv"), text).unwrap();
        let model = Model::read(&format!("{MODEL}{lines}")).unwrap();
        table_of(root.path(), "m.model", &model, &model.tables[0]).unwrap()
    }

    /// What the metrics engine answers by each of the fields.
    fn answers(give: impl Fn(&mut Session) -> String, fields: &[&str]) -> Vec<String> {
        let mut session = Session::default();
        let model = json!({ "op": "model", "text": MODEL }).to_string();
        assert!(session.answer(&model).starts_with("{\"ok\""));
        let said = give(&mut session);
        assert!(said.starts_with("{\"ok\""), "{said}");
        fields.iter().map(|field| session.answer(&ASKED.replace("BY", field))).collect()
    }

    #[test]
    fn a_table_gives_the_same_answers_as_bytes_and_as_json() {
        let read = read_of(
            "Day,At,Shop,Open,Money\n2026-01-04,2026-01-04 10:30:00,Harbor,true,1.25\n\
             2026-01-05,2026-01-05 11:00:00,,false,0.1\n2026-01-05,,Café “Mole”,,\n,2026-01-06 08:00:00,Harbor,true,-3\n",
            "",
        );
        let fields = ["Day", "At", "Shop", "Open", "Money"];
        let plain = format!(r#"{{ "op": "table", "table": {} }}"#, plain_table(&read));
        let as_json = answers(|session| session.answer(&plain), &fields);
        assert!(as_json.iter().all(|one| one.starts_with("{\"ok\"")), "{as_json:?}");
        let sent = to_send(read);
        let rows = sent.rows.expect("it has no errors");
        let about: Value = serde_json::from_str(&sent.about).unwrap();
        assert_eq!(about["bytes"], rows.len());
        assert_eq!(answers(|session| session.load(&rows), &fields), as_json);
    }

    #[test]
    fn errors_reach_the_page_in_either_form() {
        let text = "Day,Shop,Money\n2026-01-04,Harbor,1\nsoon,Mole,much\n2026-01-06,Mole,2\n";
        let numbers = to_send(read_of(text, "column T[Money] is number\n"));
        let rows = numbers.rows.expect("an error among numbers has a form of its own");
        let answer = answers(|session| session.load(&rows), &["Shop"]).remove(0);
        assert!(answer.contains("bad_value"), "{answer}");

        let dates = to_send(read_of(text, "column T[Day] is date\n"));
        assert!(dates.rows.is_none());
        let about: Value = serde_json::from_str(&dates.about).unwrap();
        assert!(about["columns"][0]["values"][1]["error"].is_string(), "{about}");
        assert_eq!(about["columns"][1]["values"][2], "Mole");
    }

    #[test]
    fn a_doubt_comes_with_some_of_its_texts() {
        let sent = to_send(read_of("Day,Money\n03/04/2026,1\n05/06/2026,2\n", ""));
        let about: Value = serde_json::from_str(&sent.about).unwrap();
        assert!(about["columns"][0]["doubt"].is_string(), "{about}");
        assert_eq!(about["columns"][0]["values"], json!(["03/04/2026", "05/06/2026"]));
        assert_eq!(about["columns"][1]["values"], json!([]));

        let mut words: Vec<Arc<str>> = (0..300).map(|n| format!("{n}").into()).collect();
        words.push("none".into());
        let raw = Raw { values: RawValues::Text(vec![], words), blank: vec![] };
        let values = Values::Raw(raw);
        let some = some_texts(&values);
        assert_eq!((some.len(), some.last()), (201, Some(&"none")));
    }

    #[test]
    fn data_that_does_not_fit_is_refused_with_the_largest_table() {
        let says = |bytes: &[(&str, usize)], text: &[(&str, usize)]| {
            too_large(bytes.iter().copied(), text.iter().copied())
        };
        assert_eq!(says(&[("Sales", 900_000_000), ("Shops", 100_000_000)], &[]), None);
        let much = says(&[("Shops", 9_000), ("Sales", 1_100_000_000)], &[]).unwrap();
        assert!(
            much.starts_with("The data is too large for a dashboard. The largest table is Sales.")
        );
        let much = says(&[("Shops", 9_000)], &[("Visits", 200_000_000), ("Sales", 200_000_000)]);
        assert!(much.unwrap().contains("too large"));
    }
}
