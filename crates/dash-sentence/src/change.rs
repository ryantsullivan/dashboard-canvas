//! One change to a sentence: what a drop, a menu or Claude does. The rest stays as it is, but for what cannot stay, and
//! that is said.

use serde::{Deserialize, Serialize};

use crate::chart::{by_rule, chart, unfit};
use crate::names::Names;
use crate::problem::{Code, Part, Problem, Result, group, problems, unknown_metric};
use crate::sentence::{Filter, Group, Metric, Order, Sentence, Show};
use crate::write::tidied;

/// In JSON the name of the change with what it needs: `{ "add_group": { "field": "Calendar[Month]" } }`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Change {
    /// After the others.
    AddMetric(Metric),
    /// In the place of the one there: another metric, or the same one as a change from last year.
    SetMetric(usize, Metric),
    RemoveMetric(usize),
    /// From one place to another. The first metric is what a chart is mostly about.
    MoveMetric(usize, usize),
    /// After the others, but a time goes before a field that is none, since charts run along the time.
    AddGroup(Group),
    SetGroup(usize, Group),
    RemoveGroup(usize),
    /// The first goes along the axis, and the second has the colors.
    MoveGroup(usize, usize),
    /// One small chart for each, or one chart again.
    SetEach(Option<Group>),
    /// By its name. Without one, a rule picks it.
    SetChart(Option<String>),
    /// In the place of those on the same field, or beside the others.
    SetFilter(Filter),
    /// In the place of the filter there.
    ReplaceFilter(usize, Filter),
    RemoveFilter(usize),
    SetTotal(bool),
    /// By a metric or a field, in the place of any order before. A field goes from its last value to its first.
    SetOrder(Option<By>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum By {
    Metric(usize, Order),
    GroupLastFirst(usize),
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Changed {
    pub sentence: Sentence,
    /// What else had to change, in sentences for the person.
    pub also: Vec<String>,
}

/// Does one change. It is refused, with the reason, when it would leave a widget that shows nothing or something that
/// does not fit. What was wrong before stays wrong, so a sentence with several problems is mended one by one.
pub fn change(sentence: &Sentence, change: &Change, names: &Names) -> Result<Changed> {
    let before = tidied(sentence, names)?;
    let mut after = before.clone();
    match change {
        Change::SetFilter(filter) => set_filter(filters(&mut after)?, filter, names),
        Change::ReplaceFilter(at, filter) => {
            *place(filters(&mut after)?, *at, "filter")? = filter.clone();
        }
        Change::RemoveFilter(at) => {
            let all = filters(&mut after)?;
            place(all, *at, "filter")?;
            all.remove(*at);
        }
        _ => match &mut after {
            Sentence::Show(show) => of_show(show, change, names)?,
            Sentence::Filter(control) => match change {
                Change::SetGroup(0, group) => control.by = group.clone(),
                Change::SetChart(look) => control.look.clone_from(look),
                _ => {
                    return Err(missing(
                        "A filter has only its field, how it looks and its values.",
                    ));
                }
            },
            Sentence::Set(set) => match change {
                Change::SetMetric(0, metric) => set.input.clone_from(&metric.metric),
                Change::SetChart(look) => set.look.clone_from(look),
                _ => return Err(only_input()),
            },
        },
    }
    let mut after = tidied(&after, names)?;
    let mut also = Vec::new();
    if let (Sentence::Show(old), Sentence::Show(show)) = (&before, &mut after) {
        if !matches!(change, Change::SetChart(_)) {
            also.extend(follow(old, show, names));
        }
        // A top by a formula of this widget goes on by the first metric when that formula is gone.
        let own: Vec<String> =
            show.metrics.iter().filter(|m| m.is.is_some()).map(|m| m.metric.clone()).collect();
        let had = |by: &String| old.metrics.iter().any(|m| m.is.is_some() && m.metric == *by);
        for top in show.by.iter_mut().chain(&mut show.each).filter_map(|group| group.top.as_mut()) {
            if top.by.as_ref().is_some_and(|by| had(by) && !own.contains(by)) {
                top.by = None;
                also.push(format!("The top {} now goes by the first metric.", top.count));
            }
        }
    }
    let known = problems(&before, names);
    let new = |problem: &Problem| !known.iter().any(|old| old.message == problem.message);
    match problems(&after, names).into_iter().find(new) {
        Some(problem) => Err(problem),
        None => Ok(Changed { sentence: after, also }),
    }
}

fn only_input() -> Problem {
    missing("An input has only its name and how it looks.")
}

fn filters(sentence: &mut Sentence) -> Result<&mut Vec<Filter>> {
    sentence.filters_mut().ok_or_else(only_input)
}

fn missing(message: impl Into<String>) -> Problem {
    Problem::new(Code::NoSuchPart, message)
}

fn place<'a, T>(all: &'a mut [T], at: usize, what: &str) -> Result<&'a mut T> {
    all.get_mut(at).ok_or_else(|| missing(format!("There is no such {what} in this widget.")))
}

fn step<T>(all: &mut Vec<T>, from: usize, to: usize, what: &str) -> Result<()> {
    place(all, from, what)?;
    place(all, to, what)?;
    let one = all.remove(from);
    all.insert(to, one);
    Ok(())
}

fn of_show(show: &mut Show, change: &Change, names: &Names) -> Result<()> {
    match change {
        Change::AddMetric(metric) => {
            if metric.order.is_some() {
                no_order(show);
            }
            show.metrics.push(metric.clone());
            // Said here, so that it is not mixed up with one that was wrong before.
            if let Some(problem) = unknown_metric(metric, names) {
                return Err(problem.on(Part::Metric(show.metrics.len() - 1)));
            }
        }
        Change::SetMetric(at, metric) => {
            place(&mut show.metrics, *at, "metric")?;
            if metric.order.is_some() {
                no_order(show);
            }
            show.metrics[*at] = metric.clone();
        }
        Change::RemoveMetric(at) => {
            place(&mut show.metrics, *at, "metric")?;
            if show.metrics.len() == 1 {
                return Err(missing("This is the only metric. Delete the widget to take it away."));
            }
            show.metrics.remove(*at);
        }
        Change::MoveMetric(from, to) => step(&mut show.metrics, *from, *to, "metric")?,
        Change::AddGroup(new) => {
            let mut new = new.clone();
            tidy(&mut new, names);
            if new.last_first {
                no_order(show);
            }
            if new.top.is_some() {
                no_top(show);
            }
            if let Some(problem) = group(&new, Some(show), names) {
                return Err(problem.on(Part::Group(show.by.len())));
            }
            let at = if time(&new, names) {
                show.by.iter().position(|own| !time(own, names))
            } else {
                None
            };
            show.by.insert(at.unwrap_or(show.by.len()), new);
        }
        Change::SetGroup(at, group) => {
            place(&mut show.by, *at, "field")?;
            if group.last_first {
                no_order(show);
            }
            if group.top.is_some() {
                no_top(show);
            }
            show.by[*at] = group.clone();
        }
        Change::RemoveGroup(at) => {
            place(&mut show.by, *at, "field")?;
            show.by.remove(*at);
        }
        Change::MoveGroup(from, to) => step(&mut show.by, *from, *to, "field")?,
        Change::SetEach(each) => {
            if each.as_ref().is_some_and(|each| each.last_first) {
                no_order(show);
            }
            if each.as_ref().is_some_and(|each| each.top.is_some()) {
                no_top(show);
            }
            show.each.clone_from(each);
        }
        Change::SetChart(new) => {
            // Without its ranges, each different number would have a bar of its own.
            let is = |name: &Option<String>| {
                name.as_deref().and_then(chart).is_some_and(|chart| chart.id == "histogram")
            };
            if is(&show.chart)
                && !is(new)
                && let Some(group) = show.by.first_mut()
            {
                group.ranges.get_or_insert_default();
            }
            show.chart.clone_from(new);
        }
        Change::SetTotal(total) => show.total = *total,
        Change::SetOrder(by) => {
            no_order(show);
            match by {
                None => {}
                Some(By::Metric(at, order)) => {
                    place(&mut show.metrics, *at, "metric")?.order = Some(*order);
                }
                Some(By::GroupLastFirst(at)) => {
                    place(&mut show.by, *at, "field")?.last_first = true;
                }
            }
        }
        // Done before, for both kinds of sentence.
        Change::SetFilter(_) | Change::ReplaceFilter(..) | Change::RemoveFilter(_) => {}
    }
    Ok(())
}

fn tidy(group: &mut Group, names: &Names) {
    let alone = Show { by: vec![group.clone()], ..Show::default() };
    if let Ok(Sentence::Show(mut show)) = tidied(&Sentence::Show(alone), names)
        && let Some(own) = show.by.pop()
    {
        *group = own;
    }
}

fn no_order(show: &mut Show) {
    show.metrics.iter_mut().for_each(|metric| metric.order = None);
    show.by.iter_mut().chain(&mut show.each).for_each(|group| group.last_first = false);
}

/// Only one field can have a top.
fn no_top(show: &mut Show) {
    show.by.iter_mut().chain(&mut show.each).for_each(|group| group.top = None);
}

fn time(group: &Group, names: &Names) -> bool {
    names.field(&group.field).is_some_and(|info| info.is_period())
}

/// The chart after a change. One that the rule picks goes on with the rule, and one that somebody chose stays as long
/// as it can show what is there.
fn follow(old: &Show, show: &mut Show, names: &Names) -> Option<String> {
    let now = chart(show.chart.as_deref()?)?;
    let ruled = by_rule(old, names).name == now.name;
    let why = unfit(now, show, names);
    let next = by_rule(show, names);
    if next.name == now.name || !ruled && why.is_none() {
        return None;
    }
    // What was wrong with the chart before is not what this change is about.
    if !ruled && unfit(now, old, names).is_some() {
        return None;
    }
    show.chart = Some(next.name.into());
    let why = why.map(|why| format!("{why} ")).unwrap_or_default();
    Some(format!("{why}It is now shown as {}.", next.words()))
}

/// A field has one filter, so picking another shop does not ask for rows that are of both.
fn set_filter(filters: &mut Vec<Filter>, filter: &Filter, names: &Names) {
    let field = |filter: &Filter| match filter {
        Filter::Field(filter) => {
            let mut group = Group { field: filter.field.clone(), ..Group::default() };
            tidy(&mut group, names);
            // Who has many orders is another question than who it is.
            Some((group.field, filter.each, filter.with.as_ref().map(|with| with.to_lowercase())))
        }
        _ => None,
    };
    let new = field(filter);
    let instead = |own: &Filter| match (own, &new) {
        (Filter::All { all }, Some((name, ..))) => {
            names.whole(all).iter().any(|field| field.to_string() == *name)
        }
        (Filter::All { all }, None) => matches!(filter, Filter::All { all: new } if new == all),
        (Filter::Formula { .. }, _) => own == filter,
        (Filter::Field(_), Some(_)) => field(own) == new,
        // “All shops” takes away what was picked of them.
        (Filter::Field(_), None) => match (filter, field(own)) {
            (Filter::All { all }, Some((name, ..))) => {
                names.whole(all).iter().any(|field| field.to_string() == name)
            }
            _ => false,
        },
    };
    let at = filters.iter().position(instead);
    filters.retain(|own| !instead(own));
    filters.insert(at.unwrap_or(filters.len()), filter.clone());
}
