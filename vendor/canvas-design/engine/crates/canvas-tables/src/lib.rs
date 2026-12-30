//! Data files as tables for the metrics engine. [`read`] takes a file and what its columns hold, as
//! [`canvas_source::discover`] found it or a person settled it, and gives a [`TableData`].
//!
//! - A number is first rounded to 15 digits, as a sheet shows it. The engine then keeps a column of decimals
//!   exactly, so money adds up to the cent.
//! - A value that does not fit its column is an error in its place, so what is added up from it is an error too.
//!   The notes say which value it was.
//! - A column of dates in which one has a time becomes a column of times.
//!
//! It is a crate of its own so that a canvas can read files without the metrics engine.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use canvas_data::{Datum, Reads};
use canvas_metrics::{
    ColumnData, ColumnLine, First, Holds, Kind, Raw, RawValues, TableData, Values,
};
use canvas_source::{Found, Unread, scan};
use canvas_values::files::{DataColumn, DataType, DateOrder};
use canvas_values::{Date, ErrorCode};

/// A file as a table, and what a person should know about it.
#[derive(Clone, Debug)]
pub struct Loaded {
    pub table: TableData,
    pub notes: Vec<String>,
}

/// How to read a file after what somebody said about its columns.
#[derive(Clone, Debug)]
pub struct Settled {
    pub reads: Reads,
    /// What nobody has settled yet, by the names of the columns. They are text until somebody does.
    pub doubts: Vec<(String, String)>,
    /// Lines of the model that are about no column of the file.
    pub notes: Vec<String>,
}

/// Puts the `column` lines of a model in the place of what the file seemed to hold. `table` is the name that the model
/// gives to the file.
pub fn settle(found: &Found, table: &str, lines: &[ColumnLine]) -> Settled {
    let same = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
    let mut reads = found.reads(&[]);
    let mut settled = Vec::new();
    let mut notes = Vec::new();
    for line in lines.iter().filter(|line| same(&line.field.table, table)) {
        let own = reads.columns.iter_mut().find(|c| same(&c.name, &line.field.field));
        let Some(column) = own else {
            notes.push(format!(
                "The model says what {} holds, and there is no such column.",
                line.field
            ));
            continue;
        };
        column.kind = match line.is {
            Holds::Number => DataType::Number,
            Holds::Text => DataType::Text,
            Holds::Date => DataType::Date,
            Holds::Bool => DataType::Boolean,
        };
        // Without a word about it, the order that the file showed by itself still counts.
        column.order = match line.first {
            Some(First::Day) => Some(DateOrder::Dmy),
            Some(First::Month) => Some(DateOrder::Mdy),
            None => column.order,
        };
        column.decimal = line.comma.then_some(',');
        column.empty.clone_from(&line.empty);
        settled.push(column.name.clone());
    }
    let open = found.columns.iter().filter(|(name, _)| !settled.contains(name));
    let doubts = open.filter_map(|(name, column)| Some((name.clone(), column.doubt.clone()?)));
    Settled { doubts: doubts.collect(), reads, notes }
}

/// Reads all the columns that `from` names. To read fewer, leave them out there.
pub fn read(root: &Path, from: &Reads, name: &str) -> Result<Loaded, Unread> {
    let wanted: Vec<String> = from.columns.iter().map(|c| c.name.clone()).collect();
    let mut table = Building::new(name, &from.columns);
    let notes = scan(root, from, &wanted, &mut |row| {
        table.row(row);
        true
    })?;
    Ok(Loaded { table: table.finish(), notes })
}

/// A table that grows row by row, for whoever has the rows from somewhere else, such as a sheet.
pub struct Building {
    name: String,
    columns: Vec<Growing>,
}

struct Growing {
    name: String,
    cells: Cells,
    blank: Vec<bool>,
    /// The rows with an error, in order.
    bad: Vec<(usize, ErrorCode)>,
}

enum Cells {
    Numbers(Vec<f64>),
    Texts { codes: Vec<u32>, words: Vec<Arc<str>>, known: HashMap<Arc<str>, u32> },
    Bools(Vec<bool>),
    Dates(Vec<Option<Date>>),
}

impl Building {
    pub fn new(name: &str, columns: &[DataColumn]) -> Self {
        let growing = |column: &DataColumn| Growing {
            name: column.name.clone(),
            cells: match column.kind {
                DataType::Number => Cells::Numbers(Vec::new()),
                DataType::Text => {
                    Cells::Texts { codes: Vec::new(), words: Vec::new(), known: HashMap::new() }
                }
                DataType::Boolean => Cells::Bools(Vec::new()),
                DataType::Date => Cells::Dates(Vec::new()),
            },
            blank: Vec::new(),
            bad: Vec::new(),
        };
        Self { name: name.to_string(), columns: columns.iter().map(growing).collect() }
    }

    /// Takes the values of a row, in the order of the columns.
    pub fn row(&mut self, values: &[Datum]) {
        assert_eq!(values.len(), self.columns.len(), "a row has a value for each column");
        for (column, value) in self.columns.iter_mut().zip(values) {
            column.push(value);
        }
    }

    pub fn finish(self) -> TableData {
        let columns = self.columns.into_iter().map(Growing::finish).collect();
        TableData { name: self.name, columns }
    }
}

impl Growing {
    fn push(&mut self, value: &Datum) {
        let mut wrong = match value {
            Datum::Error(error) => Some(*error),
            _ => None,
        };
        match &mut self.cells {
            Cells::Numbers(numbers) => numbers.push(match value {
                Datum::Number(n) if n.is_finite() => fifteen(*n),
                Datum::Blank | Datum::Error(_) => 0.0,
                _ => {
                    wrong = Some(ErrorCode::Value);
                    0.0
                }
            }),
            Cells::Texts { codes, words, known } => codes.push(match value {
                Datum::Text(text) => match known.get(*text) {
                    Some(code) => *code,
                    None => {
                        let word: Arc<str> = Arc::from(*text);
                        words.push(word.clone());
                        known.insert(word, words.len() as u32 - 1);
                        words.len() as u32 - 1
                    }
                },
                Datum::Blank | Datum::Error(_) => u32::MAX,
                _ => {
                    wrong = Some(ErrorCode::Value);
                    u32::MAX
                }
            }),
            Cells::Bools(bools) => bools.push(match value {
                Datum::Bool(b) => *b,
                Datum::Blank | Datum::Error(_) => false,
                _ => {
                    wrong = Some(ErrorCode::Value);
                    false
                }
            }),
            Cells::Dates(dates) => dates.push(match value {
                Datum::Number(n) => {
                    let date = Date::from_serial(*n);
                    if date.is_none() {
                        wrong = Some(ErrorCode::Num);
                    }
                    date
                }
                Datum::Blank | Datum::Error(_) => None,
                _ => {
                    wrong = Some(ErrorCode::Value);
                    None
                }
            }),
        }
        if let Some(error) = wrong {
            self.bad.push((self.blank.len(), error));
        }
        self.blank.push(matches!(value, Datum::Blank));
    }

    fn finish(self) -> ColumnData {
        let Self { name, cells, blank, bad } = self;
        let (kind, values) = match cells {
            Cells::Numbers(mut numbers) => {
                // How the engine is told of an error among numbers.
                bad.iter().for_each(|(row, _)| numbers[*row] = f64::NAN);
                let values = Values::Raw(Raw { values: RawValues::F64(numbers), blank });
                return ColumnData { name, kind: Kind::Number, places: None, values };
            }
            Cells::Texts { codes, words, .. } => (Kind::Text, RawValues::Text(codes, words)),
            Cells::Bools(bools) => (Kind::Bool, RawValues::Bool(bools)),
            Cells::Dates(dates) if dates.iter().flatten().any(|date| date.has_time()) => {
                let seconds = |date: &Option<Date>| {
                    date.map_or(0, |date| ((date.serial() - EPOCH) * 86_400.0).round() as i64)
                };
                (Kind::DateTime, RawValues::I64(dates.iter().map(seconds).collect()))
            }
            Cells::Dates(dates) => {
                let day = |date: &Option<Date>| date.map_or(0, |d| (d.serial() - EPOCH) as i32);
                (Kind::Date, RawValues::I32(dates.iter().map(day).collect()))
            }
        };
        if bad.is_empty() {
            let values = Values::Raw(Raw { values, blank });
            return ColumnData { name, kind, places: None, values };
        }
        // Only the other way to hand over a column has errors for these.
        let mut json = json(&values, &blank);
        for (row, error) in bad {
            json[row] = serde_json::json!({ "error": error.as_str() });
        }
        ColumnData { name, kind, places: None, values: Values::Json(json) }
    }
}

/// The day that the engine counts from, 1970-01-01, as a sheet counts days.
const EPOCH: f64 = 25_569.0;

/// A number as a sheet shows it, with 15 digits at most, so that 0.1 + 0.2 is 0.3.
fn fifteen(n: f64) -> f64 {
    // Most numbers have few decimals. When whole digits divided by ten to a power give the very same number,
    // it is what those digits stand for already.
    for unit in [1.0, 100.0, 10_000.0] {
        let digits = (n * unit).round();
        if digits.abs() < 1e15 && digits / unit == n {
            return n;
        }
    }
    format!("{n:.14e}").parse().unwrap_or(n)
}

/// Values as the engine takes them in JSON.
fn json(values: &RawValues, blank: &[bool]) -> Vec<serde_json::Value> {
    let written = |days: f64| Date::from_serial(days + EPOCH).map(|date| date.to_string());
    let one = |row: usize| match values {
        RawValues::Text(codes, words) => words.get(codes[row] as usize).map(|t| t.as_ref()).into(),
        RawValues::Bool(bools) => bools[row].into(),
        RawValues::I32(days) => written(days[row].into()).into(),
        RawValues::I64(seconds) => written(seconds[row] as f64 / 86_400.0).into(),
        RawValues::F64(numbers) => numbers[row].into(),
    };
    let each = blank.iter().enumerate();
    each.map(|(row, blank)| if *blank { serde_json::Value::Null } else { one(row) }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_have_fifteen_digits() {
        assert_eq!(fifteen(0.1 + 0.2), 0.3);
        assert_eq!(fifteen(-1.1 * 1.1), -1.21);
        assert_eq!(fifteen(1.0 / 3.0), 0.333_333_333_333_333);
        assert_eq!(fifteen(123_456_789_012_345_678.0), 123_456_789_012_346_000.0);
        for same in [0.0, 19.99, -7.0, 1e-9, 0.125, 1e300, 999_999_999_999_999.0] {
            assert_eq!(fifteen(same), same);
        }
    }
}
