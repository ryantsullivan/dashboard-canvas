//! Which chart answers a question, and how it starts.
//!
//! The ids and the settings are those of `canvas-chart-file` (`docs/CHARTS.md` in canvas-design). Only settings
//! that differ from what the chart does by itself are given.

use serde_json::{Map, Value, json};

use crate::request::{Aim, Order, Question, Top, Wanted};
use crate::shape::{Along, Shape};

/// A chart that is drawn. Those of later rounds come in here when they are.
struct Drawn {
    id: &'static str,
    /// As in "as a pie".
    called: &'static str,
    /// The most categories that it can show.
    most: usize,
    /// The most series.
    series: usize,
    /// Its parts make up a whole.
    whole: bool,
    /// Its categories need an order.
    ordered: bool,
    /// Groups, and metrics, that it needs.
    needs: (usize, usize),
}

const fn drawn(
    id: &'static str,
    called: &'static str,
    needs: (usize, usize),
    most: usize,
    series: usize,
) -> Drawn {
    Drawn { id, called, most, series, whole: false, ordered: false, needs }
}

impl Drawn {
    const fn whole(mut self) -> Self {
        self.whole = true;
        self
    }

    const fn ordered(mut self) -> Self {
        self.ordered = true;
        self
    }
}

const ANY: usize = usize::MAX;

/// The limits are those of the shared list, where it says when a chart would mislead.
const DRAWN: &[Drawn] = &[
    drawn("columns", "columns", (1, 1), 30, 4),
    drawn("bars", "bars", (1, 1), 40, 4),
    drawn("stacked", "stacked columns", (2, 1), 30, 6).whole(),
    drawn("stacked-share", "stacks to 100%", (2, 1), 30, 6).whole(),
    drawn("line", "a line", (1, 1), ANY, 7).ordered(),
    drawn("area", "an area", (1, 1), ANY, 2).ordered(),
    drawn("stacked-area", "a stacked area", (2, 1), ANY, 6).whole().ordered(),
    drawn("combo", "columns and a line", (1, 2), 30, 4).ordered(),
    drawn("pie", "a pie", (1, 1), 6, 1).whole(),
    drawn("doughnut", "a doughnut", (1, 1), 6, 1).whole(),
    drawn("waterfall", "a waterfall", (1, 1), 20, 1),
    drawn("funnel", "a funnel", (1, 1), 10, 1),
    drawn("scatter", "a scatter", (1, 2), ANY, 8),
    drawn("bubbles", "bubbles", (1, 3), 60, 8),
    drawn("table", "a table", (1, 1), ANY, ANY),
    drawn("cross-tab", "a cross-tab", (2, 1), ANY, ANY),
    drawn("heat-table", "a heat table", (2, 1), ANY, ANY),
    drawn("number", "a big number", (0, 1), ANY, 1),
    drawn("target", "bars with a target", (1, 2), 30, 1),
    drawn("slope", "before and after", (2, 1), 2, 12).ordered(),
    drawn("dots", "dots", (1, 1), 40, 4),
    drawn("back-to-back", "bars back to back", (2, 1), 40, 2),
    drawn("pareto", "a Pareto", (1, 1), 30, 1).whole(),
    drawn("range-bars", "range bars", (1, 2), 30, 4),
    drawn("steps", "steps", (1, 1), ANY, 5).ordered(),
    drawn("histogram", "a histogram", (1, 1), 100, 1),
    drawn("stacks-in-groups", "stacks in groups", (3, 1), 40, 6).whole(),
];

fn find(id: &str) -> Option<&'static Drawn> {
    DRAWN.iter().find(|chart| chart.id == id)
}

/// A chart, as it goes on the page.
#[derive(Clone, Debug)]
pub struct Choice {
    pub chart: &'static str,
    pub why: String,
    /// The question as this chart asks it.
    pub question: Question,
    pub settings: Map<String, Value>,
    /// What each field and metric does in it, by the names of the shared list.
    pub fields: Vec<(&'static str, String)>,
    /// What the person should know.
    pub notes: Vec<String>,
}

/// More bars than this are cut to the ten that matter. Up to here all of them fit, and people who compare their shops
/// want to see each one.
const BARS: usize = 16;
/// More months than this make an area of stacked columns.
const STACKS: usize = 12;
const TOP_BARS: usize = 10;
/// A pie with more parts gets the five largest and the rest.
const SLICES: usize = 6;
/// More lines than this cross too often to follow.
const LINES: usize = 5;
/// A table with more rows shows the first ones.
const TABLE: usize = 25;

/// The groups of a chart: the one along its axis, and the one that has a color or a column for each.
#[derive(Clone, Copy)]
struct Roles {
    axis: usize,
    series: Option<usize>,
}

fn roles(shape: &Shape) -> Roles {
    if shape.groups.len() != 2 {
        return Roles { axis: 0, series: None };
    }
    let count = |n: usize| shape.groups[n].count;
    // Time runs along the axis. Of two others, the one with more values does, and the first of equals.
    let axis = shape.time().unwrap_or(usize::from(count(1) > count(0)));
    Roles { axis, series: Some(1 - axis) }
}

/// Why this chart would say something wrong, or cannot be made of the question at all.
fn misleads(chart: &Drawn, shape: &Shape) -> Option<String> {
    let groups = shape.groups.len();
    let (needs, metrics) = chart.needs;
    let fits = match chart.id {
        "table" => groups >= 1,
        _ => groups == needs || (groups == 2 && needs == 1 && chart.series > 1),
    };
    if !fits || shape.metrics.len() < metrics {
        return Some("The question has other parts than that chart".into());
    }
    if chart.id == "stacks-in-groups" {
        // A shop stands in its own region only, so the answer says how many bars there are.
        let series = shape.groups[2].count;
        if shape.metrics[0].filled.div_ceil(series.max(1)) > chart.most {
            return Some(format!("There are more than {} bars to compare", chart.most));
        }
        if series > chart.series {
            return Some(format!("There are more than {} series", chart.series));
        }
    } else if groups > 0 {
        let Roles { axis, series } = roles(shape);
        if shape.groups[axis].count > chart.most {
            return Some(format!("There are more than {} parts to compare", chart.most));
        }
        if series.is_some_and(|n| shape.groups[n].count > chart.series) {
            return Some(format!("There are more than {} series", chart.series));
        }
        if chart.id == "back-to-back" && series.is_none_or(|n| shape.groups[n].count != 2) {
            return Some("It takes two to stand back to back".into());
        }
        if chart.ordered && shape.groups[axis].along == Along::Names {
            return Some("The categories have no order of their own".into());
        }
    }
    if chart.id == "histogram" && !shape.groups[0].in_ranges {
        return Some("A histogram goes by a number".into());
    }
    let shown = &shape.metrics[0];
    if chart.whole && !shown.adds_up {
        return Some("The values are not parts of one whole".into());
    }
    if shown.below_zero && (chart.whole || matches!(chart.id, "funnel" | "back-to-back")) {
        return Some("Some values are below zero".into());
    }
    None
}

/// The chart for a question, by what it is asked for and what its answer looks like.
fn pick(aim: Option<Aim>, shape: &Shape) -> (&'static str, String) {
    use Aim::*;
    let metrics = shape.metrics.len();
    let first = &shape.metrics[0];
    // Asks whether the usual chart for an aim says something true here, and otherwise goes on.
    let can = |id: &str| find(id).is_some_and(|chart| misleads(chart, shape).is_none());
    let is = |id: &'static str, why: &str| (id, why.to_string());
    match shape.groups.as_slice() {
        [] => match aim {
            Some(Target) => is("number", "One number beside its target"),
            Some(Change) => is("number", "One number, and how it moved"),
            _ => is("number", "One number answers it"),
        },
        [axis] => {
            let time = axis.along == Along::Time;
            match aim {
                Some(Exact) => return is("table", "The exact numbers were asked for"),
                _ if axis.in_ranges && can("histogram") && metrics == 1 => {
                    return is("histogram", "It shows how the numbers are spread");
                }
                Some(Target) if can("target") => return is("target", "Each has a target to reach"),
                Some(Steps) if first.adds_up && can("waterfall") => {
                    return is("waterfall", "The steps add up to the whole difference");
                }
                Some(Stages) if can("funnel") => {
                    return is("funnel", "Fewer are left at each stage");
                }
                Some(Together) if first.filled >= 5 => match metrics {
                    2 => return is("scatter", "It shows whether two numbers go together"),
                    3 if can("bubbles") => {
                        return is("bubbles", "Two numbers against each other, and a size");
                    }
                    _ => {}
                },
                Some(Parts | Mix) if !time && can("doughnut") => {
                    return is("doughnut", "A few parts of one whole");
                }
                _ => {}
            }
            if metrics > 1 && !shape.one_axis() {
                return match metrics {
                    2 if time && can("combo") => is("combo", "An amount and a rate over time"),
                    _ => is("table", "The numbers have different units"),
                };
            }
            if metrics > if time { LINES } else { 2 } {
                return is("table", "There are many numbers for each");
            }
            if time {
                let few = axis.count <= 8 && first.adds_up && metrics == 1;
                return if can("columns") && (few || first.below_zero || axis.count < 3) {
                    is("columns", "A few amounts over time")
                } else {
                    is("line", "It shows how it goes over time")
                };
            }
            if (axis.along == Along::Ordered || (axis.count <= 6 && axis.longest <= 12))
                && can("columns")
            {
                return is("columns", "A few things to compare");
            }
            is("bars", "The largest first, with room for the names")
        }
        // Each tour has one kind, so there is one dot for each tour, in the color of its kind.
        [one, two]
            if aim == Some(Together)
                && first.filled >= 5
                && first.filled == one.count.max(two.count)
                && one.count.min(two.count) <= 8
                && (metrics == 2 || metrics == 3 && can("bubbles")) =>
        {
            let id = if metrics == 2 { "scatter" } else { "bubbles" };
            is(id, "It shows whether the numbers go together, with a color for each group")
        }
        [_, _] if metrics == 1 && aim != Some(Pattern) && shape.describes() => {
            is("table", "One row for each, with what it belongs to")
        }
        [_, _] if metrics > 1 => is("table", "Several numbers by two things"),
        [_, _] => {
            let Roles { axis, series } = roles(shape);
            let axis = &shape.groups[axis];
            let series = &shape.groups[series.unwrap_or(0)];
            let time = axis.along == Along::Time;
            match aim {
                Some(Exact) => return is("cross-tab", "The exact numbers, by two things"),
                Some(Pattern) => return is("heat-table", "It shows where it is high and low"),
                Some(Mix) if can("stacked-share") => {
                    return is("stacked-share", "It shows how the mix differs");
                }
                Some(Parts) if time && axis.count > STACKS && can("stacked-area") => {
                    return is("stacked-area", "A total and its parts over time");
                }
                Some(Parts) if can("stacked") => return is("stacked", "Totals and their parts"),
                _ => {}
            }
            if time {
                return if axis.count == 2 && can("slope") {
                    is("slope", "Two moments side by side")
                } else {
                    is("line", "One line for each over time")
                };
            }
            if series.count <= 3 && axis.count <= 6 && can("columns") {
                return is("columns", "A few groups side by side");
            }
            is("heat-table", "Many numbers by two things, so the color shows where it is high")
        }
        _ => is("table", "It is divided by three things or more"),
    }
}

/// The chart for one question, whose answer has this shape.
pub fn choose(wanted: &Wanted, shape: &Shape) -> Choice {
    let mut notes = Vec::new();
    let mut picked = pick(wanted.aim, shape);
    // Only a table can color a number by a limit.
    if !wanted.limits.is_empty() && !shape.groups.is_empty() {
        picked = ("table", "Its numbers have a color by a limit".into());
    }
    if let Some(id) = &wanted.chart {
        match find(id) {
            None => notes.push(format!(
                "\"{}\" asks for a chart that is not drawn yet ({id}). It is {} for now.",
                wanted.asks,
                called(picked.0)
            )),
            Some(chart) => {
                // Too many parts are no reason: the largest five and the rest say the same.
                let few = shape.groups.len() == 1 && shape.groups[0].count > chart.most;
                match misleads(chart, shape) {
                    Some(why) if !(few && chart.whole && shape.metrics[0].adds_up) => {
                        let kept = called(picked.0);
                        let asked = chart.called;
                        notes.push(format!("{why}, so it is {kept} and not {asked}."));
                    }
                    _ => picked = (chart.id, "You asked for it".into()),
                }
            }
        }
    }
    let (chart, why) = picked;
    if !wanted.limits.is_empty() && chart != "table" {
        notes.push(format!(
            "The limits of \"{}\" are left out: only a table has colors by a limit, and it is {}.",
            wanted.asks,
            called(chart)
        ));
    }
    if wanted.aim == Some(Aim::Together) && !matches!(chart, "scatter" | "bubbles") {
        notes.push(format!(
            "\"{}\" is {} and not a scatter: that needs two or three metrics by one field with five values or \
             more, and at most one more field that groups them.",
            wanted.asks,
            called(chart)
        ));
    }
    let whole = find(chart).is_some_and(|chart| chart.whole);
    if matches!(wanted.aim, Some(Aim::Parts | Aim::Mix)) && !whole && wanted.chart.is_none() {
        let best = match (wanted.aim, shape.groups.len()) {
            (Some(Aim::Mix), 2) => Some("stacked-share"),
            (Some(Aim::Parts), 2) => Some("stacked"),
            (_, 1) => Some("doughnut"),
            _ => None,
        };
        let why = best.and_then(find).and_then(|chart| misleads(chart, shape));
        notes.push(format!(
            "\"{}\" asks for shares, and it is {}{}. A metric with `SHARE OF TOTAL` shows shares in any chart.",
            wanted.asks,
            called(chart),
            why.map_or(String::new(), |why| format!(": {}", crate::words::spoken(&why))),
        ));
    }
    let mut choice = Choice {
        chart,
        why,
        question: Question { total: false, every_period: false, ..wanted.question.clone() },
        settings: Map::new(),
        fields: Vec::new(),
        notes,
    };
    start(&mut choice, wanted, shape);
    choice
}

fn called(id: &str) -> &'static str {
    find(id).map_or("a chart", |chart| chart.called)
}

/// The order, the cut to the largest, the settings and the fields of the chart that was chosen.
fn start(choice: &mut Choice, wanted: &Wanted, shape: &Shape) {
    let metrics = &shape.metrics;
    let first = &metrics[0];
    let own_order = !wanted.question.order.is_empty();
    let own_top = wanted.question.top.is_some() || wanted.question.limit.is_some();
    let largest_first = || vec![Order { by: first.name.clone(), down: true }];
    let mut set = |key: &str, value: Value| {
        choice.settings.insert(key.into(), value);
    };

    if shape.groups.is_empty() {
        let roles = match wanted.aim {
            Some(Aim::Target) => ["value", "target"],
            _ => ["value", "change"],
        };
        for (metric, role) in metrics.iter().zip(roles) {
            choice.fields.push((role, metric.name.clone()));
        }
        return;
    }

    let Roles { axis, series } = roles(shape);
    let (along, count) = (shape.groups[axis].along, shape.groups[axis].count);
    let question = &mut choice.question;
    // Bars with a target need no gaps, and the months after the data would all be empty.
    // A top 20 of the 14 that there are is all of them.
    if let Some(top) = &question.top
        && shape.groups.iter().any(|group| group.field == top.field && group.count < top.count)
    {
        question.top = None;
    }
    question.every_period = along == Along::Time && !matches!(choice.chart, "table" | "target");
    let by_name = along == Along::Names;
    // Sorted by size, winters and shifts beside each name would come in any order.
    let in_order = shape.groups.iter().any(|group| group.along != Along::Names);
    // The page knows the order of months and weekdays by itself. That of stages, bands and hours is only in the rows.
    let in_rows = shape
        .groups
        .iter()
        .any(|group| group.along == Along::Ordered && !group.field.starts_with("Calendar["));
    let by_size = by_name && !own_order && !in_rows;
    // Every scenario has its own largest, so a cut would leave out others in each.
    let compares = shape.groups.iter().any(|group| group.field == crate::SCENARIO);
    // The largest `count` of a field, unless the question already says which.
    let cut = |question: &mut Question, group: usize, count: usize, rest: bool| {
        if compares {
            return;
        }
        let order = question.order.iter().find(|order| order.by == first.name);
        let lowest = order.is_some_and(|order| !order.down);
        question.top = Some(Top {
            field: shape.groups[group].field.clone(),
            count,
            by: first.name.clone(),
            lowest,
            rest: rest && !lowest,
        });
    };

    match choice.chart {
        "bars" | "columns" | "target" => {
            if by_name && !own_order && !in_order {
                question.order = largest_first();
            }
            let mut shown = count;
            if by_name && !own_top && series.is_none() && count > BARS {
                shown = TOP_BARS;
                cut(question, axis, TOP_BARS, first.adds_up && metrics.len() == 1);
            }
            if choice.chart == "target" && along != Along::Names {
                set("kind", json!("column"));
            }
            // Each bar has its number, so the axis would say it twice.
            if choice.chart != "target" && series.is_none() && metrics.len() == 1 && shown <= BARS {
                set("labels", json!({ "show": "all" }));
                set("value", json!({ "show": false }));
            }
            // Less than nothing has a color of its own, when somebody said which way is good.
            if choice.chart != "target"
                && metrics.len() == 1
                && series.is_none()
                && first.below_zero
                && first.has_good
            {
                set("good", json!({ "*": if first.good_down { "down" } else { "up" } }));
            }
        }
        "pie" | "doughnut" => {
            if !own_order {
                question.order = largest_first();
            }
            if !own_top && count > SLICES {
                cut(question, axis, SLICES - 1, true);
            }
            set("labels", json!({ "show": "all", "say": ["name", "share"] }));
            if choice.chart == "doughnut" {
                question.total = true;
                set("pie", json!({ "middle": "total" }));
            }
        }
        "waterfall" => {
            if by_name && !own_order {
                question.order = largest_first();
            }
            question.total = true;
            set("labels", json!({ "show": "all" }));
            if first.good_down {
                set("good", json!({ "*": "down" }));
            }
        }
        "funnel" => {
            if by_size {
                question.order = largest_first();
            }
            set("labels", json!({ "show": "all", "say": ["value", "change"] }));
        }
        "dots" | "back-to-back" | "range-bars" if by_name && !own_order && !in_order => {
            question.order = largest_first();
        }
        "pareto" => {
            // The bars add up to the whole only when all of them are there.
            question.total = true;
            if !own_order {
                question.order = largest_first();
            }
        }
        "line" | "area" | "steps" => {
            // Without the rest, which would lie far above the others.
            if let Some(group) = series.filter(|&n| !own_top && shape.groups[n].count > LINES) {
                cut(question, group, LINES, false);
            }
        }
        "stacked" | "stacked-share" if series.is_some() => {
            if by_size {
                question.order = largest_first();
            }
            if choice.chart == "stacked" {
                set("labels", json!({ "totals": true }));
            }
        }
        "table" => {
            if by_name && !own_order {
                question.order = largest_first();
            }
            if count > TABLE && !own_top && shape.groups.len() == 1 && by_name {
                cut(question, axis, TABLE, false);
            }
            // A total of averages alone answers nothing that was asked, and neither does one over scenarios.
            let adds_up = !compares && count > 2 && metrics.iter().any(|metric| metric.adds_up);
            if wanted.total.unwrap_or(adds_up) {
                question.total = true;
                set("table", json!({ "totals": "rows" }));
            }
            // A list of ones, such as who was absent, has nothing to compare.
            if first.differs && !first.below_zero && first.format != "percent" && first.adds_up {
                let mut cells = Map::new();
                cells.insert(first.label.clone(), json!("bar"));
                set("cells", cells.into());
            }
            if !wanted.limits.is_empty() {
                set("shade", json!({ "by": "rules", "rules": wanted.limits }));
            }
        }
        // Rows stand in the order in which the answer first has them, so stages stay in theirs.
        "cross-tab" if by_size => question.order = largest_first(),
        "heat-table" if by_name && !own_order => {
            if by_size {
                question.order = largest_first();
            }
            if !own_top && count > TABLE {
                cut(question, axis, TABLE, false);
            }
        }
        _ => {}
    }

    let group = |n: usize| shape.groups[n].field.clone();
    let mut roles: Vec<(&'static str, String)> = Vec::new();
    match choice.chart {
        "scatter" | "bubbles" => {
            roles.push(("label", group(axis)));
            if let Some(series) = series {
                roles.push(("series", group(series)));
            }
            for (role, metric) in ["across", "up", "size"].into_iter().zip(metrics) {
                roles.push((role, metric.name.clone()));
            }
        }
        "stacks-in-groups" => {
            for (role, n) in ["category", "group", "series"].into_iter().zip(0..) {
                roles.push((role, group(n)));
            }
            roles.push(("value", first.name.clone()));
        }
        chart => {
            for (n, one) in shape.groups.iter().enumerate() {
                let role =
                    if series == Some(n) && chart != "table" { "series" } else { "category" };
                roles.push((role, one.field.clone()));
            }
            for (n, metric) in metrics.iter().enumerate() {
                let role = match (chart, n) {
                    ("target", 1) => "target",
                    ("range-bars", 0) => "low",
                    ("range-bars", 1) => "high",
                    _ => "value",
                };
                roles.push((role, metric.name.clone()));
            }
        }
    }
    choice.fields = roles;
}

/// A note on the point that matters, for the first chart of a page. A rule finds the point, so it moves with the
/// filters. A chart with a number on every bar needs none.
pub fn callout(choice: &mut Choice, shape: &Shape) {
    let single = shape.metrics.len() == 1 && shape.groups.len() == 1;
    let line = match choice.chart {
        "line" | "area" | "columns" if single && !choice.settings.contains_key("labels") => {
            let time = &shape.groups[0].name;
            format!("callout highest \"{{{time}}}: {{value}}\"")
        }
        _ => return,
    };
    if shape.time().is_some() {
        choice.settings.insert("marks".into(), json!({ "best": line }));
    }
}
