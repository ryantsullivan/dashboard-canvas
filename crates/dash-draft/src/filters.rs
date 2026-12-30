//! Which filters stand at the top, and which value they start with.
//!
//! A filter that some part of the page does not follow would show numbers that do not belong together. So one is only
//! there when it acts on all of them.

use serde_json::Value;

use crate::request::{Question, Request, group_field};
use crate::shape::column_of;
use crate::words::{sentence, spoken};

#[derive(Clone, Debug)]
pub struct Filter {
    pub field: String,
    pub label: String,
    /// The value that it starts with, as an answer gives it.
    pub set: Option<Value>,
}

/// More filters than this and a page looks like a form.
const MOST: usize = 3;
/// A list with more values than this has to be searched, which is only worth it when somebody asked for the field.
const MOST_VALUES: usize = 12;
const YEAR: &str = "Calendar[Year]";
/// The scenarios of the model, as a field.
pub const SCENARIO: &str = "Inputs[Scenario]";
const MONTH: &str = "Calendar[Month]";

/// A question that is on the page.
pub struct Asked<'a> {
    pub question: &'a Question,
    /// The fields that divide every metric in it.
    pub fields: &'a [String],
    /// Its answer needs to know which period is meant.
    pub needs_period: bool,
    /// Its categories are the stages of one path, and one alone says nothing.
    pub stages: bool,
}

pub fn filters(request: &Request, asked: &[Asked], notes: &mut Vec<String>) -> Vec<Filter> {
    let unwanted = |field: &str| request.no_filters.iter().any(|one| one == field || one == "*");
    let follows = |field: &str| asked.iter().all(|one| one.fields.iter().any(|own| own == field));
    let facts = |field: &str| request.fields.iter().find(|one| one.field == field);
    let count = |field: &str| facts(field).map_or(0, |one| one.count);
    let last = |field: &str| facts(field).and_then(|one| one.values.last().cloned());
    // A question that has a condition of its own on a field would come out empty under another value of it.
    let fixed = |field: &str| {
        asked.iter().any(|one| {
            one.question.filters.iter().any(|filter| match filter {
                // One about each customer with more than one order leaves the others there.
                Value::String(text) => {
                    text.rsplit_once(" BY ").map_or(&**text, |(test, _)| test).contains(field)
                }
                other => other["field"] == field,
            })
        })
    };
    let make = |field: &str, set: Option<Value>| Filter {
        field: field.into(),
        label: sentence(&spoken(column_of(field))),
        set,
    };
    let mut out: Vec<Filter> = Vec::new();

    // Time comes first. A year when there are several, and otherwise a month.
    let needs_period = asked.iter().any(|one| one.needs_period);
    // Where nothing on the page goes by the calendar, such as counts by winter, a year would only cut things in two.
    let by_time = needs_period
        || asked.iter().any(|one| {
            one.question.by.iter().any(Value::is_object)
                || groups(one.question).any(|of| of.starts_with("Calendar["))
        });
    if follows(YEAR) && !fixed("Calendar[") {
        if count(YEAR) > 1 {
            if by_time && !unwanted(YEAR) {
                out.push(make(YEAR, last(YEAR).filter(|_| needs_period)));
            }
        } else if count(MONTH) > 2
            && !unwanted(MONTH)
            && by_time
            && !request.filters.iter().any(|field| field == YEAR)
        {
            out.push(make(MONTH, None));
        }
    }

    for field in &request.filters {
        if out.iter().any(|one| &one.field == field) {
            continue;
        }
        let name = column_of(field);
        if !asked.iter().any(|one| one.fields.contains(field)) {
            notes.push(format!("There is no filter for {name}: nothing on the page follows it."));
        } else {
            if !follows(field) {
                notes.push(format!("Some parts of the page do not follow the filter for {name}."));
            }
            out.push(make(field, None));
        }
    }

    // Then what the page is divided by, since that is what people want to look at alone.
    let mut others: Vec<(usize, &str)> = Vec::new();
    for facts in &request.fields {
        let field = facts.field.as_str();
        // Days, numbers and hours such as `09 to 12` are looked at side by side, and not one at a time.
        let name = |value: &Value| {
            value.as_str().is_some_and(|text| !text.starts_with(|one: char| one.is_ascii_digit()))
        };
        let names = facts.values.iter().all(name);
        let stages =
            asked.iter().any(|one| one.stages && groups(one.question).any(|of| of == field));
        // A scenario moves the inputs, and the sliders are there for that.
        if field.starts_with("Calendar[")
            || field == SCENARIO
            || !names
            || stages
            || !(2..=MOST_VALUES).contains(&facts.count)
            || !follows(field)
            || fixed(field)
            || unwanted(field)
            || out.iter().any(|one| one.field == field)
        {
            continue;
        }
        // A list with three fields or more has them to look things up, and not to divide by.
        let divides =
            |one: &&Asked| one.question.by.len() < 3 && groups(one.question).any(|of| of == field);
        let used = asked.iter().filter(divides).count();
        // A filter for something that the page never speaks of, such as who wrote a line down, only asks to be explained.
        // The region of the shops is worth one all the same.
        // The region of the shops is worth one all the same, unless somebody said by what they want to filter.
        if used == 0 && (!facts.sorts || !request.filters.is_empty()) {
            continue;
        }
        others.push((used, field));
    }
    // One such field is enough, and rather one that is not a column of a list, which says it already.
    let listed = |field: &str| asked.iter().any(|one| groups(one.question).any(|of| of == field));
    let kinds = others.iter().filter(|(used, _)| *used == 0).map(|(_, field)| *field);
    let kind = kinds.min_by_key(|field| (listed(field), count(field)));
    others.retain(|(used, field)| *used > 0 || Some(*field) == kind);
    others.sort_by_key(|(used, field)| (std::cmp::Reverse(*used), count(field)));
    for (_, field) in others {
        // Two fields of one name, such as the shop of the sales and of the targets, are one thing to a person.
        let twice = out.iter().any(|one| column_of(&one.field) == column_of(field));
        if out.len() < MOST && !twice {
            out.push(make(field, None));
        }
    }
    out
}

fn groups(question: &Question) -> impl Iterator<Item = &str> {
    question.by.iter().map(group_field)
}

/// Takes a condition that every question has, such as `Calendar[Year] = 2026`, out of all of them, to be the value
/// that a filter starts with. The person can then change it for the whole page.
pub fn shared(request: &Request, asked: &mut [(&mut Question, &[String])]) -> Vec<Filter> {
    let Some((first, _)) = asked.first() else { return Vec::new() };
    let mut out = Vec::new();
    for condition in first.filters.clone() {
        let Some((field, value)) = one_value(request, &condition) else { continue };
        let everywhere = asked.iter().all(|(question, fields)| {
            question.filters.contains(&condition) && fields.contains(&field)
        });
        let several = request.fields.iter().any(|one| one.field == field && one.count > 1);
        if everywhere && several && !out.iter().any(|one: &Filter| one.field == field) {
            for (question, _) in asked.iter_mut() {
                question.filters.retain(|one| *one != condition);
            }
            let label = sentence(&spoken(column_of(&field)));
            out.push(Filter { field, label, set: Some(value) });
        }
    }
    out
}

/// The field and the one value of `Calendar[Year] = 2026`, `Shops[Region] = "North"` or `{ field, is: [value] }`.
pub fn one_value(request: &Request, condition: &Value) -> Option<(String, Value)> {
    if let Value::String(text) = condition {
        let (field, value) = text.split_once(" = ")?;
        let (field, value) = (field.trim(), value.trim());
        let quoted = value.strip_prefix('"').and_then(|rest| rest.strip_suffix('"'));
        let name = quoted.unwrap_or(value);
        // Anything longer, such as a second condition, is not for here.
        if !field.ends_with(']') || (quoted.is_none() && value.contains(' ')) || name.contains('"')
        {
            return None;
        }
        // As the answers give it, so that the filter knows its value again.
        let known = request.fields.iter().find(|one| one.field == field)?;
        let same = |one: &&Value| match one {
            Value::Object(_) => {
                one["name"] == name
                    || one["from"].as_str().and_then(|from| from.get(..7)) == Some(name)
            }
            Value::String(text) => text == name,
            Value::Number(number) => name.parse().ok() == Some(number.clone()),
            _ => false,
        };
        return known.values.iter().find(same).map(|one| (field.to_string(), one.clone()));
    }
    match (condition["field"].as_str(), condition["is"].as_array()?.as_slice()) {
        (Some(field), [value]) if condition.get("each").is_none() => {
            Some((field.to_string(), value.clone()))
        }
        _ => None,
    }
}

/// A condition as a title says it: `Saturday or Sunday`, `amount at least 200`. None for one that takes more words.
pub fn said(condition: &Value) -> Option<String> {
    let text = condition.as_str()?;
    if let Some((test, field)) = text.rsplit_once(" BY ")
        && !field.contains(['"', ' ', '('])
    {
        let ends = [">=", "<=", ">", "<"].iter().find_map(|sign| {
            let (metric, value) = test.split_once(sign)?;
            let words = match *sign {
                ">=" => "at least",
                "<=" => "at most",
                ">" => "above",
                _ => "below",
            };
            let (metric, value) = (metric.trim(), value.trim());
            let fine = value.parse::<f64>().is_ok() && !metric.contains(['(', '[', ' ']);
            fine.then(|| format!("{} {words} {value}", spoken(metric)))
        })?;
        return Some(format!("each {} with {ends}", spoken(column_of(field))));
    }
    let end = text.find(']')? + 1;
    let (field, rest) = (&text[..end], text[end..].trim());
    // The end of the data is not worth a title.
    if !field.contains('[')
        || field.contains(' ') && !field.contains("[")
        || field == "Calendar[Date]"
    {
        return None;
    }
    let plain = |value: &str| {
        let value = value.trim();
        let inside =
            value.strip_prefix('"').and_then(|rest| rest.strip_suffix('"')).unwrap_or(value);
        let fine = !inside.is_empty()
            && !inside.contains(['"', '(', ')', '['])
            && (inside.len() < value.len() || inside.parse::<f64>().is_ok());
        fine.then(|| inside.to_string())
    };
    if let Some(list) = rest.strip_prefix("IN (").and_then(|rest| rest.strip_suffix(')')) {
        let all: Vec<String> = list.split(',').map(plain).collect::<Option<_>>()?;
        return match all.as_slice() {
            [one] => Some(one.clone()),
            [some @ .., last] if some.len() < 3 => Some(format!("{} or {last}", some.join(", "))),
            _ => None,
        };
    }
    for (sign, words) in [
        (">=", "at least"),
        ("<=", "at most"),
        ("<>", "not"),
        (">", "above"),
        ("<", "below"),
        ("=", ""),
    ] {
        if let Some(value) = rest.strip_prefix(sign) {
            let value = plain(value)?;
            let name = spoken(column_of(field));
            return Some(match sign {
                "=" => value,
                "<>" => format!("not {value}"),
                _ => format!("{name} {words} {value}"),
            });
        }
    }
    None
}
