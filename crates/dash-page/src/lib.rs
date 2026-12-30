//! The sentence of a widget and the metrics engine, as one WebAssembly module for the page.
//!
//! One [`Session`] holds one model with its tables. The sentences take their names from what the metrics engine
//! has, so the page gives the model and the tables once, and the two can never speak of different columns.
//!
//! On `wasm32-unknown-unknown` the crate also has the functions that `js/index.ts` calls. They are those of
//! `canvas-metrics-wasm` in canvas-design, and `sentence` beside them.

mod session;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use session::Session;
