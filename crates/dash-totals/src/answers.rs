//! Saved answers, for what cannot be put together from totals.
//!
//! The median of a year does not follow from those of its months, and a customer who bought in two shops is one
//! customer. So these are asked while the rows are still there: as the page opens, for each single thing that can
//! be picked on it, and for each bar that can be opened. Whatever is not among them gets no number at all.

use std::collections::{BTreeMap, HashSet};

use canvas_metrics::{
    Asked, Behind, FieldName, Filter, Group, GroupWith, Own, Picked, Question, Result, Value,
};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

use crate::ask::{Level, Page};
use crate::needs::{
    Asking, Needs, Source, count_of, filter_key, formula, level_of, parts_of, value_key, way,
};
use crate::shape::{Shape, needed};
use crate::walk::{key, low};

/// The most answers that are worked out for one widget.
const MOST: usize = 600;
/// Totals of fewer rows than this can give somebody away.
pub(crate) const FEW: usize = 5;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(crate) struct Answers {
    /// By what was asked, see [`question_key`].
    pub all: BTreeMap<String, Json>,
    /// For each formula that has saved answers: the fields by which it can be divided and filtered.
    pub follows: BTreeMap<String, HashSet<FieldName>>,
    /// Those among them that a row can have several values of, which totals never have.
    pub many: BTreeMap<String, HashSet<FieldName>>,
}

/// What came of one widget.
pub(crate) struct Came {
    pub id: String,
    /// What it cannot follow, although it could with the rows.
    pub not: Vec<FieldName>,
    pub answers: usize,
    pub small: usize,
    /// What its answers name.
    pub fields: Vec<FieldName>,
}

/// One text for questions that have the same answer but for its order and its length.
pub(crate) fn question_key(question: &Question) -> Result<String> {
    let mut out = String::new();
    for asked in &question.metrics {
        let name = match asked {
            Asked::Named(name) => name,
            Asked::Own(own) => &own.name,
        };
        out.push_str(&format!("{} = {}\n", name.to_lowercase(), key(&formula(asked)?)));
    }
    for group in &question.by {
        out.push_str(&format!("by {}\n", level_key(&level_of(group))));
    }
    let mut filters = Vec::new();
    for filter in &question.filters {
        filters.extend(parts_of(filter)?.iter().map(|one| filter_key(one).0));
    }
    filters.sort_unstable();
    filters.dedup();
    for filter in filters {
        out.push_str(&format!("where {filter}\n"));
    }
    if let Some(top) = &question.top {
        let (field, by) = (low(&top.field), top.by.to_lowercase());
        out.push_str(&format!("top {} {field} {by} {} {}\n", top.count, top.lowest, top.rest));
    }
    let mut moved: Vec<_> = question.inputs.iter().collect();
    moved.sort_by_key(|(name, _)| name.to_lowercase());
    for (name, to) in moved {
        out.push_str(&format!("with {} {}\n", name.to_lowercase(), value_key(to)));
    }
    if question.every_period {
        out.push_str("every period\n");
    }
    if let Some(day) = question.as_of {
        out.push_str(&format!("as of {day}\n"));
    }
    Ok(out)
}

fn level_key(level: &Level) -> String {
    format!("{} {:?}", level.field, level.each)
}

fn group(shape: &Shape, level: &Level) -> Group {
    let field = shape.name(&level.field);
    match level.each {
        Some(_) => Group::With(GroupWith { field, each: level.each, ranges: None }),
        None => match shape.ranges.get(&level.field) {
            Some(ranges) => Group::With(GroupWith { field, each: None, ranges: Some(*ranges) }),
            None => Group::Field(field),
        },
    }
}

/// Values that can be picked together, as filters of the one who follows.
struct Pins {
    ways: Vec<Level>,
    filters: Vec<Vec<Filter>>,
}

fn pins(
    source: &mut Source,
    asking: &Asking,
    levels: &[Level],
    metrics: &[Asked],
    filters: &[Filter],
) -> Result<Option<Pins>> {
    let shape = source.shape;
    let ways: Option<Vec<Level>> =
        levels.iter().map(|level| way(shape, level, &asking.fields)).collect();
    let Some(ways) = ways else { return Ok(None) };
    let answer = source.engine.ask(&Question {
        metrics: metrics.to_vec(),
        by: levels.iter().map(|level| group(shape, level)).collect(),
        filters: filters.to_vec(),
        limit: Some(MOST + 1),
        ..Question::default()
    })?;
    let mut all = Vec::new();
    for row in answer.rows {
        let values = &row[..levels.len()];
        if values.iter().any(|value| matches!(value, Value::Error(_) | Value::Rest(_))) {
            continue;
        }
        let one = |(way, value): (&Level, &Value)| {
            Filter::Picked(Picked {
                field: shape.name(&way.field),
                each: way.each,
                is: vec![serde_json::to_value(value).unwrap_or_default()],
            })
        };
        all.push(ways.iter().zip(values).map(one).collect());
    }
    Ok(Some(Pins { ways, filters: all }))
}

/// The questions that a widget asks after its own bars were opened, as `inner` and `totalOf` in `clicks/` have them.
fn opened(shape: &Shape, asking: &Asking) -> Vec<(Vec<Level>, Question)> {
    let question = &asking.question;
    let mut out = Vec::new();
    for (at, chain) in asking.chains.iter().enumerate() {
        let top = question.top.as_ref().filter(|top| low(&top.field) != chain[0].field);
        let deeper = |inner: Vec<Level>| {
            let mut by = question.by.clone();
            by.splice(at..=at, inner.iter().map(|level| group(shape, level)));
            let order = Vec::new();
            Question { by, top: top.cloned(), order, limit: None, total: false, ..question.clone() }
        };
        if question.top.as_ref().is_some_and(|top| top.rest) && top.is_none() {
            out.push((vec![chain[0].clone()], deeper(vec![chain[0].clone()])));
        }
        for i in 0..chain.len() {
            let mut inner = needed(&chain[..i], &chain[i]);
            inner.push(chain[i].clone());
            if i > 0 {
                out.push((inner.clone(), deeper(inner.clone())));
            }
            // The total of a bar, for a widget that shows one.
            if question.total && i + 1 < chain.len() {
                let by = inner.iter().map(|level| group(shape, level)).collect();
                let total = Question {
                    metrics: question.metrics.clone(),
                    filters: question.filters.clone(),
                    as_of: question.as_of,
                    by,
                    ..Question::default()
                };
                out.push((Vec::new(), total));
            }
        }
    }
    out
}

struct Work<'a, 'b> {
    source: &'a mut Source<'b>,
    out: &'a mut Answers,
    came: Came,
    homes: Vec<String>,
    /// The totals answer what goes over no link from many to many.
    adds: bool,
    left: usize,
}

impl Work<'_, '_> {
    /// Asks for all of them, or for none when they are too many.
    fn save(&mut self, question: &Question, picks: &[Vec<Filter>]) -> Result<bool> {
        let by = question.by.iter().map(|group| level_of(group).field);
        let (by, shape): (Vec<_>, _) = (by.collect(), self.source.shape);
        let is_far = |field: &FieldName| self.homes.iter().any(|home| shape.is_many(home, field));
        let is_wanted = |pick: &&Vec<Filter>| {
            let mut fields = pick.iter().flat_map(|one| filter_key(one).1).chain(by.clone());
            !self.adds || fields.any(|field| is_far(&field))
        };
        let picks: Vec<_> = picks.iter().filter(is_wanted).collect();
        if picks.len() > self.left {
            return Ok(false);
        }
        for pick in picks {
            let mut one = question.clone();
            one.filters.extend(pick.iter().cloned());
            one.order.clear();
            one.limit = None;
            one.total = true;
            let key = question_key(&one)?;
            if self.out.all.contains_key(&key) {
                continue;
            }
            // Two scenarios at once have no numbers with the rows either.
            let Ok(answer) = self.source.engine.ask(&one) else { continue };
            if answer.more > 0 {
                return Ok(false);
            }
            self.left -= 1;
            self.came.answers += 1;
            self.came.small += self.few(&one)?;
            self.out.all.insert(key, serde_json::to_value(answer).unwrap_or_default());
        }
        Ok(true)
    }

    /// How many of the numbers stand for few rows.
    fn few(&mut self, question: &Question) -> Result<usize> {
        let count = |home: &String| {
            let is = count_of(self.source.shape, home).to_string();
            Asked::Own(Own { name: format!("rows of {home}"), is })
        };
        let rows = Question {
            metrics: self.homes.iter().map(count).collect(),
            by: question.by.clone(),
            filters: question.filters.clone(),
            ..Question::default()
        };
        let is_few = |value: &Value| matches!(value, Value::Number(n) if (1.0..FEW as f64).contains(&n.to_f64()));
        let answer = self.source.engine.ask(&rows)?;
        Ok(answer.rows.iter().filter(|row| row.iter().skip(question.by.len()).any(is_few)).count())
    }
}

/// Every widget with something that cannot be added up, with as many answers as there is room for.
pub(crate) fn save(
    source: &mut Source,
    needs: &Needs,
    page: &Page,
) -> Result<(Answers, Vec<Came>)> {
    let mut out = Answers::default();
    let mut all = Vec::new();
    let mut fails: BTreeMap<String, HashSet<FieldName>> = BTreeMap::new();
    for (i, asking) in needs.askings.iter().enumerate().filter(|(_, one)| one.saved) {
        let shape = source.shape;
        let mut single: Vec<Pins> = Vec::new();
        let mut start: Vec<Filter> = Vec::new();
        let (mut free, mut held): (HashSet<FieldName>, HashSet<FieldName>) = Default::default();
        if !asking.ignores {
            let others = needs.askings.iter().enumerate();
            for (_, other) in
                others.filter(|(j, other)| *j != i && !other.still && !asking.no_clicks)
            {
                let mut marks: Vec<Vec<Level>> = Vec::new();
                for chain in &other.chains {
                    for at in 0..chain.len() {
                        let mut mark = needed(&chain[..at], &chain[at]);
                        mark.push(chain[at].clone());
                        marks.push(mark);
                    }
                }
                // A bar of a chart with two groups stands for both.
                if other.chains.len() > 1 {
                    marks.push(other.chains.iter().map(|chain| chain[0].clone()).collect());
                }
                for mark in marks {
                    if asking.leaves_out(shape, &mark) {
                        continue;
                    }
                    let of = &other.question;
                    let found = pins(source, asking, &mark, &of.metrics, &of.filters)?;
                    add(&mut single, found);
                }
            }
            for one in &page.filters {
                let level = Level { field: low(&one.field), each: one.each };
                if asking.leaves_out(shape, std::slice::from_ref(&level)) {
                    continue;
                }
                let Some(way) = way(shape, &level, &asking.fields) else { continue };
                if let Some(filter) = &one.start {
                    held.insert(way.field.clone());
                    start.push(match filter {
                        Filter::Picked(picked) => Filter::Picked(Picked {
                            field: shape.name(&way.field),
                            each: way.each,
                            is: picked.is.clone(),
                        }),
                        filter => filter.clone(),
                    });
                }
                if one.free {
                    free.insert(way.field);
                    continue;
                }
                let rows = count_of(shape, &asking.homes[0]).to_string();
                let rows = Asked::Own(Own { name: "rows".into(), is: rows });
                let found = pins(source, asking, &[level], &[rows], &[])?;
                add(&mut single, found);
            }
        }
        let homes = asking.homes.clone();
        let came = Came {
            id: asking.id.clone(),
            not: Vec::new(),
            answers: 0,
            small: 0,
            fields: Vec::new(),
        };
        let mut work = Work { source, out: &mut out, came, homes, adds: asking.adds, left: MOST };
        let bases: Vec<Vec<Filter>> =
            if start.is_empty() { vec![Vec::new()] } else { vec![Vec::new(), start] };
        let with = |base: &[Filter], picks: &[Vec<Filter>]| -> Vec<Vec<Filter>> {
            let one = |pick: &Vec<Filter>| base.iter().chain(pick).cloned().collect();
            picks.iter().map(one).collect()
        };
        work.save(&asking.question, &bases)?;
        let (mut done, mut failed) = (held.clone(), HashSet::new());
        let opened = opened(shape, asking);
        for (levels, question) in &opened {
            let isthere = work.save(question, &bases)?;
            let fields = levels.iter().map(|level| level.field.clone());
            if isthere { done.extend(fields) } else { failed.extend(fields) }
        }
        single.sort_by_key(|pins| pins.filters.len());
        let mut fit: Vec<&Pins> = Vec::new();
        for pins in &single {
            let picks: Vec<_> = bases.iter().flat_map(|base| with(base, &pins.filters)).collect();
            let fits = work.save(&asking.question, &picks)?;
            let mut fields = pins.ways.iter().map(|level| level.field.clone());
            if fits {
                done.extend(fields);
                fit.push(pins);
            } else {
                // The levels above can still be followed.
                failed.extend(fields.next_back());
            }
        }
        // As far as there is room: an opened bar after something was picked elsewhere, and two things at once.
        for (_, question) in &opened {
            for pins in &fit {
                work.save(question, &pins.filters)?;
            }
        }
        for (at, a) in fit.iter().enumerate() {
            for b in fit[at + 1..].iter().filter(|b| b.ways != a.ways) {
                if a.filters.len() * b.filters.len() <= work.left {
                    let pairs: Vec<_> =
                        a.filters.iter().flat_map(|one| with(one, &b.filters)).collect();
                    work.save(&asking.question, &pairs)?;
                }
            }
        }
        failed.extend(free.into_iter().filter(|field| !done.contains(field)));
        // What a filter holds as the page opens is there, also where not every other pick is. Those are refused.
        done.retain(|field| held.contains(field) || !failed.contains(field));
        let mut came = work.came;
        let groups = asking.question.by.iter().map(|group| level_of(group).field);
        came.fields = groups.chain(done.iter().cloned()).collect();
        for list in [&mut came.fields, &mut came.not] {
            list.sort_by_key(|field| field.to_string());
            list.dedup();
        }
        came.not = failed.into_iter().collect();
        came.not.sort_by_key(|field| field.to_string());
        for x in &asking.metrics {
            // One that leaves a filter out says nothing of whether the others can follow it.
            out.follows.entry(key(x)).or_default().extend(done.iter().cloned());
            let not = came.not.iter().filter(|field| !held.contains(field));
            fails.entry(key(x)).or_default().extend(not.cloned());
        }
        all.push(came);
    }
    for (formula, not) in fails {
        if let Some(own) = out.follows.get_mut(&formula) {
            own.retain(|field| !not.contains(field));
        }
    }
    for asking in &needs.askings {
        for x in &asking.metrics {
            let Some(own) = out.follows.get(&key(x)) else { continue };
            let is_far = |field: &&FieldName| {
                asking.homes.iter().any(|home| source.shape.is_many(home, field))
            };
            let far: HashSet<_> = own.iter().filter(is_far).cloned().collect();
            if !far.is_empty() {
                out.many.insert(key(x), far);
            }
        }
    }
    Ok((out, all))
}

fn add(all: &mut Vec<Pins>, new: Option<Pins>) {
    let Some(new) = new else { return };
    match all.iter_mut().find(|pins| pins.ways == new.ways) {
        Some(own) => {
            let key = |pick: &Vec<Filter>| -> Vec<String> {
                pick.iter().map(|filter| filter_key(filter).0).collect()
            };
            let known: HashSet<_> = own.filters.iter().map(key).collect();
            own.filters.extend(new.filters.into_iter().filter(|pick| !known.contains(&key(pick))));
        }
        None => all.push(new),
    }
}

/// The rows behind a number, asked of the totals.
pub(crate) fn which(metric: String, filters: Vec<Filter>, cell: FieldName) -> Behind {
    Behind {
        metric: Some(Asked::Own(Own { name: "rows".into(), is: metric })),
        filters,
        fields: vec![cell],
        limit: usize::MAX,
        ..Behind::default()
    }
}
