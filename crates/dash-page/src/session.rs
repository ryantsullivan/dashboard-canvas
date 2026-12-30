use canvas_metrics::Kind;
use dash_sentence::Names;
use serde::Deserialize;

/// One model with its tables, asked in JSON.
#[derive(Default)]
pub struct Session {
    metrics: canvas_metrics::wire::Session,
    sentences: dash_sentence::wire::Session,
    /// The columns of each table in the metrics engine.
    tables: Vec<Table>,
}

/// A table without its values, which are passed over.
#[derive(Deserialize)]
struct Table {
    name: String,
    columns: Vec<Column>,
}

#[derive(Deserialize)]
struct Column {
    name: String,
    kind: Kind,
}

/// What a request to the metrics engine says of names. Plain fields, as an enum by `op` makes the module 20 KB larger.
#[derive(Deserialize)]
struct Request<'a> {
    op: &'a str,
    table: Option<Table>,
    name: Option<String>,
}

impl Session {
    /// Answer one request to the metrics engine: see [`canvas_metrics::wire`].
    pub fn metrics(&mut self, request: &str) -> String {
        let answer = self.metrics.answer(request);
        if is_ok(&answer) {
            match serde_json::from_str(request) {
                Ok(Request { op: "model", .. }) => self.name(),
                Ok(Request { op: "table", table: Some(table), .. }) => self.put(table),
                Ok(Request { op: "drop", name: Some(name), .. }) => {
                    self.tables.retain(|table| !same(&table.name, &name));
                    self.name();
                }
                _ => {}
            }
        }
        answer
    }

    /// Take a large table as bytes: see [`canvas_metrics::wire::Session::load`].
    pub fn load(&mut self, bytes: &[u8]) -> String {
        let answer = self.metrics.load(bytes);
        if is_ok(&answer)
            && let Some(table) = head(bytes)
        {
            self.put(table);
        }
        answer
    }

    /// Answer one request about a sentence: see [`dash_sentence::wire`]. Its `names` is not needed here.
    pub fn sentence(&mut self, request: &str) -> String {
        self.sentences.answer(request)
    }

    fn put(&mut self, table: Table) {
        match self.tables.iter_mut().find(|other| same(&other.name, &table.name)) {
            Some(other) => *other = table,
            None => self.tables.push(table),
        }
        self.name();
    }

    fn name(&mut self) {
        let tables = self.tables.iter().map(|table| {
            let columns = table.columns.iter().map(|c| (c.name.as_str(), c.kind)).collect();
            (table.name.as_str(), columns)
        });
        self.sentences.names = Names::of(self.metrics.engine.model(), tables);
    }
}

/// What stands before the values in the bytes of a table.
fn head(bytes: &[u8]) -> Option<Table> {
    let (length, rest) = bytes.split_first_chunk::<4>()?;
    let head = rest.get(..u32::from_le_bytes(*length) as usize)?;
    // As text, like the requests: reading from bytes would put a second reader of JSON into the module.
    serde_json::from_str(std::str::from_utf8(head).ok()?).ok()
}

/// A refused request leaves the metrics engine as it was, and so the names.
fn is_ok(answer: &str) -> bool {
    answer.starts_with("{\"ok\"")
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}
