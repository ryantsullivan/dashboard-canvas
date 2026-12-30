//! What the HTML file of a dashboard keeps in place of rows.
//!
//! Whoever has the file can read everything in it, so it has only the totals that its pages need: enough for every
//! filter, every click and every bar that opens, and nothing beyond. [`keep`] makes them and says what somebody should
//! know before saving. [`Totals`] answers in the file what the metrics engine answers in the canvas, with the same
//! numbers, and refuses what it cannot know. `README.md` says how both are connected.
//!
//! ```
//! use dash_totals::{Dashboard, keep};
//!
//! let dashboard: Dashboard = serde_json::from_value(serde_json::json!({
//!     "model": { "metrics": [{ "name": "revenue",
//!         "is": { "aggregate": { "what": "sum", "of": { "field": "Sales[Revenue]" } } } }] },
//!     "tables": [{ "name": "Sales", "columns": [
//!         { "name": "Shop", "kind": "text", "values": ["Old Mill", "Harbor", "Harbor"] },
//!         { "name": "Customer", "kind": "text", "values": ["Dana", "Lee", "Kim"] },
//!         { "name": "Revenue", "kind": "number", "values": [10, 20, 12] }
//!     ] }],
//!     "pages": [{ "id": "shops", "askers": [
//!         { "id": "by-shop", "question": { "metrics": ["revenue"], "by": ["Sales[Shop]"] } }
//!     ] }]
//! })).unwrap();
//! let mut kept = keep(&dashboard)?;
//! let table = &kept.report.pages[0].tables[0];
//! assert_eq!((table.totals, table.rows), (2, 3)); // No customer is in the file.
//! let page = &mut kept.pages[0].open(&[])?;
//! let answer = page.ask(&dashboard.pages[0].askers[0].question)?;
//! assert_eq!(answer["rows"], serde_json::json!([["Harbor", 32], ["Old Mill", 10]]));
//! # Ok::<(), canvas_metrics::Problem>(())
//! ```

// The page in the file only reads, and is built without what makes the totals.
#![cfg_attr(not(feature = "pack"), allow(dead_code, unused_imports))]

mod answers;
mod ask;
mod book;
mod bytes;
#[cfg(feature = "pack")]
mod keep;
mod needs;
mod personal;
mod ranges;
mod report;
mod shape;
mod shrink;
mod totals;
mod walk;
#[cfg(all(target_arch = "wasm32", not(feature = "pack")))]
mod wasm;
pub mod wire;
mod worked;

pub use ask::*;
pub use canvas_metrics;
#[cfg(feature = "pack")]
pub use keep::{Kept, KeptPage, KeptRows, keep, offer};
pub use personal::{Personal, personal};
pub use report::*;
pub use totals::{Detail, Totals};
