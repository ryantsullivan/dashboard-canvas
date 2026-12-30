//! Files that become data from the page: which there are, and the lines of a model for the ones that somebody picks.

use std::collections::HashSet;
use std::path::Path;

use calamine::{Reader, Xlsx, open_workbook};
use canvas_engine::files::Kind as FileKind;
use canvas_model::canvas_metrics::{
    ColumnData, FieldName, Kind, Line, Link, RawValues, TableData, TableLine, Values,
};
use canvas_model::{Edit, Entry, ModelFile, Written};
use serde_json::{Value, json};

use crate::{ENDING, data, sheet};

/// Most of the JSON files in a project are settings, so those are left to the AI.
const ENDINGS: [&str; 4] = [".csv", ".tsv", ".parquet", ".xlsx"];
/// The most files that are offered, and the most workbooks that are opened for the names of their sheets.
const MOST: usize = 500;
const MOST_BOOKS: usize = 40;
/// A workbook of more bytes is not opened for them.
const LARGE: u64 = 20_000_000;

/// Every file that can be added to the model `at`, and each sheet or published range in one:
/// `{ from, file, part?, problem? }`. What the model has is left out.
pub fn files(root: &Path, at: Option<&str>) -> Vec<Value> {
    let model =
        at.and_then(|at| Some((at, canvas_model::disk::read(root, at).ok()??.metrics().ok()?)));
    let is_new = |one: &Value| {
        !model.as_ref().is_some_and(|(at, model)| {
            let own = from_model(at, one["from"].as_str().unwrap_or_default());
            model.tables.iter().any(|table| table.from.as_deref() == Some(&*own))
        })
    };
    let folder = |ending: &str, holds: &str| FileKind {
        kind: ending[1..].into(),
        endings: vec![ending.into()],
        holds: Some(holds.into()),
        folder: true,
        ..Default::default()
    };
    let kinds = [
        FileKind {
            kind: "data".into(),
            endings: ENDINGS.iter().map(ToString::to_string).collect(),
            ..Default::default()
        },
        folder(sheet::ENDING, "workbook.json"),
        folder(ENDING, crate::store::MAIN_FILE),
    ];
    let mut paths: Vec<String> = canvas_engine::home::find(root, &kinds)
        .into_iter()
        .map(|one| one.path)
        .filter(|path| !path.ends_with(ENDING))
        .collect();
    paths.sort_by_key(|path| (path.matches('/').count(), path.to_lowercase()));
    let (mut out, mut books) = (Vec::new(), 0);
    for path in paths.into_iter().take(MOST) {
        let part =
            |part: &str| json!({ "from": format!("{path}!{part}"), "file": path, "part": part });
        if path.ends_with(sheet::ENDING) {
            match &sheet::published(root, &path)[..] {
                [] => out.push(
                    json!({ "from": path, "file": path, "problem": "Nothing published yet" }),
                ),
                all => out.extend(all.iter().map(|name| part(name))),
            }
            continue;
        }
        let is_book = path.to_lowercase().ends_with(".xlsx") && books < MOST_BOOKS;
        if is_book {
            books += 1;
            let all = sheets(root, &path);
            if all.len() > 1 {
                out.extend(all.iter().map(|name| part(name)));
                continue;
            }
        }
        out.push(json!({ "from": path, "file": path }));
    }
    out.retain(is_new);
    out
}

fn sheets(root: &Path, path: &str) -> Vec<String> {
    let Ok(file) = canvas_source::locate(root, path) else { return Vec::new() };
    if file.metadata().is_ok_and(|about| about.len() > LARGE) {
        return Vec::new();
    }
    open_workbook::<Xlsx<_>, _>(file).map(|book| book.sheet_names()).unwrap_or_default()
}

/// A free path for the model of a dashboard: `shops.model` for `shops.dash`.
pub fn new_model(root: &Path, path: &str) -> String {
    let base = path.strip_suffix(ENDING).unwrap_or(path);
    let named =
        |n: usize| if n < 2 { format!("{base}.model") } else { format!("{base}-{n}.model") };
    (1..).map(named).find(|at| root.join(at).symlink_metadata().is_err()).unwrap_or_default()
}

pub struct Planned {
    pub edits: Vec<Edit>,
    /// What the person should know of the files.
    pub notes: Vec<String>,
}

/// The lines for some files: a table for each, with links to the tables that share a column with it.
pub fn plan(root: &Path, at: &str, files: &[String]) -> Result<Planned, String> {
    if files.is_empty() {
        return Err("Choose a file.".into());
    }
    let file = canvas_model::disk::read(root, at)
        .map_err(|err| format!("`{at}` cannot be read: {err}."))?
        .unwrap_or_else(ModelFile::new);
    let model = file.metrics().map_err(|problem| problem.to_string())?;
    let mut tables: Vec<TableData> = Vec::new();
    for line in &model.tables {
        // One that cannot be read stays as it is, and nothing is linked to it.
        tables.extend(data::table_of(root, at, &model, line).map(|read| read.table));
    }
    let had = tables.len();
    let mut lines: Vec<Line> = Vec::new();
    for from in files {
        if from.contains(char::is_control) {
            return Err("A file with this name cannot be added.".into());
        }
        let own = from_model(at, from);
        if model.tables.iter().any(|one| one.from.as_deref() == Some(&*own)) {
            return Err(format!("`{from}` is there already."));
        }
        let taken = |name: &str| {
            let same = |one: &str| one.eq_ignore_ascii_case(name);
            model.tables.iter().any(|one| same(&one.name))
                || tables.iter().any(|one| same(&one.name))
        };
        let name = name_for(from, taken);
        let read = data::read(root, from, &name)?;
        let line = TableLine { name, from: Some(own), date: date_of(&read.table) };
        lines.push(Line::Table(line));
        tables.push(read.table);
    }
    let links = links(&tables, had);
    let edits = |lines: &[Line]| -> Vec<Edit> {
        let add = |line: &Line| Edit::Add { line: Written::Parts(Entry::Metrics(line.clone())) };
        lines.iter().map(add).collect()
    };
    let tried = |lines: &[Line]| -> Result<Planned, String> {
        let edits = edits(lines);
        let changed = file.change(&edits).map_err(|why| why.to_string())?;
        if let Some(problem) = changed.problems.first() {
            return Err(problem.to_string());
        }
        let model = changed.file.metrics().map_err(|why| why.to_string())?;
        let loaded = data::load(root, at, &model).map_err(|wrong| wrong.join(" "))?;
        Ok(Planned { edits, notes: loaded.notes })
    };
    // A guess never stands in the way of the files.
    let all: Vec<Line> = lines.iter().cloned().chain(links).collect();
    tried(&all).or_else(|_| tried(&lines))
}

/// The path of a file as a model at `at` writes it.
fn from_model(at: &str, from: &str) -> String {
    let mut folder: Vec<&str> = at.split('/').collect();
    folder.pop();
    let parts: Vec<&str> = from.split('/').collect();
    let same = folder.iter().zip(&parts[..parts.len() - 1]).take_while(|(a, b)| a == b).count();
    let up = vec![".."; folder.len() - same];
    up.into_iter().chain(parts[same..].iter().copied()).collect::<Vec<_>>().join("/")
}

/// `data/shop-targets.csv` is `ShopTargets`, so that formulas need no quotes.
fn name_for(from: &str, taken: impl Fn(&str) -> bool) -> String {
    let (path, part) = from.split_once('!').map_or((from, None), |(path, part)| (path, Some(part)));
    let file = path.rsplit('/').next().unwrap_or(path);
    let stem = part.unwrap_or_else(|| file.rsplit_once('.').map_or(file, |(stem, _)| stem));
    let word = |word: &str| {
        let mut letters = word.chars();
        letters.next().map(|first| first.to_uppercase().chain(letters).collect::<String>())
    };
    let mut name: String = stem.split(|c: char| !c.is_alphanumeric()).filter_map(word).collect();
    if !name.starts_with(char::is_alphabetic) || name.eq_ignore_ascii_case("calendar") {
        name.insert_str(0, "Data");
    }
    let named = |n: usize| if n < 2 { name.clone() } else { format!("{name}{n}") };
    (1..).map(named).find(|name| !taken(name)).unwrap_or_default()
}

/// The calendar goes by the first date of several. With one, nothing needs to be said.
fn date_of(table: &TableData) -> Option<String> {
    let is_date = |one: &&ColumnData| matches!(one.kind, Kind::Date | Kind::DateTime);
    let dates: Vec<&ColumnData> = table.columns.iter().filter(is_date).collect();
    (dates.len() > 1).then(|| dates[0].name.clone())
}

/// The values of a column that can name something, and whether each is there once.
struct Keys {
    all: HashSet<String>,
    once: bool,
}

fn keys(column: &ColumnData) -> Option<Keys> {
    let Values::Raw(raw) = &column.values else { return None };
    let filled = |row: usize| !raw.blank.get(row).copied().unwrap_or(false);
    let is_code = || {
        let name = column.name.to_lowercase();
        ["id", "code", "key", "number"].iter().any(|end| name.ends_with(end))
    };
    let texts: Vec<Option<String>> = match &raw.values {
        RawValues::Text(codes, words) => codes
            .iter()
            .enumerate()
            .map(|(row, code)| filled(row).then(|| words[*code as usize].to_lowercase()))
            .collect(),
        RawValues::F64(all) if is_code() => {
            all.iter().enumerate().map(|(row, n)| filled(row).then(|| n.to_string())).collect()
        }
        RawValues::I64(all) if is_code() => {
            all.iter().enumerate().map(|(row, n)| filled(row).then(|| n.to_string())).collect()
        }
        _ => return None,
    };
    let all: HashSet<String> = texts.iter().flatten().cloned().collect();
    Some(Keys { once: all.len() == texts.len() && !all.is_empty(), all })
}

/// Links between the new tables, from `had` on, and any other: a column of the same name, whose values stand once in one of
/// them, and that nearly all values of the other are in.
fn links(tables: &[TableData], had: usize) -> Vec<Line> {
    let mut out = Vec::new();
    for new in had..tables.len() {
        for other in 0..new {
            let (a, b) = (&tables[new], &tables[other]);
            out.extend(link(a, b).or_else(|| link(b, a)));
        }
    }
    out
}

fn link(near: &TableData, far: &TableData) -> Option<Line> {
    near.columns.iter().find_map(|one| {
        let other = far.columns.iter().find(|two| two.name.eq_ignore_ascii_case(&one.name))?;
        let (own, its) = (keys(one)?, keys(other)?);
        let found = own.all.intersection(&its.all).count();
        let fits = its.once && found > 0 && found * 10 >= own.all.len() * 9;
        let field = |table: &TableData, name: &str| FieldName {
            table: table.name.clone(),
            field: name.into(),
        };
        fits.then(|| {
            Line::Link(Link {
                from: vec![field(near, &one.name)],
                to: vec![field(far, &other.name)],
                both: false,
            })
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_is_named_and_found_from_the_model() {
        assert_eq!(from_model("a/b/shops.model", "a/data/sales.csv"), "../data/sales.csv");
        assert_eq!(from_model("shops.model", "data/sales.csv"), "data/sales.csv");
        assert_eq!(name_for("data/shop-targets.csv", |_| false), "ShopTargets");
        assert_eq!(name_for("2026.csv", |_| false), "Data2026");
        assert_eq!(name_for("x.xlsx!Our shops", |name| name == "OurShops"), "OurShops2");
    }

    #[test]
    fn files_are_linked_by_what_they_share() {
        let root = tempfile::tempdir().unwrap();
        let write = |name: &str, text: &str| std::fs::write(root.path().join(name), text).unwrap();
        write(
            "sales 2026.csv",
            "Order date,Paid date,Shop,Sold\n2026-05-01,2026-05-02,Harbor,3\n2026-05-02,2026-05-04,Harbor,4\n2026-05-02,2026-05-04,Station,4\n",
        );
        write("shops.csv", "Shop,Region\nHarbor,North\nStation,South\n");
        let files = ["sales 2026.csv".to_string(), "shops.csv".to_string()];
        let planned = plan(root.path(), "s.model", &files).unwrap();
        let file = ModelFile::new().change(&planned.edits).unwrap().file;
        let lines: Vec<String> = file.view().lines.into_iter().map(|line| line.text).collect();
        assert_eq!(
            lines,
            [
                "table Sales2026 from sales 2026.csv date:Order date",
                "table Shops from shops.csv",
                "link Sales2026[Shop] -> Shops[Shop]"
            ]
        );
        assert_eq!(self::files(root.path(), None).len(), 2);
    }
}
