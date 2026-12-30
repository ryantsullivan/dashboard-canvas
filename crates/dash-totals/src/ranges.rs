//! Numbers in ranges, for a histogram. The file has no order of 37.50, only that it is in the range from 0 to 50.
//!
//! While the rows are there, each number becomes the one that its range begins with, in a column beside the others. The
//! same ranges over that column give the same answer, so everything else takes it for a field like any other. A question
//! in the file names the field itself, and is turned into one about that column.

use canvas_metrics::{Expr, FieldName, Filter, Group, GroupWith, Number, Op, Question, Ranges};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

use crate::walk::{change, low};

/// A field that some widget has in ranges, and the column that stands for it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct InRanges {
    pub field: FieldName,
    /// As the question has them.
    pub asked: Ranges,
    /// With the width and the ends that the engine picked.
    pub settled: Ranges,
    pub column: FieldName,
}

impl InRanges {
    /// Whether a range begins or ends at this number, so that the column can say on which side of it a row is.
    fn is_edge(&self, n: f64) -> bool {
        let Some(width) = self.settled.width.map(|width| width.to_f64()) else { return false };
        let near = 1e-9 * width.max(n.abs());
        ((n / width).round() * width - n).abs() <= near
            && self.settled.from.is_none_or(|from| n >= from.to_f64() - near)
            && self.settled.to.is_none_or(|to| n <= to.to_f64() + near)
    }

    fn has(&self, value: &Json) -> bool {
        let Json::Object(map) = value else { return value.is_null() };
        let ends = [map.get("least"), map.get("below")];
        let mut ends = ends.iter().flatten().peekable();
        ends.peek().is_some() && ends.all(|n| n.as_f64().is_some_and(|n| self.is_edge(n)))
    }
}

/// The question about the columns in place of the fields.
pub(crate) fn in_columns(
    all: &[InRanges],
    question: &Question,
    is_there: &dyn Fn(&FieldName) -> bool,
) -> Question {
    let mut question = question.clone();
    if all.is_empty() {
        return question;
    }
    for group in &mut question.by {
        let Group::With(GroupWith { field, ranges: Some(ranges), .. }) = group else { continue };
        let is_it = |one: &&InRanges| {
            low(&one.field) == low(field) && (one.asked == *ranges || one.settled == *ranges)
        };
        let Some(one) = all.iter().find(is_it) else { continue };
        for order in &mut question.order {
            if canvas_metrics::read_field(&order.by).is_ok_and(|by| low(&by) == low(field)) {
                order.by = one.column.to_string();
            }
        }
        (*field, *ranges) = (one.column.clone(), one.settled);
    }
    question.filters = filters(all, &question.filters, is_there);
    question
}

/// The conditions about the columns, as far as ranges are what they are about. `is_there` says which fields can be
/// asked as they are.
pub(crate) fn filters(
    all: &[InRanges],
    filters: &[Filter],
    is_there: &dyn Fn(&FieldName) -> bool,
) -> Vec<Filter> {
    let one = |filter: &Filter| one_filter(all, filter, is_there).unwrap_or_else(|| filter.clone());
    filters.iter().map(one).collect()
}

fn one_filter(
    all: &[InRanges],
    filter: &Filter,
    is_there: &dyn Fn(&FieldName) -> bool,
) -> Option<Filter> {
    let read;
    let x = match filter {
        Filter::Picked(picked) => {
            let is_it = |one: &&InRanges| {
                low(&one.field) == low(&picked.field)
                    && picked.is.iter().all(|value| one.has(value))
            };
            // A blank alone need not be about ranges.
            let is_ranges = !picked.is.iter().all(Json::is_null) || !is_there(&picked.field);
            // Several widgets can have the field in different ranges, and not each of those is on this page.
            let here = |one: &&InRanges| is_it(one) && is_there(&one.column);
            let one = all.iter().find(here).or_else(|| all.iter().find(is_it));
            let one = one.filter(|_| is_ranges)?;
            let mut picked = picked.clone();
            picked.field = one.column.clone();
            return Some(Filter::Picked(picked));
        }
        Filter::Parts(x) => x,
        Filter::Text(text) => {
            if !all.iter().any(|one| text.contains(&one.field.field)) {
                return None;
            }
            read = canvas_metrics::read_formula(text).ok()?;
            &read
        }
    };
    // Several picks at once are one text: `(Orders[Value] >= 50 AND Orders[Value] < 100) OR …`
    let mut is_new = false;
    let mut turn = |x: &Expr| {
        let Expr::Two(op @ (Op::Ge | Op::Lt), a, b) = x else { return Ok(None) };
        let (Expr::Field(field), Expr::Number(n)) = (&**a, &**b) else { return Ok(None) };
        let is_it = |one: &&InRanges| low(&one.field) == low(field) && one.is_edge(n.to_f64());
        let one = all.iter().find(is_it).map(|one| {
            is_new = true;
            Expr::Two(*op, Box::new(Expr::Field(one.column.clone())), b.clone())
        });
        Ok(one)
    };
    let new = change(x, &mut turn).ok()?;
    is_new.then_some(Filter::Parts(new))
}

/// `Value in ranges of 50 from 0 to 500`
pub(crate) fn name_of(field: &str, settled: &Ranges) -> String {
    let ends = [("of", settled.width), ("from", settled.from), ("to", settled.to)];
    let ends = ends.iter().filter_map(|(word, n)| Some(format!(" {word} {}", (*n)?)));
    format!("{field} in ranges{}", ends.collect::<String>())
}

/// The number that stands for a range: its first, or for one without a first a number that lies in it.
pub(crate) fn stands_for(ends: &[Option<Number>; 2], width: Number) -> Option<Number> {
    let [least, below] = ends;
    least.or_else(|| Some((*below)?.sub(width)))
}
