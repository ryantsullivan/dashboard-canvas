//! Tables of live workbooks. A workbook of sheet-canvas publishes a range as values in `publish/<name>.json`, in the
//! format `sheet-range.v1`, so that others read its numbers without calculating them. `shops.sheet!sales` is one.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use canvas_data::{Datum, Reading};
use canvas_model::canvas_metrics::{
    ColumnData, ColumnLine, First, Holds, Kind, Raw, RawValues, TableData, Values, parse_day,
};
use canvas_tables::Building;
use canvas_values::files::{DataColumn, DataType, DateOrder};
use canvas_values::{Date, ErrorCode};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::data::Read;

pub const ENDING: &str = ".sheet";
const FORMAT: &str = "sheet-range.v1";

#[derive(Deserialize)]
struct Range {
    #[serde(default)]
    format: String,
    columns: Vec<Column>,
    rows: Vec<Vec<Value>>,
}

#[derive(Deserialize)]
struct Column {
    name: String,
    #[serde(rename = "type")]
    of: String,
}

/// The file with the values of a published range. People write `Sales by month` for `sales-by-month`.
pub fn file_of(path: &str, part: &str) -> String {
    let words: Vec<String> = part
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect();
    format!("{path}/publish/{}.json", words.join("-"))
}

/// The names of the ranges that a workbook has published.
pub fn published(root: &Path, path: &str) -> Vec<String> {
    let all = std::fs::read_dir(root.join(path).join("publish")).into_iter().flatten().flatten();
    let mut names: Vec<String> = all
        .filter_map(|entry| Some(entry.file_name().to_str()?.strip_suffix(".json")?.to_string()))
        .filter(|name| dash_model::is_id(name))
        .collect();
    names.sort();
    names
}

/// Reads one. The workbook knows what its columns hold, unless one of `lines` says otherwise. The error says why not,
/// without the name of the file.
pub fn read(
    root: &Path,
    path: &str,
    part: Option<&str>,
    name: &str,
    lines: &[ColumnLine],
) -> Result<Read, String> {
    let all = || match &published(root, path)[..] {
        [] => {
            "it has published nothing yet. Ask the AI to publish the range in that workbook".into()
        }
        names => format!("its published ranges are {}", names.join(", ")),
    };
    let part = part.ok_or_else(|| format!("say which range, such as `{path}!sales`: {}", all()))?;
    let at = file_of(path, part);
    if !root.join(&at).exists() {
        return Err(format!("it has no published range `{part}`: {}", all()));
    }
    // Links are followed only inside the project.
    let file = canvas_source::locate(root, &at).map_err(|err| err.why)?;
    let text = std::fs::read_to_string(file).map_err(|err| err.to_string())?;
    let range: Range = serde_json::from_str(&text)
        .map_err(|_| format!("the published range `{part}` cannot be read"))?;
    if range.format != FORMAT {
        return Err(format!("the published range `{part}` is of a newer version"));
    }
    if range.rows.iter().any(|row| row.len() != range.columns.len()) {
        return Err(format!("the published range `{part}` has rows of different lengths"));
    }
    let same = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
    let lines: Vec<&ColumnLine> =
        lines.iter().filter(|line| same(&line.field.table, name)).collect();
    let gone = |line: &&&ColumnLine| {
        !range.columns.iter().any(|column| same(&column.name, &line.field.field))
    };
    let notes = lines.iter().filter(gone).map(|line| {
        format!("The model says what {} holds, and there is no such column.", line.field)
    });
    let notes = notes.collect();
    let mut doubts = Vec::new();
    let columns = range.columns.iter().enumerate().map(|(at, column)| {
        let cells: Vec<&Value> = range.rows.iter().map(|row| &row[at]).collect();
        if let Some(line) = lines.iter().find(|line| same(&line.field.field, &column.name)) {
            return said(&column.name, &cells, line);
        }
        if column.of == "mixed" {
            let why = "it has numbers and texts; list the texts that mean nothing in `empty`, or keep it as text";
            doubts.push((column.name.clone(), why.to_string()));
        }
        let (kind, values) = values(&column.of, &cells);
        ColumnData { name: column.name.clone(), kind, places: None, values }
    });
    let table = TableData { name: name.into(), columns: columns.collect() };
    Ok(Read { table, doubts, notes })
}

/// A column that somebody said something of: its texts are read like those of a file, and what does not fit is an error.
fn said(name: &str, cells: &[&Value], line: &ColumnLine) -> ColumnData {
    let kind = match line.is {
        Holds::Number => DataType::Number,
        Holds::Text => DataType::Text,
        Holds::Date => DataType::Date,
        Holds::Bool => DataType::Boolean,
    };
    let order = line.first.map(|first| match first {
        First::Day => DateOrder::Dmy,
        First::Month => DateOrder::Mdy,
    });
    let reading = Reading { kind, order, decimal: if line.comma { ',' } else { '.' } };
    let column = DataColumn {
        name: name.into(),
        from: None,
        kind,
        order,
        decimal: line.comma.then_some(','),
        empty: line.empty.clone(),
        format: None,
        other: Default::default(),
    };
    let mut out = Building::new(name, &[column]);
    for cell in cells {
        let as_text = matches!(kind, DataType::Text).then(|| text(cell));
        out.row(&[match (cell, &as_text) {
            (Value::Null, _) => Datum::Blank,
            (cell, _) if is_error(cell) => Datum::Error(ErrorCode::Value),
            (_, Some(text)) => reading.read(text, &line.empty),
            (Value::String(text), _) => reading.read(text, &line.empty),
            (Value::Bool(yes), _) => Datum::Bool(*yes),
            (Value::Number(n), _) if kind == DataType::Number => {
                n.as_f64().map_or(Datum::Error(ErrorCode::Value), Datum::Number)
            }
            (cell, _) => cell["date"]
                .as_str()
                .filter(|_| kind == DataType::Date)
                .and_then(|date| canvas_data::text::date(date, None))
                .map_or(Datum::Error(ErrorCode::Value), |date: Date| Datum::Number(date.serial())),
        }]);
    }
    out.finish().columns.remove(0)
}

fn text(cell: &Value) -> String {
    match cell {
        Value::String(text) => text.clone(),
        Value::Bool(yes) => if *yes { "TRUE" } else { "FALSE" }.into(),
        cell => cell["date"].as_str().map_or_else(|| cell.to_string(), String::from),
    }
}

fn is_error(cell: &Value) -> bool {
    cell.get("error").is_some()
}

/// The values of a column as the metrics engine has them. An error stays one.
fn values(of: &str, cells: &[&Value]) -> (Kind, Values) {
    let blank: Vec<bool> = cells.iter().map(|cell| cell.is_null()).collect();
    let raw = |values| Values::Raw(Raw { values, blank: blank.clone() });
    let fits = |is: &dyn Fn(&Value) -> bool| cells.iter().all(|c| c.is_null() || is(c));
    let day =
        |cell: &Value| cell["date"].as_str().and_then(|text| text.get(..10)).and_then(parse_day);
    if of == "number" && fits(&|cell| cell.is_number() || is_error(cell)) {
        let number = |cell: &&Value| match cell.as_f64() {
            Some(n) => n,
            None if cell.is_null() => 0.0,
            // How the metrics engine is told of an error among numbers.
            None => f64::NAN,
        };
        return (Kind::Number, raw(RawValues::F64(cells.iter().map(number).collect())));
    }
    if of == "date" && fits(&|cell| day(cell).is_some() || is_error(cell)) {
        let is_time = cells.iter().any(|cell| cell["date"].as_str().is_some_and(|d| d.len() > 10));
        let has_errors = cells.iter().any(|cell| is_error(cell));
        if !is_time && !has_errors {
            let days = cells.iter().map(|cell| day(cell).unwrap_or_default()).collect();
            return (Kind::Date, raw(RawValues::I32(days)));
        }
        let text = |cell: &&Value| match cell["date"].as_str() {
            Some(date) if is_time && date.len() == 10 => format!("{date}T00:00:00").into(),
            Some(date) => date.into(),
            None => wrong(cell),
        };
        let kind = if is_time { Kind::DateTime } else { Kind::Date };
        return (kind, Values::Json(cells.iter().map(text).collect()));
    }
    if of == "boolean" && fits(&Value::is_boolean) {
        let all = cells.iter().map(|cell| cell.as_bool().unwrap_or_default()).collect();
        return (Kind::Bool, raw(RawValues::Bool(all)));
    }
    if cells.iter().any(|cell| is_error(cell)) {
        let all = cells.iter().map(|cell| match cell {
            cell if cell.is_null() || is_error(cell) => wrong(cell),
            cell => text(cell).into(),
        });
        return (Kind::Text, Values::Json(all.collect()));
    }
    let (mut words, mut codes): (Vec<Arc<str>>, Vec<u32>) = (Vec::new(), Vec::new());
    let mut known: HashMap<String, u32> = HashMap::new();
    for cell in cells {
        // The code of a blank is never looked at.
        let own = if cell.is_null() { String::new() } else { text(cell) };
        let code = *known.entry(own).or_insert_with_key(|own| {
            words.push(own.as_str().into());
            words.len() as u32 - 1
        });
        codes.push(code);
    }
    (Kind::Text, raw(RawValues::Text(codes, words)))
}

/// A blank, or an error as the metrics engine knows it.
fn wrong(cell: &Value) -> Value {
    if cell.is_null() { Value::Null } else { json!({ "error": "bad_value" }) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(columns: Value, rows: Value) -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("shops.sheet/publish");
        std::fs::create_dir_all(&folder).unwrap();
        let range =
            json!({ "format": FORMAT, "name": "sales-by-day", "columns": columns, "rows": rows });
        std::fs::write(folder.join("sales-by-day.json"), range.to_string()).unwrap();
        root
    }

    #[test]
    fn a_published_range_is_a_table() {
        let columns = json!([
            { "name": "Day", "type": "date" }, { "name": "Shop", "type": "text" },
            { "name": "Sold", "type": "number", "format": "#,##0" }, { "name": "Code", "type": "mixed" }
        ]);
        let rows = json!([
            [{ "date": "2026-05-01" }, "Harbor", 120, 7],
            [{ "date": "2026-05-02" }, null, { "error": "#N/A" }, "x"],
        ]);
        let root = sheet(columns, rows);
        let read = read(root.path(), "shops.sheet", Some("Sales by day"), "Sales", &[]).unwrap();
        let kinds: Vec<Kind> = read.table.columns.iter().map(|one| one.kind).collect();
        assert_eq!(kinds, [Kind::Date, Kind::Text, Kind::Number, Kind::Text]);
        assert_eq!(read.doubts.len(), 1);
        let Values::Raw(Raw { values: RawValues::F64(sold), .. }) = &read.table.columns[2].values
        else {
            panic!()
        };
        assert!(sold[0] == 120.0 && sold[1].is_nan());
    }

    #[test]
    fn a_line_of_the_model_says_what_a_column_holds() {
        let columns = json!([
            { "name": "Placed", "type": "text" }, { "name": "Paid", "type": "mixed" },
            { "name": "Code", "type": "mixed" }
        ]);
        let rows = json!([
            ["03/04/2027", 1.5, 7], ["05/04/2027", "2,25", "x"], ["later", "n/a", null],
            [{ "date": "2027-04-06" }, { "error": "#N/A" }, true]
        ]);
        let root = sheet(columns, rows);
        let lines = "column Sales[placed] is date, day first\n\
                     column Sales[Paid] is number, decimal comma, empty \"n/a\"\n\
                     column Sales[Code] is text\ncolumn Sales[Gone] is text\ncolumn Other[Code] is number";
        let lines = canvas_model::canvas_metrics::Model::read(lines).unwrap().columns;
        let read = read(root.path(), "shops.sheet", Some("sales-by-day"), "Sales", &lines).unwrap();
        assert!(read.doubts.is_empty() && read.notes.len() == 1, "{:?}", read.notes);
        let kinds: Vec<Kind> = read.table.columns.iter().map(|one| one.kind).collect();
        assert_eq!(kinds, [Kind::Date, Kind::Number, Kind::Text]);
        let bad = json!({ "error": "#VALUE!" });
        assert_eq!(
            json!(read.table.columns[0].values),
            json!(["2027-04-03", "2027-04-05", bad, "2027-04-06"])
        );
        let Values::Raw(Raw { values: RawValues::F64(paid), blank }) =
            &read.table.columns[1].values
        else {
            panic!()
        };
        assert!(paid[..2] == [1.5, 2.25] && blank[2] && paid[3].is_nan());
        let Values::Raw(Raw { values: RawValues::Text(_, words), .. }) =
            &read.table.columns[2].values
        else {
            panic!()
        };
        assert_eq!(words.iter().map(|word| &**word).collect::<Vec<_>>(), ["7", "x", "TRUE"]);
    }

    #[test]
    fn what_is_not_published_says_what_is() {
        let root = sheet(json!([{ "name": "A", "type": "number" }]), json!([[1]]));
        let says = |part| read(root.path(), "shops.sheet", part, "T", &[]).err().unwrap();
        assert!(says(Some("stock")).contains("sales-by-day"));
        assert!(says(None).contains("say which range"));
        assert!(says(Some("../../x")).contains("no published range"));
    }
}
