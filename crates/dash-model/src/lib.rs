//! What a dashboard's files hold, with no I/O, so that the engine, the page and the HTML file can share it.
//! `docs/FORMAT.md` has the format.
//!
//! A dashboard is a set of [`Parts`], one for each file, and a part is a flat list of fields. What is inside
//! `chart` and `look` counts as fields of its own (`chart.axis.max`), so that two people who change different
//! ones both keep theirs. No chart kind and no setting is named in here: the shared chart code has those.

mod check;
mod merge;
mod parts;
mod place;
mod suggest;
mod text;

pub use check::problems;
pub use merge::{Edit, Merged, apply, diff, merge};
pub use parts::{
    Fields, KINDS, Part, Parts, content, flatten, is_id, plain, split, spread, unflatten,
};
pub use place::Place;
pub use suggest::{Refused, Settled, Standing, changes, settle, standing};
pub use text::file_text;

/// The part that `dashboard.json` is.
pub const MAIN: &str = "dashboard";
/// Not final before the first release: see `docs/FORMAT.md`.
pub const FORMAT: &str = "dashboard.v0";
