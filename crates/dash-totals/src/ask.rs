//! What a page says of itself: its questions, its filters, and how its fields hang together.

use canvas_metrics::{FieldName, Filter, Model, Question, TableData, Unit};
use serde::{Deserialize, Serialize};

/// A dashboard that is about to become a file.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Dashboard {
    /// The lines that numbers come from.
    pub model: Model,
    /// What bars open into, from broad to fine: `levels` of the model file.
    pub levels: Vec<Vec<FieldName>>,
    pub tables: Vec<TableData>,
    pub pages: Vec<Page>,
    /// The rows that the person ticked. There are none unless they did.
    pub rows: Vec<Ticked>,
}

/// One page. What is picked on it narrows the widgets of this page and of no other.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Page {
    pub id: String,
    pub askers: Vec<Asker>,
    pub filters: Vec<Held>,
}

/// Something on the page that asks a question, as `clicks/` has it.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Asker {
    pub id: String,
    pub question: Question,
    /// It does not follow what is picked on others.
    pub ignores: bool,
    /// Fields whose filters and picks it does not follow. [`CLICKS`] stands for all that is picked in other widgets.
    pub leaves: Vec<String>,
    /// Nothing in it can be picked, such as a number, or the choices of a filter.
    pub still: bool,
}

/// Among the fields that an asker leaves out, as in `clicks/`.
pub(crate) const CLICKS: &str = "clicks";

/// A filter on the page.
#[derive(Clone, Debug, Deserialize)]
pub struct Held {
    pub field: FieldName,
    #[serde(default)]
    pub each: Option<Unit>,
    /// It takes a stretch or some letters, and not values from a list.
    #[serde(default)]
    pub free: bool,
    /// What it holds when the page opens, as it goes into a question.
    #[serde(default)]
    pub start: Option<Filter>,
}

/// A table whose rows go into the file.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Ticked {
    pub table: String,
    /// Its own columns, and those of the tables that it is linked to.
    pub columns: Vec<FieldName>,
}

/// A field, and for a date how long its periods are.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct Level {
    pub field: FieldName,
    pub each: Option<Unit>,
}
