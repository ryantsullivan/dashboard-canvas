//! The sentence of a widget: `Show Against target by Month as bars above and below for all shops`.
//!
//! Dragging, menus and Claude all change this one line, so there is one place that says what a widget shows.
//! `docs/SENTENCE.md` has its words. Here it is read, written, changed one part at a time, and turned into the
//! question that the metrics engine answers. The same code runs in the engine, in the page and in the HTML file.
//!
//! - [`Names`] is what a sentence can speak of: the metrics of the model, and the fields of its tables.
//! - [`read`] gives a [`Sentence`], and [`write`] the text of one, in pieces for a toolbar. The text has the words that
//!   people see, and the parts have the names of the model. So when a metric gets another label, read with the old
//!   names and write with the new ones.
//! - [`problems`] says what is wrong with a sentence that can be read, such as a metric that is gone.
//! - [`change`] does one [`Change`] and leaves the rest alone, but for what cannot stay.
//! - [`draw`] gives the question, and how the answer is to be drawn. It gives none while there is a problem.
//!
//! ```
//! use canvas_metrics::{Kind, Model};
//! use dash_sentence::{Change, Names, change, read, text};
//!
//! let model = Model::read("revenue = SUM(Sales[Revenue]) \"Revenue\" currency")?;
//! let names = Names::new(&model).with("Sales", &[("Shop", Kind::Text), ("Revenue", Kind::Decimal)]);
//!
//! let number = read("show revenue as a big number", &names)?;
//! assert_eq!(text(&number, &names)?, "Show Revenue as a big number");
//!
//! // Somebody drops Month on it.
//! let drop: Change = serde_json::from_str(r#"{ "add_group": { "field": "Calendar[Month]" } }"#).unwrap();
//! let changed = change(&number, &drop, &names)?;
//! assert_eq!(text(&changed.sentence, &names)?, "Show Revenue by Month as lines");
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```

mod change;
mod chart;
mod draw;
mod how;
mod names;
mod problem;
mod read;
mod said;
mod sentence;
mod value;
pub mod wire;
mod write;

pub use change::{Change, Changed, change};
pub use chart::{CHARTS, Chart, Picture, Role, by_rule, chart, pictures};
pub use draw::{Column, Drawing, draw, title};
pub use how::{How, Per, Take};
pub use names::{FieldInfo, Listed, ListedField, ListedMetric, MetricInfo, Names};
pub use problem::{Code, Part, Problem, Result, problems};
pub use read::read;
pub use said::{Ranked, Said, braces, ranked, said};
pub use sentence::*;
pub use value::Value;
pub use write::{Piece, text, write};
