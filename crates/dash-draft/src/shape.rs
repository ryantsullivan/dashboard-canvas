//! What an answer looks like, which is what the choice of a chart depends on.

use serde_json::Value;

use crate::request::Answer;
use crate::words::spoken;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Along {
    /// Days, months or years.
    Time,
    /// Weekdays, or hours such as `09 to 12`: they have an order of their own.
    Ordered,
    Names,
}

#[derive(Clone, Debug)]
pub struct Group {
    pub field: String,
    /// What people call it: `month`, `shop`.
    pub name: String,
    pub along: Along,
    /// How many different values.
    pub count: usize,
    /// Its numbers are in ranges, such as 0 to 50.
    pub in_ranges: bool,
    /// How many letters the longest has.
    pub longest: usize,
    /// And how many the longest single word has, since a name goes on several lines but a word does not.
    pub word: usize,
}

#[derive(Clone, Debug)]
pub struct Metric {
    pub name: String,
    pub label: String,
    /// `number`, `currency` or `percent`.
    pub format: String,
    pub good_down: bool,
    /// Somebody said which way is good.
    pub has_good: bool,
    /// How many rows have a number.
    pub filled: usize,
    pub below_zero: bool,
    /// Not all of its numbers are the same.
    pub differs: bool,
    /// The largest number, without its sign.
    pub largest: f64,
    /// The rows add up to the total, so they are parts of one whole.
    pub adds_up: bool,
    /// Why there is no number, when no row has one.
    pub error: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Shape {
    pub groups: Vec<Group>,
    pub metrics: Vec<Metric>,
    /// How many rows the answer has.
    pub rows: usize,
    /// Whether a line under it says something about the numbers.
    pub noted: bool,
}

impl Shape {
    pub fn of(answer: &Answer) -> Shape {
        let column = |at: usize| answer.rows.iter().filter_map(move |row| row.get(at));
        let mut shape = Shape {
            groups: Vec::new(),
            metrics: Vec::new(),
            rows: answer.rows.len(),
            noted: !answer.notes.is_empty(),
        };
        for (at, head) in answer.columns.iter().enumerate() {
            if let Some(field) = head.get("field") {
                shape.groups.push(group(field, column(at)));
            } else if let Some(metric) = head.get("metric") {
                let total = answer.total.as_ref().and_then(|total| {
                    // The total has the metrics alone.
                    total.get(shape.metrics.len())?.as_f64()
                });
                let total = total.filter(|_| answer.more == 0);
                shape.metrics.push(measure(metric, column(at), total));
            }
        }
        shape
    }

    /// Whether there is anything to show.
    pub fn is_empty(&self) -> bool {
        self.metrics.iter().all(|metric| metric.filled == 0 && metric.error.is_none())
    }

    /// Whether one of two groups only describes the other, as the class does each pupil: there is one row for each.
    pub fn describes(&self) -> bool {
        let [one, two] = self.groups.as_slice() else { return false };
        let (most, least) = (one.count.max(two.count), one.count.min(two.count));
        let named = one.along != Along::Time && two.along != Along::Time;
        named && least > 1 && most > least && self.rows == most
    }

    pub fn time(&self) -> Option<usize> {
        self.groups.iter().position(|group| group.along == Along::Time)
    }

    /// Whether one axis can hold all of them: the same unit as far as anybody said, and none so small beside another
    /// that it would be a flat line.
    pub fn one_axis(&self) -> bool {
        let sizes = || self.metrics.iter().map(|metric| metric.largest).filter(|size| *size > 0.0);
        let (least, most) = (sizes().fold(f64::MAX, f64::min), sizes().fold(0.0, f64::max));
        self.metrics.windows(2).all(|two| two[0].format == two[1].format) && most <= 50.0 * least
    }
}

fn group<'a>(field: &Value, values: impl Iterator<Item = &'a Value>) -> Group {
    let full = field["name"].as_str().unwrap_or_default();
    let mut names: Vec<String> = Vec::new();
    let (mut time, mut ordered) = (true, true);
    for value in values.filter(|value| !value.is_null()) {
        let name = match value {
            Value::Object(parts) if parts.contains_key("from") => {
                value["name"].as_str().unwrap_or_default().to_string()
            }
            Value::Object(parts) if parts.contains_key("n") => {
                time = false;
                value["name"].as_str().unwrap_or_default().to_string()
            }
            Value::String(text) => {
                time &= is_day(text);
                ordered &= text.starts_with(|first: char| first.is_ascii_digit());
                text.clone()
            }
            other => {
                time = false;
                // A range, by its ends.
                let ends: Vec<String> = (other.as_object().into_iter())
                    .flat_map(|ends| ends.values().map(Value::to_string))
                    .collect();
                if ends.is_empty() { other.to_string() } else { ends.join(" to ") }
            }
        };
        names.push(name);
    }
    let longest = names.iter().map(|name| name.chars().count()).max().unwrap_or(0);
    let words = names.iter().flat_map(|name| name.split_whitespace());
    let word = words.map(|word| word.chars().count()).max().unwrap_or(0);
    names.sort_unstable();
    names.dedup();
    let along = match (time && !names.is_empty(), ordered) {
        (true, _) => Along::Time,
        (_, true) => Along::Ordered,
        _ => Along::Names,
    };
    let name = match field["each"].as_str() {
        Some(unit) => unit.to_string(),
        None => spoken(column_of(full)),
    };
    let in_ranges = field.get("ranges").is_some();
    Group { field: full.to_string(), name, along, count: names.len(), in_ranges, longest, word }
}

fn is_day(text: &str) -> bool {
    let mut parts = text.split('-').map(|part| (part.len(), part.parse::<u32>().is_ok()));
    [parts.next(), parts.next(), parts.next(), parts.next()]
        == [Some((4, true)), Some((2, true)), Some((2, true)), None]
}

/// `Region` of `Shops[Region]`.
pub fn column_of(field: &str) -> &str {
    let inside = field.find('[').and_then(|from| field[from + 1..].strip_suffix(']'));
    inside.unwrap_or(field)
}

fn measure<'a>(
    metric: &Value,
    values: impl Iterator<Item = &'a Value>,
    total: Option<f64>,
) -> Metric {
    let name = metric["name"].as_str().unwrap_or_default().to_string();
    let format = metric["format"]["kind"].as_str().unwrap_or("number").to_string();
    let (mut filled, mut sum, mut largest, mut below_zero, mut error) = (0, 0.0, 0f64, false, None);
    let (mut one, mut differs) = (None, false);
    for value in values {
        if let Some(number) = value.as_f64() {
            differs |= *one.get_or_insert(number) != number;
            filled += 1;
            sum += number;
            largest = largest.max(number.abs());
            below_zero |= number < 0.0;
        } else if let Some(why) = value["error"].as_str() {
            error = Some(why.to_string());
        }
    }
    let close = |total: f64| (sum - total).abs() <= 1e-6 * total.abs().max(1.0);
    Metric {
        label: match metric["label"].as_str() {
            Some(label) => label.to_string(),
            None => crate::words::sentence(&name.replace('_', " ")),
        },
        adds_up: filled > 1 && format != "percent" && total.is_some_and(close),
        good_down: metric["good"] == "down",
        has_good: metric["good"].is_string(),
        error: error.filter(|_| filled == 0),
        name,
        format,
        filled,
        below_zero,
        differs,
        largest,
    }
}
