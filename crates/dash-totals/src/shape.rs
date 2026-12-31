//! How the tables, their links and their dates hang together, and what opens into what. The second half says the same
//! as `clicks/src/mark.ts` and `clicks/src/page.ts`, which decide what a page asks after a click.

use std::collections::{HashMap, HashSet};

use canvas_metrics::{Engine, FieldName, Kind, Link, Ranges, TableData, Unit};

use crate::ask::Level;
use crate::walk::{CALENDAR, is_calendar, is_scenario, low};

/// All names in here are in lower case.
#[derive(Default)]
pub(crate) struct Shape {
    /// From many rows to one.
    pub links: Vec<Way>,
    /// The tables that a link from many to many brings together.
    both: Vec<(String, String)>,
    /// The date that each table goes by.
    pub dates: HashMap<String, FieldName>,
    pub kinds: HashMap<FieldName, Kind>,
    /// The names as they are written.
    pub written: HashMap<FieldName, FieldName>,
    /// With those that the model works out.
    pub columns: HashMap<String, Vec<FieldName>>,
    /// The columns that stand for a field in ranges, and which those are.
    pub ranges: HashMap<FieldName, Ranges>,
}

pub(crate) struct Way {
    pub link: Link,
    pub from: String,
    pub to: String,
    /// The link fits the rows, so numbers can go along it.
    pub fits: bool,
    /// Its two ends, when it has one field on each side.
    pub ends: Option<(FieldName, FieldName)>,
}

impl Shape {
    /// `worked` has the fields that the model works out, as tables of their own under the same names.
    pub fn new(engine: &mut Engine, tables: &[TableData], worked: &[TableData]) -> Shape {
        let mut shape = Shape::default();
        for table in tables {
            let more = worked.iter().filter(|one| one.name == table.name);
            let own: Vec<FieldName> = table
                .columns
                .iter()
                .chain(more.flat_map(|one| &one.columns))
                .map(|column| {
                    let name = FieldName { table: table.name.clone(), field: column.name.clone() };
                    let key = low(&name);
                    shape.kinds.insert(key.clone(), column.kind);
                    shape.written.insert(key.clone(), name);
                    key
                })
                .collect();
            shape.columns.insert(table.name.to_lowercase(), own);
        }
        let reports = engine.links();
        for link in &engine.model().links {
            // A pair with Calendar[Weekday] is no field that a value can be looked for in, but its rows are matched.
            if link.both {
                shape.both.push((link.from_table().to_lowercase(), link.to_table().to_lowercase()));
                continue;
            }
            let known = |f: &FieldName| is_calendar(f) || shape.kinds.contains_key(&low(f));
            if !link.from.iter().chain(&link.to).all(known) {
                continue;
            }
            let text = link.to_string();
            let fits = reports.iter().any(|r| r.link == text && r.problem.is_none());
            let ends = match (&link.from[..], &link.to[..]) {
                ([from], [to]) if !is_calendar(from) => Some((low(from), low(to))),
                _ => None,
            };
            shape.links.push(Way {
                from: link.from_table().to_lowercase(),
                to: link.to_table().to_lowercase(),
                link: link.clone(),
                fits,
                ends,
            });
        }
        let dates = engine.dates();
        shape.dates = dates.iter().map(|(t, date)| (t.to_lowercase(), low(date))).collect();
        shape
    }

    /// The tables that a table's rows lead to, itself among them.
    pub fn reach(&self, table: &str) -> HashSet<String> {
        self.found(table, false)
    }

    fn found(&self, table: &str, with_both: bool) -> HashSet<String> {
        let mut found = HashSet::from([table.to_string()]);
        let mut next = vec![table.to_string()];
        while let Some(at) = next.pop() {
            for way in self.links.iter().filter(|way| way.fits && way.from == at) {
                if found.insert(way.to.clone()) {
                    next.push(way.to.clone());
                }
            }
            for (a, b) in self.both.iter().filter(|_| with_both) {
                for to in [(a, b), (b, a)].into_iter().filter(|(a, _)| **a == at).map(|(_, b)| b) {
                    if found.insert(to.clone()) {
                        next.push(to.clone());
                    }
                }
            }
        }
        found
    }

    /// Whether a row of a table can have more than one value of a field. Totals by such a field do not add up, since a
    /// row counts under each of its values.
    pub fn is_many(&self, table: &str, field: &FieldName) -> bool {
        !self.both.is_empty()
            && !self.reach(table).contains(&field.table)
            && self.found(table, true).contains(&field.table)
    }

    /// Whether some table goes by this date.
    pub fn is_date(&self, field: &FieldName) -> bool {
        is_calendar(field) || self.dates.values().any(|date| date == field)
    }

    /// The field as it is written in the source.
    pub fn name(&self, field: &FieldName) -> FieldName {
        if is_calendar(field) || is_scenario(field) {
            // Calendar[Month of year]
            let first = |text: &str| text[..1].to_uppercase() + &text[1..];
            return FieldName { table: first(&field.table), field: first(&field.field) };
        }
        self.written.get(field).unwrap_or(field).clone()
    }

    /// The fields that a value can also be looked for in, the likeliest first: `sameAs` in `clicks/`.
    pub fn same(&self, level: &Level) -> Vec<Level> {
        if self.dates.get(&level.field.table) == Some(&level.field) {
            let unit = level.each.unwrap_or(Unit::Day);
            return vec![level.clone(), calendar(unit)];
        }
        if level.each.is_some() {
            return vec![level.clone()];
        }
        let mut found = vec![level.field.clone()];
        let mut at = 0;
        while at < found.len() {
            for (many, one) in self.links.iter().filter_map(|way| way.ends.as_ref()) {
                for (a, b) in [(many, one), (one, many)] {
                    if *a == found[at] && !found.contains(b) {
                        found.push(b.clone());
                    }
                }
            }
            at += 1;
        }
        let is_end = |field: &FieldName| {
            self.links.iter().any(|way| way.ends.as_ref().is_some_and(|(_, to)| to == field))
        };
        found[1..].sort_by_key(is_end);
        found.into_iter().map(|field| Level { field, each: None }).collect()
    }
}

/// A key counts as the field that it leads to.
pub(crate) fn canonical(links: &[Link], field: &FieldName) -> FieldName {
    let mut field = low(field);
    for _ in 0..links.len() {
        let next = links
            .iter()
            .find(|link| !link.both && link.from.len() == 1 && low(&link.from[0]) == field);
        let Some(link) = next else { break };
        field = low(&link.to[0]);
    }
    field
}

const UNITS: [Unit; 5] = [Unit::Year, Unit::Quarter, Unit::Month, Unit::Week, Unit::Day];
const NAMES: [&str; 5] = ["year", "quarter", "month", "week", "date"];

fn calendar(unit: Unit) -> Level {
    let at = UNITS.iter().position(|one| *one == unit).unwrap_or(4);
    let field = FieldName { table: CALENDAR.into(), field: NAMES[at].into() };
    Level { field, each: None }
}

/// A stretch of time, and the field that it belongs to.
fn time_of(level: &Level) -> Option<(FieldName, usize)> {
    if let Some(each) = level.each {
        return Some((level.field.clone(), UNITS.iter().position(|unit| *unit == each)?));
    }
    if !is_calendar(&level.field) {
        return None;
    }
    let at = NAMES.iter().position(|name| *name == level.field.field)?;
    Some((FieldName { table: CALENDAR.into(), field: String::new() }, at))
}

fn finer(level: &Level) -> Option<Level> {
    let (_, at) = time_of(level)?;
    let unit = *UNITS.get(at + 1)?;
    Some(match level.each {
        Some(_) => Level { field: level.field.clone(), each: Some(unit) },
        None => calendar(unit),
    })
}

/// Whether a value of the lower level says already which value of the upper one it is in.
fn says_already(lower: &Level, upper: &Level) -> bool {
    let (Some((a, low)), Some((b, up))) = (time_of(lower), time_of(upper)) else { return false };
    a == b && (low == 4 || (low != 3 && up != 3))
}

/// The levels of a trail that a question has to name beside the lowest.
pub(crate) fn needed(above: &[Level], lowest: &Level) -> Vec<Level> {
    let lower = |i: usize| above[i + 1..].iter().chain([lowest]);
    let is_needed = |(i, upper): (usize, &Level)| {
        (!lower(i).any(|one| says_already(one, upper))).then(|| upper.clone())
    };
    above.iter().enumerate().filter_map(is_needed).collect()
}

/// What each value of a level opens into, one after the other, down to the lowest.
pub(crate) fn chain(
    levels: &[Vec<FieldName>],
    shown: &[Level],
    start: &Level,
    reaches: &dyn Fn(&FieldName) -> bool,
) -> Vec<Level> {
    let mut trail = vec![start.clone()];
    loop {
        let at = &trail[trail.len() - 1];
        let is_new = |level: &Level| !shown.contains(level) && !trail.contains(level);
        let next = if time_of(at).is_some() {
            let mut next = finer(at);
            while let Some(level) = next.take_if(|level| !is_new(level)) {
                next = finer(&level);
            }
            next
        } else {
            levels.iter().find_map(|fields| {
                let own = fields.iter().position(|field| low(field) == at.field)?;
                let below = fields[own + 1..].iter().map(|f| Level { field: low(f), each: None });
                below.into_iter().find(|level| is_new(level) && reaches(&level.field))
            })
        };
        match next {
            Some(level) => trail.push(level),
            None => return trail,
        }
    }
}
