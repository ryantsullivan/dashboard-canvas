//! What comes in: the questions a page has to answer, each with the answer that the metrics engine gave.
//!
//! The question, the answer and its values have the shape of `canvas-metrics` (`docs/METRICS.md` in canvas-design).
//! Only what the rules look at has a type here. The rest is kept as it is.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Request {
    /// Of the dashboard.
    pub title: String,
    /// The answer to the request in one sentence, with metrics in braces: `We are {IF(gap < 0, "behind", "ahead of")} target.`
    #[serde(default)]
    pub headline: Option<String>,
    /// What else the reader has to know first, in a few short sentences below the headline.
    #[serde(default)]
    pub summary: Option<String>,
    /// What the reader has to know of the numbers, such as what was left out. It stands at the end of the first page.
    #[serde(default)]
    pub note: Option<String>,
    /// Fields that the person asked to filter by.
    #[serde(default)]
    pub filters: Vec<String>,
    /// Fields that get no filter, although the rules would give them one.
    #[serde(default)]
    pub no_filters: Vec<String>,
    /// Metrics that work, though no question may have them. The headline can use them.
    #[serde(default)]
    pub known: Vec<String>,
    /// The most important first.
    pub questions: Vec<Wanted>,
    /// What is known of the fields that the metrics can be divided by.
    #[serde(default)]
    pub fields: Vec<FieldFacts>,
    /// Fields whose values the model puts in an order, such as the stages of a hiring.
    #[serde(default)]
    pub ordered: Vec<String>,
    /// The last day that each metric has something for.
    #[serde(default)]
    pub last_day: BTreeMap<String, String>,
    /// The inputs of the model that move a metric of the questions.
    #[serde(default)]
    pub inputs: Vec<InputFacts>,
}

/// An input that a reader can move.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InputFacts {
    pub name: String,
    pub label: String,
    /// The metrics that go by it.
    pub moves: Vec<String>,
}

/// One thing that the page has to answer.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Wanted {
    /// The question as the person would put it.
    pub asks: String,
    pub question: Question,
    /// What it is asked for, where the question alone does not say.
    #[serde(default, rename = "for")]
    pub aim: Option<Aim>,
    /// A chart that the person asked for, by its id in the shared list.
    #[serde(default, rename = "as")]
    pub chart: Option<String>,
    /// The answer to the question in one sentence, under the title. Its numbers stand in braces, as in the headline.
    #[serde(default)]
    pub says: Option<String>,
    /// A title that the person gave.
    #[serde(default)]
    pub title: Option<String>,
    /// Whether a table has a total. Without a word, it has one where the rows add up.
    #[serde(default)]
    pub total: Option<bool>,
    /// The color rules of a table, a line each, as its chart has them (`docs/FORMAT.md`). They are checked before they
    /// come here.
    #[serde(default)]
    pub limits: Vec<String>,
    /// The title of the page it belongs on, when there are several.
    #[serde(default)]
    pub page: Option<String>,
    /// The fields that divide every metric in it.
    #[serde(default)]
    pub fields: Vec<String>,
    /// The answer to the question, asked with [`Question::to_ask`].
    #[serde(default)]
    pub answer: Option<Answer>,
    /// Why there is no answer.
    #[serde(default)]
    pub problem: Option<String>,
}

/// What a question is asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Aim {
    /// How things differ. This is what a question by a category is without an aim.
    Compare,
    /// What a whole is made of.
    Parts,
    /// How the mix differs, whatever the totals are.
    Mix,
    /// The first metric against the second, which is its target.
    Target,
    /// The first metric, and the second says how it moved.
    Change,
    /// Which steps lead from one number to another.
    Steps,
    /// How many are left at each stage.
    Stages,
    /// Whether the metrics go together. A third one is the size.
    Together,
    /// Where or when it is high, by two fields.
    Pattern,
    /// The exact numbers.
    Exact,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Question {
    /// The name of one in the model, or `{ name, is }`.
    pub metrics: Vec<Value>,
    /// A field, or `{ field, each }`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub by: Vec<Value>,
    #[serde(rename = "where", skip_serializing_if = "Vec::is_empty")]
    pub filters: Vec<Value>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<Order>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top: Option<Top>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<usize>,
    #[serde(skip_serializing_if = "is_false")]
    pub total: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub every_period: bool,
    #[serde(flatten)]
    pub more: Map<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Order {
    pub by: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub down: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Top {
    pub field: String,
    pub count: usize,
    pub by: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub lowest: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub rest: bool,
}

fn is_false(value: &bool) -> bool {
    !value
}

impl Question {
    /// How to ask it for a draft: with the total, which shows whether the parts add up, and with the periods that
    /// have nothing.
    pub fn to_ask(&self) -> Question {
        let time = |group: &Value| {
            group.get("each").is_some()
                || group.as_str().is_some_and(|field| field.starts_with("Calendar["))
        };
        Question { total: true, every_period: self.by.iter().any(time), ..self.clone() }
    }
}

/// The name of a metric in a question.
pub fn metric_name(metric: &Value) -> &str {
    metric.as_str().or_else(|| metric["name"].as_str()).unwrap_or_default()
}

/// The field of a group in a question.
pub fn group_field(group: &Value) -> &str {
    group.as_str().or_else(|| group["field"].as_str()).unwrap_or_default()
}

#[derive(Clone, Debug, Deserialize)]
pub struct Answer {
    /// `{ field: { name, each } }` or `{ metric: { name, label, format, good } }`, the groups first.
    pub columns: Vec<Value>,
    pub rows: Vec<Vec<Value>>,
    #[serde(default)]
    pub total: Option<Vec<Value>>,
    #[serde(default)]
    pub more: usize,
    /// What a reader should know, such as where the data stops.
    #[serde(default)]
    pub notes: Vec<Value>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FieldFacts {
    pub field: String,
    /// How many different values it has.
    pub count: usize,
    /// Some of them as an answer gives them, in order. The last one is always there.
    #[serde(default)]
    pub values: Vec<Value>,
    /// It says of what kind the things of a list are, such as the region of each shop, and says it of all of them.
    #[serde(default)]
    pub sorts: bool,
}
