//! The charts that a sentence can name, and which fields each of them takes. How they are drawn and what else they can
//! be set to is in the chart code that all canvases share (`docs/CHARTS.md` in canvas-design). `id` is the name there.

use serde::Serialize;
use serde_json::{Map, Value as Json};

use crate::names::{Names, nearest};
use crate::problem::{Code, Problem};
use crate::sentence::{Group, Metric, Show};

/// What a field does in the chart, by the names of the shared chart code.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Category,
    Value,
    Series,
    Size,
    Label,
    Each,
    Group,
    Target,
    /// How the value moved.
    Change,
    Low,
    High,
    Across,
    Up,
    Start,
    End,
    From,
    To,
    Place,
}

/// A chart by the words that stand after “as”.
#[derive(Clone, Copy, Debug)]
pub struct Chart {
    /// `lines`. It is also the name in the parts of a sentence.
    pub name: &'static str,
    /// `a`, `an`, or nothing.
    pub article: &'static str,
    /// What else somebody may call it.
    pub also: &'static [&'static str],
    pub id: &'static str,
    pub kind: &'static str,
    /// Settings that lie under those of the chart's file, with their values as JSON.
    pub sets: &'static [(&'static str, &'static str)],
    /// What the first metric does, the second, and so on. The last goes on where `most` lets more in.
    pub metrics: &'static [Role],
    pub least: usize,
    pub most: usize,
    /// The same for the fields after “by”. Several metrics side by side take the place of one more field.
    pub groups: &'static [Role],
    pub fewest: usize,
}

const MANY: usize = usize::MAX;

const fn one(
    name: &'static str,
    id: &'static str,
    kind: &'static str,
    metrics: &'static [Role],
    groups: &'static [Role],
) -> Chart {
    let most = metrics.len();
    let fewest = groups.len();
    Chart {
        name,
        article: "",
        also: &[],
        id,
        kind,
        sets: &[],
        metrics,
        least: most,
        most,
        groups,
        fewest,
    }
}

impl Chart {
    const fn a(self) -> Chart {
        Chart { article: "a", ..self }
    }
    const fn an(self) -> Chart {
        Chart { article: "an", ..self }
    }
    const fn also(self, also: &'static [&'static str]) -> Chart {
        Chart { also, ..self }
    }
    const fn sets(self, sets: &'static [(&'static str, &'static str)]) -> Chart {
        Chart { sets, ..self }
    }
    const fn least(self, least: usize) -> Chart {
        Chart { least, ..self }
    }
    const fn many(self) -> Chart {
        Chart { most: MANY, ..self }
    }
    const fn fewest(self, fewest: usize) -> Chart {
        Chart { fewest, ..self }
    }

    /// `as a big number`, without the “as”.
    pub fn words(&self) -> String {
        if self.article.is_empty() {
            self.name.into()
        } else {
            format!("{} {}", self.article, self.name)
        }
    }

    /// Whether several metrics are several series here, and not several axes or columns.
    fn side_by_side(&self) -> bool {
        self.most == MANY && self.id != "table"
    }

    pub(crate) fn role(&self, roles: &'static [Role], at: usize) -> Role {
        roles.get(at).or(roles.last()).copied().unwrap_or(Role::Category)
    }

    /// What each metric does. Beside a big number, its change is the one that says so, and any other is its target.
    pub(crate) fn roles(&self, metrics: &[Metric]) -> Vec<Role> {
        let role = |(i, metric): (usize, &Metric)| match self.role(self.metrics, i) {
            Target | Role::Change if self.id == "number" => {
                if metric.is_change() {
                    Role::Change
                } else {
                    Target
                }
            }
            role => role,
        };
        metrics.iter().enumerate().map(role).collect()
    }

    /// Whether it goes along an axis of time where a missing month should show as a gap.
    pub(crate) fn runs(&self) -> bool {
        matches!(self.kind, "line" | "area" | "column" | "combo")
    }
}

use Role::*;

const STANDARD: &[Role] = &[Category, Series];
const STACKED: (&str, &str) = ("stack", "\"stacked\"");
const SHARE: (&str, &str) = ("stack", "\"share\"");

#[rustfmt::skip]
pub const CHARTS: &[Chart] = &[
    one("columns", "columns", "column", &[Value], STANDARD).many().fewest(1).also(&["column", "column chart", "vertical bars"]),
    one("bars above and below", "columns", "column", &[Value], &[Category]).also(&["columns above and below"]).sets(&[("good.*", "\"up\"")]),
    one("bars", "bars", "bar", &[Value], STANDARD).many().fewest(1).also(&["bar", "bar chart", "horizontal bars"]),
    one("stacked columns", "stacked", "column", &[Value], STANDARD).many().also(&["stacked column"]).sets(&[STACKED]),
    one("stacked bars", "stacked", "bar", &[Value], STANDARD).many().also(&["stacked bar"]).sets(&[STACKED]),
    one("columns to 100%", "stacked-share", "column", &[Value], STANDARD).many().also(&["100% columns", "stacked columns to 100%"]).sets(&[SHARE]),
    one("bars to 100%", "stacked-share", "bar", &[Value], STANDARD).many().also(&["100% bars", "stacked bars to 100%"]).sets(&[SHARE]),
    one("lines", "line", "line", &[Value], STANDARD).many().fewest(1).also(&["line", "line chart"]),
    one("area", "area", "area", &[Value], STANDARD).many().fewest(1).an().also(&["areas", "area chart"]),
    one("stacked area", "stacked-area", "area", &[Value], STANDARD).many().a().also(&["stacked areas"]).sets(&[STACKED]),
    one("columns and a line", "combo", "combo", &[Value], STANDARD).many().also(&["bars and a line", "combo"]),
    one("pie", "pie", "pie", &[Value], &[Category]).a().also(&["pie chart"]),
    one("doughnut", "doughnut", "doughnut", &[Value], &[Category]).a().also(&["donut", "ring"]),
    one("waterfall", "waterfall", "waterfall", &[Value], &[Category]).a().also(&["bridge"]),
    one("funnel", "funnel", "funnel", &[Value], &[Category]).a(),
    one("scatter", "scatter", "scatter", &[Across, Up], &[Label, Series]).a().fewest(1).also(&["scatter plot"]),
    one("bubbles", "bubbles", "bubble", &[Across, Up, Size], &[Label, Series]).fewest(1).also(&["bubble chart"]),
    one("table", "table", "table", &[Value], &[Category]).many().a().fewest(0),
    one("cross-tab", "cross-tab", "cross-tab", &[Value], STANDARD).a().also(&["crosstab", "pivot table"]),
    one("heat table", "heat-table", "heat-table", &[Value], STANDARD).a().also(&["heat map", "heatmap"]),
    one("table with trends", "cell-trends", "table", &[Value], STANDARD).a().also(&["sparklines"]).sets(&[("cells.*", "\"trend\"")]),
    one("big number", "number", "number", &[Value, Target, Role::Change], &[Category]).a().least(1).fewest(0).also(&["number", "kpi"]),

    one("bars with a target", "target", "bar", &[Value, Target], &[Category]).also(&["bullet chart"]),
    one("columns with a target", "target", "column", &[Value, Target], &[Category]),
    one("timeline", "timeline", "timeline", &[Start, End], STANDARD).a().least(1).fewest(1).also(&["gantt"]),
    one("mekko", "mekko", "mekko", &[Value], STANDARD).a().also(&["marimekko"]),
    one("histogram", "histogram", "column", &[Value], &[Across]).a().sets(&[("bars.gap", "4")]),
    one("before and after", "slope", "line", &[Value], STANDARD).many().also(&["slope", "slope chart"]).sets(&[("category.only", "\"ends\""), ("labels.show", "\"ends\"")]),
    one("range bars", "range-bars", "bar", &[Low, High], STANDARD).fewest(1),
    one("bars back to back", "back-to-back", "bar", &[Value], STANDARD).many().also(&["back to back"]).sets(&[("bars.mirror", "true")]),
    one("Pareto", "pareto", "column", &[Value], &[Category]).a().also(&["pareto chart"]).sets(&[("sort", "\"down\""), ("running", "\"share\"")]),
    one("area to 100%", "area-share", "area", &[Value], STANDARD).many().an().sets(&[SHARE]),
    one("dots", "dots", "bar", &[Value], STANDARD).many().fewest(1).also(&["dot plot"]).sets(&[("bars.draw", "\"dots\"")]),
    one("stacks in groups", "stacks-in-groups", "column", &[Value], &[Category, Group, Series]).sets(&[STACKED]),
    one("treemap", "treemap", "treemap", &[Value], &[Category, Group]).a().fewest(1),
    one("shaded map", "shaded-map", "shaded-map", &[Value], &[Place]).a(),
    one("dot map", "dot-map", "dot-map", &[Size], &[Place, Series]).a().fewest(1),
    one("box plot", "box", "box", &[Value], &[Category, Label]).a(),
    one("breakdown", "breakdown", "breakdown", &[Value], &[Category]).a().fewest(0),
    one("rank over time", "rank", "line", &[Value], STANDARD).a().sets(&[("rank", "true")]),
    one("steps", "steps", "line", &[Value], STANDARD).many().fewest(1).sets(&[("curve.*", "\"steps\"")]),
    one("flow", "flow", "flow", &[Value], &[From, To, Series]).a().fewest(2).also(&["sankey"]),
    one("calendar", "calendar", "heat-table", &[Value], &[Category]).a().sets(&[("table.layout", "\"weeks\"")]),
];

/// By its name or by another word for it.
pub fn chart(name: &str) -> Option<&'static Chart> {
    let is = |other: &str| other.eq_ignore_ascii_case(name);
    CHARTS.iter().find(|chart| is(chart.name) || chart.also.iter().any(|also| is(also)))
}

pub(crate) fn unknown(name: &str) -> Problem {
    let all = CHARTS.iter().flat_map(|c| c.also.iter().chain([&c.name]).map(move |n| (*n, c)));
    Problem::unknown(Code::UnknownChart, "chart", name, nearest(name, all).map(|c| c.words()))
}

fn some(count: usize, one: &str, many: &str) -> String {
    match count {
        0 => format!("no {one}"),
        1 => format!("one {one}"),
        2 => format!("two {many}"),
        n => format!("{n} {many}"),
    }
}

/// Why a chart cannot show this, in a sentence. Whether it would mislead depends on the numbers, and is for the chart
/// code to say.
pub(crate) fn unfit(chart: &Chart, show: &Show, names: &Names) -> Option<String> {
    let (metrics, groups) = (show.metrics.len(), show.by.len());
    let name = match chart.article {
        "" => {
            let mut name = chart.name.to_string();
            name[..1].make_ascii_uppercase();
            name
        }
        "an" => format!("An {}", chart.name),
        _ => format!("A {}", chart.name),
    };
    let take = if chart.article.is_empty() { "take" } else { "takes" };
    if metrics < chart.least {
        let needs = some(chart.least, "metric", "metrics");
        return Some(format!(
            "{name} {take} {needs}, and there is {}.",
            some(metrics, "metric", "metrics")
        ));
    }
    if metrics > chart.most {
        return Some(format!("{name} {take} only {}.", some(chart.most, "metric", "metrics")));
    }
    let twice = |role| chart.roles(&show.metrics).iter().filter(|own| **own == role).count() > 1;
    if chart.id == "number" && twice(Target) {
        return Some(format!(
            "{name} takes only one target. A metric that says how it moved has (as the change) after it."
        ));
    }
    if chart.id == "number" && twice(Role::Change) {
        return Some(format!("{name} takes only one change."));
    }
    // Several metrics side by side are the series, so there is one field less to add.
    let beside = usize::from(chart.side_by_side() && metrics > 1);
    if groups + beside < chart.fewest {
        let more = chart.fewest - groups - beside;
        let such = if groups == 0 { ", such as Month" } else { "" };
        return Some(format!("{name} {take} {} more{such}.", some(more, "field", "fields")));
    }
    // A pair of fields for the series, and nothing along the axis.
    if groups == 0 && chart.fewest > 0 {
        return Some(format!("{name} {take} a field to go by, such as Month."));
    }
    if chart.id != "table" && chart.id != "breakdown" && groups + beside > chart.groups.len() {
        let most = chart.groups.len() - beside;
        let with = if beside > 0 { " beside several metrics" } else { "" };
        return Some(format!("{name} {take} only {}{with}.", some(most, "field", "fields")));
    }
    let dated = |group: &Group| names.field(&group.field).is_none_or(|info| info.is_period());
    let number = |group: &Group| names.field(&group.field).is_none_or(|info| info.is_number());
    if chart.id == "histogram" && !show.by.first().is_some_and(number) {
        return Some("A histogram goes by a number, such as the value of an order.".into());
    }
    if chart.id == "calendar" && !show.by.first().is_some_and(dated) {
        return Some("A calendar goes by days, so it takes a date.".into());
    }
    None
}

/// The chart when nobody chose one: a line over time, bars for things with names, and a table when there is more
/// than a chart can show well.
pub fn by_rule(show: &Show, names: &Names) -> &'static Chart {
    let field = |at: usize| show.by.get(at).and_then(|group| names.field(&group.field));
    let time = field(0).is_some_and(|info| info.is_period());
    let step = field(0).is_some_and(|info| info.is_calendar() && !time);
    let moved = matches!(show.metrics.as_slice(), [_, other] if other.is_change());
    let ranges = show.by.first().is_some_and(|group| group.ranges.is_some());
    let name = match (show.metrics.len(), show.by.len()) {
        (1, 1) if ranges => "histogram",
        (_, 1) if ranges => "columns",
        (0 | 1, 0) => "big number",
        (2, 0) if moved => "big number",
        (_, 1) if time => "lines",
        (1, 2) if time => "lines",
        (_, 1) if step => "columns",
        (_, 1) => "bars",
        (1, 2) => "cross-tab",
        _ => "table",
    };
    chart(name).unwrap_or(&CHARTS[0])
}

/// A chart to pick, for the row of small pictures.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Picture {
    pub name: &'static str,
    /// `a waterfall`
    pub words: String,
    pub id: &'static str,
    pub chosen: bool,
    /// Why it cannot show this. Those that can have none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why_not: Option<String>,
}

pub fn pictures(show: &Show, names: &Names) -> Vec<Picture> {
    let now = show.chart.as_deref().map_or_else(|| Some(by_rule(show, names)), chart);
    CHARTS
        .iter()
        .map(|chart| Picture {
            name: chart.name,
            words: chart.words(),
            id: chart.id,
            chosen: now.is_some_and(|now| now.name == chart.name),
            why_not: unfit(chart, show, names),
        })
        .collect()
}

pub(crate) fn settings(chart: &Chart) -> Map<String, Json> {
    let value = |json: &str| serde_json::from_str(json).unwrap_or(Json::Null);
    chart.sets.iter().map(|(key, json)| ((*key).to_string(), value(json))).collect()
}
