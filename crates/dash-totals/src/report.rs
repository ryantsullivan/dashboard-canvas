//! What somebody should see before the file is saved.

use serde::Serialize;

use crate::personal::Personal;

/// Above this many bytes, a file is hard to send.
pub const LARGE: usize = 10_000_000;

#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub pages: Vec<PageReport>,
    /// The tables whose rows go into the file.
    pub rows: Vec<RowsReport>,
    /// What all of the data adds to the file.
    pub bytes: usize,
    /// It adds more than about 10 MB. Fewer columns or a shorter period help.
    pub large: bool,
    /// What to point out, the most important first. Each is a whole sentence.
    pub warnings: Vec<Warning>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct PageReport {
    pub id: String,
    pub tables: Vec<TableReport>,
    pub widgets: Vec<WidgetReport>,
    pub bytes: usize,
}

/// A table of totals, or the names that a page looks up.
#[derive(Clone, Debug, Default, Serialize)]
pub struct TableReport {
    pub table: String,
    /// How many totals there are, and how many rows of the source they stand for.
    pub totals: usize,
    pub rows: usize,
    /// It has only names, such as those of the shops, and no numbers.
    pub names_only: bool,
    pub columns: Vec<ColumnReport>,
    /// How many totals stand for fewer than five rows.
    pub small: usize,
    /// Every total is a single row, so the file says as much as the rows would in these columns.
    pub as_rows: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct ColumnReport {
    pub name: String,
    pub is: Column,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub personal: Option<Personal>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Column {
    /// The values of the source, each once for every total.
    Values,
    /// Only whether a condition holds.
    Condition,
    /// Something that was added up.
    Total,
}

/// A widget that the file cannot show as the canvas does.
#[derive(Clone, Debug, Default, Serialize)]
pub struct WidgetReport {
    pub id: String,
    /// It has a median, or something else that needs every row, so this many answers of it are saved.
    pub answers: usize,
    /// How many numbers in these stand for fewer than five rows. One can count more than once.
    pub small: usize,
    /// The fields that it cannot follow in the file.
    pub not: Vec<String>,
    /// It has no numbers in the canvas either, and this is why.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct RowsReport {
    pub table: String,
    pub rows: usize,
    pub columns: Vec<ColumnSize>,
    /// What these rows add to the file, together.
    pub bytes: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct ColumnSize {
    pub name: String,
    /// What this column alone adds to the file.
    pub bytes: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub personal: Option<Personal>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Warning {
    pub code: WarningCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub widget: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<String>,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WarningCode {
    /// A column that looks personal is in the file.
    Personal,
    /// Every total is a single row.
    AsRows,
    /// Totals that stand for fewer than five rows.
    Small,
    /// A widget cannot follow something in the file.
    CannotFollow,
    Large,
}
