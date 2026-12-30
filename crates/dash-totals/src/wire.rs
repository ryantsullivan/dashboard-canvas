//! The JSON that the page of the file speaks. It is that of [`canvas_metrics::wire`] for what a reader can do, so that
//! `clicks/` and the widgets cannot tell the two apart.
//!
//! | `op`       | Request                     | Answer                                                   |
//! | ---------- | --------------------------- | -------------------------------------------------------- |
//! | `ask`      | `question`                  | an answer                                                |
//! | `describe` | `metric`: a name, or a line | what it is made of, and what can divide it in this file  |
//! | `dates`    |                             | the date that each table goes by, where the file has it  |
//! | `behind`   | `behind`                    | the rows that a number was added up from, if they are in |
//! | `seek`     | `question`, `input`, `goal` | the value of an input that reaches a goal                |
//! | `rows`     |                             | the tables whose rows are in the file                    |

use canvas_metrics::{Behind, Code, Problem, Question, Result, Seek, from_json};
use serde::Deserialize;
use serde_json::{Value as Json, json};

use crate::Totals;

/// Plain fields, as an enum by `op` makes the module larger.
#[derive(Deserialize)]
struct Request {
    op: String,
    question: Option<Question>,
    metric: Option<String>,
    behind: Option<Behind>,
    input: Option<String>,
    goal: Option<f64>,
}

impl Totals {
    /// Answers one request with `{ "ok": … }` or `{ "error": … }`.
    pub fn answer(&mut self, request: &str) -> String {
        match self.run(request) {
            Ok(ok) => json!({ "ok": ok }).to_string(),
            Err(problem) => json!({ "error": problem }).to_string(),
        }
    }

    fn run(&mut self, request: &str) -> Result<Json> {
        let request: Request = from_json(request).map_err(|e| {
            Problem::new(Code::Unsupported, format!("The request cannot be read: {e}."))
        })?;
        if let ("seek", Some(question), Some(input), Some(goal)) =
            (&request.op[..], &request.question, &request.input, request.goal)
        {
            let seek = Seek { question: question.clone(), input: input.clone(), goal };
            return Ok(json!(self.seek(&seek)?));
        }
        Ok(match (&request.op[..], request.question, request.metric, request.behind) {
            ("ask", Some(question), ..) => self.ask(&question)?,
            ("describe", _, Some(metric), _) => self.describe(&metric)?,
            ("behind", .., Some(behind)) => json!(self.behind(&behind)?),
            ("dates", ..) => json!(self.dates()),
            ("rows", ..) => json!(self.tables_with_rows()),
            _ => {
                let message = "This file cannot do that. It has only the totals of its pages.";
                return Err(Problem::new(Code::Unsupported, message));
            }
        })
    }
}
