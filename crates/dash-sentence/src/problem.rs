//! What is wrong with a sentence, in words for the person, and which part it is about.

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::chart::{chart, unfit};
use crate::names::Names;
use crate::sentence::{Filter, Group, Metric, Sentence, Show, Test};
use crate::value::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    /// The words cannot be read.
    Syntax,
    UnknownMetric,
    UnknownField,
    UnknownChart,
    /// A word that stands for more than one thing. `choices` has the ways to say which.
    TwoMeanings,
    /// The same thing twice.
    Twice,
    /// The chart does not take these fields.
    DoesNotFit,
    /// A value that the field cannot have, or something that cannot be done with the field.
    WrongValue,
    /// A change that asks for a part that is not there, or for nothing at all.
    NoSuchPart,
}

/// A part of a sentence. Lists count from 0.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Part {
    Metric(usize),
    Group(usize),
    Each,
    Chart,
    Filter(usize),
    Total,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Problem {
    pub code: Code,
    /// A sentence for the person.
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<Part>,
    /// Where in the text, in characters from 0, when it was found while reading.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<usize>,
    /// What could stand there instead, as it is written in a sentence.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub choices: Vec<String>,
}

pub type Result<T> = std::result::Result<T, Problem>;

impl Problem {
    pub(crate) fn new(code: Code, message: impl Into<String>) -> Problem {
        Problem { code, message: message.into(), part: None, at: None, choices: Vec::new() }
    }

    pub(crate) fn on(self, part: Part) -> Problem {
        Problem { part: Some(part), ..self }
    }

    pub(crate) fn unknown(code: Code, what: &str, name: &str, near: Option<String>) -> Problem {
        let mut message = format!("There is no {what} called “{name}”.");
        if let Some(near) = &near {
            message.push_str(&format!(" Did you mean {near}?"));
        }
        Problem { choices: near.into_iter().collect(), ..Problem::new(code, message) }
    }
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Problem {}

/// What keeps a sentence from being asked. The engine can still refuse the question, such as for a metric that no link
/// leads to a field from.
pub fn problems(sentence: &Sentence, names: &Names) -> Vec<Problem> {
    let mut found = Vec::new();
    match sentence {
        Sentence::Show(show) => {
            of_show(show, names, &mut found);
            filters(&show.filters, names, &mut found);
        }
        Sentence::Filter(control) => {
            found.extend(group(&control.by, None, names).map(|p| p.on(Part::Group(0))));
            if control.by.top.is_some() || control.by.last_first {
                let message = "A filter lists all values in their own order.";
                found.push(Problem::new(Code::WrongValue, message).on(Part::Group(0)));
            }
            if control.by.ranges.is_some() {
                let message = "A filter has no ranges. It can be a slider.";
                found.push(Problem::new(Code::WrongValue, message).on(Part::Group(0)));
            }
            if let Some(name) = control.look.as_ref().filter(|name| !Sentence::is_look(name)) {
                let message = format!(
                    "There is no filter called “{name}”. There are {}.",
                    Sentence::LOOKS.map(|(_, look)| look).join(", ")
                );
                found.push(Problem::new(Code::UnknownChart, message).on(Part::Chart));
            }
            filters(&control.filters, names, &mut found);
            let scenario = names.field(&control.by.field).is_some_and(|info| info.is_scenario());
            if scenario && matches!(control.look.as_deref(), Some("slider" | "date range")) {
                let message = "Scenarios can be a menu, buttons or a list.";
                found.push(Problem::new(Code::DoesNotFit, message).on(Part::Chart));
            }
        }
        Sentence::Set(set) => {
            if names.input(&set.input).is_none() {
                let known = names.metric(&set.input).or_else(|| names.labelled(&set.input));
                found.push(
                    match known {
                        Some(metric) => {
                            let message =
                                format!("{} is a metric, so nobody can set it.", metric.shown());
                            Problem::new(Code::UnknownMetric, message)
                        }
                        None => Problem::unknown(
                            Code::UnknownMetric,
                            "input",
                            &set.input,
                            names.near_input(&set.input),
                        ),
                    }
                    .on(Part::Metric(0)),
                );
            }
            let looks = Sentence::SETS.map(|(_, look)| look);
            if let Some(name) = set.look.as_deref().filter(|name| !looks.contains(name)) {
                let message =
                    format!("An input cannot be “{name}”. It can be a {}.", looks.join(" or a "));
                found.push(Problem::new(Code::UnknownChart, message).on(Part::Chart));
            }
        }
    }
    found
}

fn of_show(show: &Show, names: &Names, found: &mut Vec<Problem>) {
    let twice = |message: String, part| Problem::new(Code::Twice, message).on(part);
    if show.metrics.is_empty() {
        found.push(Problem::new(Code::NoSuchPart, "A widget shows at least one metric."));
    }
    for (i, metric) in show.metrics.iter().enumerate() {
        if let Some(problem) = unknown_metric(metric, names) {
            found.push(problem.on(Part::Metric(i)));
        } else if show.metrics[..i].iter().any(|other| other.same(metric)) {
            let message = format!("{} is there twice.", metric.label(names));
            found.push(twice(message, Part::Metric(i)));
        }
    }
    let parts = show
        .by
        .iter()
        .enumerate()
        .map(|(i, group)| (Part::Group(i), group))
        .chain(show.each.iter().map(|each| (Part::Each, each)));
    let mut seen: Vec<&Group> = Vec::new();
    for (part, one) in parts {
        if let Some(problem) = group(one, Some(show), names) {
            found.push(problem.on(part));
        } else if seen.iter().any(|other| other.field.eq_ignore_ascii_case(&one.field)) {
            found.push(twice(format!("{} is there twice.", names.shown(&one.field)), part));
        }
        seen.push(one);
    }
    let tops = show.by.iter().chain(&show.each).filter(|group| group.top.is_some()).count();
    if tops > 1 {
        found.push(Problem::new(Code::WrongValue, "Only one field can have a top."));
    }
    if show.orders() > 1 {
        found.push(Problem::new(Code::WrongValue, "The rows can only be in one order."));
    }
    if let Some(name) = &show.chart {
        let problem = match chart(name) {
            Some(chart) => unfit(chart, show, names).map(|why| Problem::new(Code::DoesNotFit, why)),
            None => Some(crate::chart::unknown(name)),
        };
        found.extend(problem.map(|p| p.on(Part::Chart)));
    }
}

pub(crate) fn unknown_metric(metric: &Metric, names: &Names) -> Option<Problem> {
    let name = &metric.metric;
    if metric.is.is_none() && names.metric(name).is_none() {
        return Some(Problem::unknown(
            Code::UnknownMetric,
            "metric",
            name,
            names.near_metric(name),
        ));
    }
    let per = metric.per.as_ref()?;
    match names.field(&per.field) {
        None => Some(unknown_field(&per.field, names)),
        Some(info) if info.is_scenario() => {
            Some(Problem::new(Code::WrongValue, "Scenarios are not taken together."))
        }
        Some(_) => None,
    }
}

pub(crate) fn group(group: &Group, show: Option<&Show>, names: &Names) -> Option<Problem> {
    let Some(info) = names.field(&group.field) else {
        return Some(unknown_field(&group.field, names));
    };
    let shown = names.shown(&group.field);
    let wrong = |message: String| Some(Problem::new(Code::WrongValue, message));
    if group.each.is_some() && !info.is_date() {
        return wrong(format!("{shown} is no date, so it has no weeks or months."));
    }
    if let Some(ranges) = &group.ranges {
        if !info.is_number() {
            return wrong(format!("{shown} is no number, so it has no ranges."));
        }
        if ranges.width.is_some_and(|width| width.to_f64() <= 0.0) {
            return wrong("The width of the ranges is a number above 0, such as 50.".into());
        }
        if let (Some(from), Some(to)) = (ranges.from, ranges.to)
            && !from.compare(to).is_lt()
        {
            return wrong("The ranges have to end above where they begin.".into());
        }
        if group.top.is_some() {
            return wrong("Ranges stand in their own order, so they have no top.".into());
        }
    }
    let top = group.top.as_ref()?;
    if info.is_scenario() {
        return wrong("Scenarios are always shown all together, so they have no top.".into());
    }
    if info.is_calendar() || info.is_date() {
        return wrong(format!("{shown} is a time. A top needs a field such as a shop."));
    }
    if top.count == 0 {
        return wrong("A top has at least one.".into());
    }
    let by = top.by.as_ref()?;
    let own = |show: &Show| show.metrics.iter().any(|m| m.is.is_some() && m.metric == *by);
    if names.metric(by).is_some() || show.is_some_and(own) {
        return None;
    }
    Some(Problem::unknown(Code::UnknownMetric, "metric", by, names.near_metric(by)))
}

fn unknown_field(field: &str, names: &Names) -> Problem {
    if let Some(metric) = names.metric(field).or_else(|| names.labelled(field)) {
        let message = format!("{} is a metric. A field such as Month goes here.", metric.shown());
        return Problem::new(Code::UnknownField, message);
    }
    Problem::unknown(Code::UnknownField, "field", field, names.near_field(field))
}

fn filters(filters: &[Filter], names: &Names, found: &mut Vec<Problem>) {
    for (i, filter) in filters.iter().enumerate() {
        found.extend(self::filter(filter, names).map(|p| p.on(Part::Filter(i))));
    }
}

fn filter(filter: &Filter, names: &Names) -> Option<Problem> {
    let filter = match filter {
        Filter::All { all } => {
            let missing = names.whole(all).is_empty();
            return missing.then(|| {
                let message = format!("There is no table or field for “all {all}”.");
                Problem::new(Code::UnknownField, message)
            });
        }
        Filter::Formula { formula } => return crate::read::formula(formula).err(),
        Filter::Field(filter) => filter,
    };
    let Some(info) = names.field(&filter.field) else {
        return Some(unknown_field(&filter.field, names));
    };
    let shown = names.shown(&filter.field);
    let wrong = |message: String| Some(Problem::new(Code::WrongValue, message));
    if let Some(with) = &filter.with {
        let Some(metric) = names.metric(with) else {
            let near = names.near_metric(with);
            return Some(Problem::unknown(Code::UnknownMetric, "metric", with, near));
        };
        let own = metric.shown();
        if filter.each.is_some() || info.is_scenario() {
            return wrong(format!("{shown} cannot be picked by {own}."));
        }
        if filter.test.is_empty() {
            return wrong(format!("Say how much {own} each {shown} has."));
        }
        let is_equal = matches!(filter.test, Test::Is(_) | Test::Not(_));
        let fits = |value: &&Value| {
            matches!(value, Value::Number(_)) || is_equal && **value == Value::Blank
        };
        let bad = filter.test.values().into_iter().find(|value| !fits(value));
        return bad.and_then(|bad| wrong(format!("{own} is a number, and {bad} is none.")));
    }
    if filter.each.is_some() {
        if !info.is_date() {
            return wrong(format!("{shown} is no date, so it has no weeks or months."));
        }
        if !matches!(filter.test, Test::Is(_)) {
            return wrong(format!("Give the days for {shown}, or the weeks or months it can be."));
        }
    }
    if filter.test.is_empty() {
        return wrong(format!("Say which {shown}."));
    }
    let texts = matches!(filter.test, Test::Contains(_) | Test::StartsWith(_));
    if texts && !info.is_text() {
        return wrong(format!("{shown} is no text to look into."));
    }
    if matches!(&filter.test, Test::Is(all) | Test::Not(all) if all.contains(&Value::Blank)) {
        // Blanks are in every field.
    } else if filter.test.values().contains(&&Value::Blank) {
        return wrong(format!("A blank is neither more nor less, so say what {shown} is."));
    }
    let bad = filter.test.values().into_iter().find(|value| !info.takes(value))?;
    wrong(format!("{bad} is no value of {shown}."))
}
