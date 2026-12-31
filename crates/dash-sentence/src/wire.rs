//! The JSON that a page speaks to the WebAssembly build, in the form of `canvas_metrics::wire`: a request is
//! `{ "op": …, … }`, and the answer `{ "ok": … }` or `{ "error": … }` with a [`Problem`].
//!
//! | `op`       | Request                                        | Answer                                         |
//! | ---------- | ---------------------------------------------- | ---------------------------------------------- |
//! | `names`    | `model`: its lines; `tables`: name and columns | `null`                                         |
//! | `read`     | `text`                                         | [`View`]                                       |
//! | `write`    | `sentence`                                     | [`View`]                                       |
//! | `change`   | `text`, `change`                               | [`View`], with `also`                          |
//! | `pictures` | `text`                                         | the charts to pick from: [`Picture`]s          |
//! | `draw`     | `text`                                         | the question and what to draw: [`Drawing`]     |
//! | `said`     | `text`: what stands in braces within words     | what to ask for it: [`Said`]                   |
//! | `list`     |                                                | what a sentence can speak of: [`Listed`]       |

use std::fmt::Display;

use canvas_metrics::{Kind, Model, from_json};
use serde::{Deserialize, Serialize};

use crate::{
    Change, Code, Names, Piece, Problem, Result, Sentence, change, draw, pictures, problems, read,
    said, title, write,
};
#[allow(unused_imports)] // Named in the documentation above.
use crate::{Drawing, Listed, Picture, Said};

/// Plain fields, as an enum by `op` makes the module of the page larger.
#[derive(Deserialize)]
struct Request {
    op: String,
    text: Option<String>,
    sentence: Option<Sentence>,
    change: Option<Change>,
    model: Option<String>,
    tables: Option<Vec<Table>>,
}

/// A part that this request needs.
fn part<T>(name: &str, part: Option<T>) -> Result<T> {
    part.ok_or_else(|| unreadable(format_args!("missing field `{name}`")))
}

fn unreadable(why: impl Display) -> Problem {
    Problem::new(Code::Syntax, format!("The request cannot be read: {why}."))
}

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

/// A sentence with all that a toolbar shows of it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct View {
    pub text: String,
    pub pieces: Vec<Piece>,
    pub sentence: Sentence,
    pub title: String,
    pub problems: Vec<Problem>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<String>,
}

/// One model with its names, spoken to in JSON.
#[derive(Default)]
pub struct Session {
    pub names: Names,
}

impl Session {
    /// Answer one request.
    pub fn answer(&mut self, request: &str) -> String {
        match from_json(request).map_err(unreadable).and_then(|request| self.run(request)) {
            Ok(ok) => format!("{{\"ok\":{ok}}}"),
            // A problem is a word and a text, so it can always be written.
            Err(problem) => format!("{{\"error\":{}}}", json(&problem).unwrap_or_default()),
        }
    }

    fn view(&self, sentence: &Sentence, also: Vec<String>) -> Result<String> {
        let pieces = write(sentence, &self.names)?;
        let text: String = pieces.iter().map(|piece| piece.text.as_str()).collect();
        let sentence = read(&text, &self.names)?;
        let problems = problems(&sentence, &self.names);
        let title = title(&sentence, &self.names);
        json(&View { text, pieces, title, problems, sentence, also })
    }

    fn run(&mut self, request: Request) -> Result<String> {
        let Request { op, text, sentence, change: wanted, model, tables } = request;
        match &*op {
            "names" => {
                let model = Model::read(&part("model", model)?)
                    .map_err(|p| Problem { at: p.at, ..Problem::new(Code::Syntax, p.message) })?;
                let tables = part("tables", tables)?;
                let tables = tables.iter().map(|table| {
                    let columns = table.columns.iter().map(|c| (c.name.as_str(), c.kind));
                    (table.name.as_str(), columns.collect())
                });
                self.names = Names::of(&model, tables);
                Ok("null".into())
            }
            "read" => self.view(&read(&part("text", text)?, &self.names)?, Vec::new()),
            "write" => self.view(&part("sentence", sentence)?, Vec::new()),
            "change" => {
                let (text, wanted) = (part("text", text)?, part("change", wanted)?);
                let changed = change(&read(&text, &self.names)?, &wanted, &self.names)?;
                self.view(&changed.sentence, changed.also)
            }
            "pictures" => match read(&part("text", text)?, &self.names)? {
                Sentence::Show(show) => json(&pictures(&show, &self.names)),
                _ => Ok("[]".into()),
            },
            "draw" => json(&draw(&read(&part("text", text)?, &self.names)?, &self.names)?),
            "said" => json(&said(&part("text", text)?, &self.names)?),
            "list" => json(&self.names.list()),
            _ => Err(unreadable(format_args!(
                "unknown variant `{op}`, expected one of `names`, `read`, `write`, `change`, `pictures`, `draw`, `said`, `list`"
            ))),
        }
    }
}

fn json(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|e| Problem::new(Code::Syntax, e.to_string()))
}
