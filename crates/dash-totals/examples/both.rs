//! The engine with all rows beside the totals of the file, for `tests/clicks.test.ts`, which asks both the same.
//!
//! A request goes into a buffer from `alloc`. The answer comes as its place and its length in one number, and stays
//! there until the next one.

use std::cell::RefCell;
use std::collections::HashMap;

use canvas_metrics::wire::Session;
use dash_totals::{Dashboard, Totals, keep};
use serde_json::{Value, json};

#[derive(Default)]
struct Both {
    rows: Session,
    pages: HashMap<String, Totals>,
}

thread_local! {
    static BOTH: RefCell<Both> = RefCell::default();
    static BUFFER: RefCell<Vec<u8>> = RefCell::default();
}

impl Both {
    fn open(&mut self, dashboard: Value) -> Result<Value, canvas_metrics::Problem> {
        let dashboard: Dashboard = serde_json::from_value(dashboard).expect("a dashboard");
        self.rows = Session::default();
        self.rows.engine.set_model(dashboard.model.clone())?;
        for table in &dashboard.tables {
            self.rows.engine.set_table(table.clone())?;
        }
        let kept = keep(&dashboard)?;
        self.pages.clear();
        for page in &kept.pages {
            self.pages.insert(page.id.clone(), page.open(&kept.rows)?);
        }
        Ok(json!(kept.report))
    }

    fn answer(&mut self, request: &str) -> String {
        let mut request: Value = serde_json::from_str(request).expect("a request");
        if let Some(dashboard) = request.get_mut("open") {
            return match self.open(dashboard.take()) {
                Ok(ok) => json!({ "ok": ok }).to_string(),
                Err(error) => json!({ "error": error }).to_string(),
            };
        }
        let of = request["page"].as_str().map(str::to_string);
        let request = request["request"].to_string();
        match of {
            Some(page) => self.pages.get_mut(&page).expect("the page").answer(&request),
            None => self.rows.answer(&request),
        }
    }
}

/// A buffer of `len` bytes for the next request.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|buffer| {
        *buffer = vec![0; len];
        buffer.as_mut_ptr()
    })
}

/// Answers the request in the buffer.
#[unsafe(no_mangle)]
pub extern "C" fn call() -> u64 {
    BUFFER.with_borrow_mut(|buffer| {
        let request = String::from_utf8_lossy(buffer).into_owned();
        *buffer = BOTH.with_borrow_mut(|both| both.answer(&request)).into_bytes();
        ((buffer.as_ptr() as usize as u64) << 32) | buffer.len() as u64
    })
}
