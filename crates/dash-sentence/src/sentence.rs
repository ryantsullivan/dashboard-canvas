//! What a sentence is made of. This is also its JSON, for the page and for menus.
//!
//! Metrics and fields have the names of the model here: `gap` and `Calendar[Month]`. One that the model does not have
//! is kept as it was written, so the rest of the sentence can still be read and changed.

use canvas_metrics::{Ranges, Unit};
use serde::{Deserialize, Serialize};

use crate::how::{How, Per};
use crate::names::Names;
use crate::value::Value;

// Few sentences are held at once, so their size does not matter.
#[allow(clippy::large_enum_variant)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sentence {
    /// `Show Revenue by Month as lines`
    Show(Show),
    /// `Filter by Year as a menu`: something to choose with, for the other widgets of the page.
    Filter(Control),
    /// `Set Price rise as a slider`: moves an input of the model, for every widget that goes by it.
    Set(Set),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Set {
    pub input: String,
    #[serde(default, rename = "as", skip_serializing_if = "Option::is_none")]
    pub look: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Show {
    pub metrics: Vec<Metric>,
    /// What each does in the chart follows from its place: see [`crate::Chart`].
    pub by: Vec<Group>,
    /// One small chart for each of its values.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub each: Option<Group>,
    /// By its name in [`crate::CHARTS`]. Without one, a rule picks it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chart: Option<String>,
    /// All of them have to hold.
    #[serde(rename = "where", skip_serializing_if = "Vec::is_empty")]
    pub filters: Vec<Filter>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub total: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Metric {
    /// The metric of the model, or with `is` what this one is called.
    pub metric: String,
    /// A formula that is only for this widget: `{revenue - cost} called "Margin"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is: Option<String>,
    /// One number of what each value of a field has. What `how` says comes after it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub per: Option<Per>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub how: Option<How>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order: Option<Order>,
    /// `Growth (as the change)`: how the number beside it moved, where a big number would take it for a target. One
    /// with `change from` or `growth from` in its brackets is that already.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub change: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Order {
    LargestFirst,
    SmallestFirst,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    /// As the language of the metrics writes it: `Shops[Region]`, `Calendar[Month]`.
    pub field: String,
    /// For a date of a table: its week, month, quarter or year.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub each: Option<Unit>,
    /// For a number: `in ranges of 50`. Without a width, the engine picks one that suits the field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ranges: Option<Ranges>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top: Option<Top>,
    /// From the last value to the first, such as the latest month first.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub last_first: bool,
}

/// `Shop (top 5 by Profit and the rest)`
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Top {
    pub count: usize,
    /// The metric that says which they are. Without one, the first of the sentence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub lowest: bool,
    /// All others together as one more.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub rest: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Control {
    pub by: Group,
    #[serde(default, rename = "as", skip_serializing_if = "Option::is_none")]
    pub look: Option<String>,
    /// Which values can be chosen.
    #[serde(default, rename = "where", skip_serializing_if = "Vec::is_empty")]
    pub filters: Vec<Filter>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "Flat", into = "Flat")]
pub enum Filter {
    /// `for all shops`: says that nothing is left out, and is where a filter on shops goes.
    All {
        all: String,
    },
    /// Any other condition, in the language of the metrics: `for {Sales[Price] > Sales[Cost]}`
    Formula {
        formula: String,
    },
    Field(FieldFilter),
}

#[derive(Clone, Debug, PartialEq)]
pub struct FieldFilter {
    pub field: String,
    /// `Customer with Orders over 1`: the test is about this metric, for each value of the field.
    pub with: Option<String>,
    pub each: Option<Unit>,
    pub test: Test,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Test {
    Is(Vec<Value>),
    Not(Vec<Value>),
    Over(Value),
    Under(Value),
    AtLeast(Value),
    AtMost(Value),
    /// Both ends included.
    Between([Value; 2]),
    Contains(String),
    StartsWith(String),
}

impl Test {
    pub(crate) fn values(&self) -> Vec<&Value> {
        match self {
            Test::Is(all) | Test::Not(all) => all.iter().collect(),
            Test::Over(x) | Test::Under(x) | Test::AtLeast(x) | Test::AtMost(x) => vec![x],
            Test::Between([from, to]) => vec![from, to],
            Test::Contains(_) | Test::StartsWith(_) => Vec::new(),
        }
    }

    /// Whether it says nothing yet, as when somebody has only picked the field.
    pub(crate) fn is_empty(&self) -> bool {
        match self {
            Test::Contains(text) | Test::StartsWith(text) => text.is_empty(),
            _ => self.values().is_empty(),
        }
    }

    pub(crate) fn values_mut(&mut self) -> Vec<&mut Value> {
        match self {
            Test::Is(all) | Test::Not(all) => all.iter_mut().collect(),
            Test::Over(x) | Test::Under(x) | Test::AtLeast(x) | Test::AtMost(x) => vec![x],
            Test::Between([from, to]) => vec![from, to],
            Test::Contains(_) | Test::StartsWith(_) => Vec::new(),
        }
    }
}

/// How a filter is in JSON: a field with one of the tests beside it. A name that is not known is refused, since a
/// filter that is passed over would give a wrong number.
#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Flat {
    #[serde(skip_serializing_if = "Option::is_none")]
    all: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    formula: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    with: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    each: Option<Unit>,
    #[serde(skip_serializing_if = "Option::is_none")]
    is: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    not: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    over: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    under: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    at_least: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    at_most: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    between: Option<[Value; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    contains: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    starts_with: Option<String>,
}

impl TryFrom<Flat> for Filter {
    type Error = &'static str;

    fn try_from(flat: Flat) -> Result<Filter, Self::Error> {
        let mut tests: Vec<Test> = [
            flat.is.map(Test::Is),
            flat.not.map(Test::Not),
            flat.over.map(Test::Over),
            flat.under.map(Test::Under),
            flat.at_least.map(Test::AtLeast),
            flat.at_most.map(Test::AtMost),
            flat.between.map(Test::Between),
            flat.contains.map(Test::Contains),
            flat.starts_with.map(Test::StartsWith),
        ]
        .into_iter()
        .flatten()
        .collect();
        let alone = flat.each.is_none() && flat.with.is_none();
        match (flat.all, flat.formula, flat.field, tests.len()) {
            (Some(all), None, None, 0) if alone => Ok(Filter::All { all }),
            (None, Some(formula), None, 0) if alone => Ok(Filter::Formula { formula }),
            (None, None, Some(field), 1) => Ok(Filter::Field(FieldFilter {
                field,
                with: flat.with,
                each: flat.each,
                test: tests.remove(0),
            })),
            _ => Err("A filter is a field with one test, a formula, or all of something."),
        }
    }
}

impl From<Filter> for Flat {
    fn from(filter: Filter) -> Flat {
        let mut flat = Flat::default();
        match filter {
            Filter::All { all } => flat.all = Some(all),
            Filter::Formula { formula } => flat.formula = Some(formula),
            Filter::Field(FieldFilter { field, with, each, test }) => {
                flat.field = Some(field);
                flat.with = with;
                flat.each = each;
                match test {
                    Test::Is(x) => flat.is = Some(x),
                    Test::Not(x) => flat.not = Some(x),
                    Test::Over(x) => flat.over = Some(x),
                    Test::Under(x) => flat.under = Some(x),
                    Test::AtLeast(x) => flat.at_least = Some(x),
                    Test::AtMost(x) => flat.at_most = Some(x),
                    Test::Between(x) => flat.between = Some(x),
                    Test::Contains(x) => flat.contains = Some(x),
                    Test::StartsWith(x) => flat.starts_with = Some(x),
                }
            }
        }
        flat
    }
}

impl Sentence {
    /// What a filter can look like, with the word before it.
    pub const LOOKS: [(&'static str, &'static str); 6] = [
        ("a", "menu"),
        ("", "buttons"),
        ("a", "list"),
        ("a", "slider"),
        ("a", "date range"),
        ("a", "search box"),
    ];

    /// The same for an input.
    pub const SETS: [(&'static str, &'static str); 2] = [("a", "slider"), ("a", "number box")];

    pub(crate) fn is_look(name: &str) -> bool {
        Self::LOOKS.iter().any(|(_, look)| *look == name)
    }

    /// The sentence of a metric that is dropped on an empty place.
    pub fn of_metric(metric: Metric) -> Sentence {
        Sentence::Show(Show {
            metrics: vec![metric],
            chart: Some("big number".into()),
            ..Show::default()
        })
    }

    pub fn filters(&self) -> &[Filter] {
        match self {
            Sentence::Show(show) => &show.filters,
            Sentence::Filter(control) => &control.filters,
            Sentence::Set(_) => &[],
        }
    }

    pub(crate) fn filters_mut(&mut self) -> Option<&mut Vec<Filter>> {
        match self {
            Sentence::Show(show) => Some(&mut show.filters),
            Sentence::Filter(control) => Some(&mut control.filters),
            Sentence::Set(_) => None,
        }
    }

    pub(crate) fn groups_mut(&mut self) -> Vec<&mut Group> {
        match self {
            Sentence::Show(show) => show.by.iter_mut().chain(&mut show.each).collect(),
            Sentence::Filter(control) => vec![&mut control.by],
            Sentence::Set(_) => Vec::new(),
        }
    }
}

impl Show {
    pub(crate) fn orders(&self) -> usize {
        self.metrics.iter().filter(|metric| metric.order.is_some()).count()
            + self.by.iter().chain(&self.each).filter(|group| group.last_first).count()
    }
}

impl Metric {
    pub(crate) fn same(&self, other: &Metric) -> bool {
        self.metric.eq_ignore_ascii_case(&other.metric)
            && self.is == other.is
            && self.per == other.per
            && self.how == other.how
    }

    pub(crate) fn is_change(&self) -> bool {
        self.change || self.how.is_some_and(How::is_change)
    }

    /// `Revenue, last year`
    pub fn label(&self, names: &Names) -> String {
        let own = match (&self.is, names.metric(&self.metric)) {
            (None, Some(metric)) => metric.shown(),
            _ => &self.metric,
        };
        let per = self.per.as_ref();
        let per = per.map(|per| format!("{} {}", per.take.words(), names.name_of(&per.field)));
        let how = self.how.map(How::words);
        [Some(own.to_string()), per, how].into_iter().flatten().collect::<Vec<_>>().join(", ")
    }
}
