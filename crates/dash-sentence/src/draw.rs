//! From a sentence to the question for the metrics engine, and what each column of the answer is for.

use canvas_metrics::{
    Asked, Expr, Filter as Condition, Format, Good, Group as By, GroupWith, Own, Picked, Question,
    Ranges, Top, read_field,
};
use serde::Serialize;
use serde_json::{Map, Value as Json};

use crate::chart::{Role, by_rule, chart, settings};
use crate::names::{Names, same};
use crate::problem::{Code, Problem, Result, problems};
use crate::read::parsed;
use crate::sentence::{FieldFilter, Filter, Group, Metric, Order, Sentence, Show, Test};
use crate::value::Value;
use crate::write::{test, tidied};

/// What to ask, and how to draw the answer.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Drawing {
    pub question: Question,
    /// The name of the chart in [`crate::CHARTS`], chosen by the rule when the sentence has none.
    pub chart: &'static str,
    /// Its name in the chart code that all canvases share, and the kind it is drawn as.
    pub id: &'static str,
    pub kind: &'static str,
    /// Settings that lie under those of the widget's `chart`.
    pub settings: Map<String, Json>,
    /// One for each column of the answer: the fields, then the metrics.
    pub columns: Vec<Column>,
    /// For a widget that has no title of its own.
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Column {
    pub role: Role,
    /// What people see: `Month`, `Revenue, last year`.
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<Format>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub good: Option<Good>,
}

/// Nothing is drawn for a sentence with a problem: the first one is given instead.
pub fn draw(sentence: &Sentence, names: &Names) -> Result<Drawing> {
    let sentence = tidied(sentence, names)?;
    if let Some(problem) = problems(&sentence, names).into_iter().next() {
        return Err(problem);
    }
    let Sentence::Show(show) = &sentence else {
        return Err(Problem::new(Code::NoSuchPart, "This asks for no numbers."));
    };
    let chart = show.chart.as_deref().and_then(chart).unwrap_or_else(|| by_rule(show, names));
    let mut settings = settings(chart);

    let mut asked: Vec<Asked> = Vec::new();
    let mut columns = Vec::new();
    let groups: Vec<&Group> = show.by.iter().chain(&show.each).collect();
    let fields = fields_in(&sentence);
    for (i, group) in groups.iter().enumerate() {
        let role = if i == show.by.len() { Role::Each } else { chart.role(chart.groups, i) };
        let in_ranges = group.ranges.is_some() || (chart.id == "histogram" && i == 0);
        columns.push(Column {
            role,
            label: heading(&group.field, &fields, names),
            format: names.format_of(&group.field).filter(|_| in_ranges),
            good: None,
        });
    }
    for (metric, role) in show.metrics.iter().zip(chart.roles(&show.metrics)) {
        let known = names.metric(&metric.metric).filter(|_| metric.is.is_none());
        let (format, good) = known.map_or((None, None), |own| (own.format, own.good));
        let how = metric.how;
        columns.push(Column {
            role,
            label: metric.label(names),
            format: how.map_or(format, |how| how.format(format)),
            good: how.map_or(good, |how| how.good(good)),
        });
        asked.push(ask(metric, &asked, names)?);
    }
    if chart.name == "bars above and below"
        && columns.last().is_some_and(|column| column.good == Some(Good::Down))
    {
        settings.insert("good.*".into(), "down".into());
    }

    let by = |group: &&Group| -> Result<By> {
        // The width of a histogram's bars needs no words, as long as nobody wants another one.
        let own = (chart.id == "histogram").then(Ranges::default);
        let ranges = group.ranges.or(own.filter(|_| Some(*group) == show.by.first()));
        Ok(By::With(GroupWith { field: name(&group.field)?, each: group.each, ranges }))
    };
    let mut question = Question {
        by: groups.iter().map(by).collect::<Result<_>>()?,
        total: show.total,
        every_period: chart.runs()
            && groups.iter().any(|g| names.field(&g.field).is_some_and(|info| info.is_period())),
        ..Question::default()
    };
    for filter in &show.filters {
        question.filters.extend(condition(filter)?);
    }
    // The first with a top. `problems` has made sure that there is only one.
    let top = groups.iter().find_map(|group| Some((group, group.top.as_ref()?)));
    if let Some((group, top)) = top {
        let by = match &top.by {
            None => called(&asked[0]),
            Some(by) => {
                let of =
                    |(metric, _): &(&Metric, &Asked)| metric.is.is_some() && metric.metric == *by;
                let own = show.metrics.iter().zip(&asked).find(of);
                own.map_or(by.clone(), |(_, asked)| called(asked))
            }
        };
        let (count, lowest, rest) = (top.count, top.lowest, top.rest);
        question.top = Some(Top { field: name(&group.field)?, count, by, lowest, rest });
    }
    order(show, &groups, &asked, &mut question, &mut settings, chart.kind);
    question.metrics = asked;
    let title = title(&sentence, names);
    Ok(Drawing {
        question,
        chart: chart.name,
        id: chart.id,
        kind: chart.kind,
        settings,
        columns,
        title,
    })
}

/// Which row comes first. In a chart with several series the rows cannot say it, since each series has its own largest:
/// there the chart puts its categories in order by their whole.
fn order(
    show: &Show,
    groups: &[&Group],
    asked: &[Asked],
    question: &mut Question,
    settings: &mut Map<String, Json>,
    kind: &str,
) {
    let mut by = |by: String, down| question.order.push(canvas_metrics::Order { by, down });
    let of_metric = |metric: &Metric| metric.order.map(|order| order == Order::LargestFirst);
    let chosen = show.metrics.iter().enumerate().find_map(|(i, m)| Some((i, of_metric(m)?)));
    // A top has its first one first, unless somebody chose otherwise. So has a chart that is always in order.
    let sorted = settings.get("sort").and_then(Json::as_str) == Some("down");
    let first = match &question.top {
        Some(top) => {
            asked.iter().position(|one| same(&called(one), &top.by)).map(|i| (i, !top.lowest))
        }
        None => sorted.then_some((0, true)),
    };
    if let Some(group) = groups.iter().find(|group| group.last_first) {
        by(group.field.clone(), true);
        settings.remove("sort");
        return;
    }
    let Some((at, down)) = chosen.or(first) else { return };
    // Over time, a top five keeps the order of the time.
    if chosen.is_none() && !sorted && groups.first().is_none_or(|group| group.top.is_none()) {
        return;
    }
    if groups.len() > 1 && kind != "table" {
        settings.insert("sort".into(), if down { "down" } else { "up" }.into());
        return;
    }
    settings.remove("sort");
    by(called(&asked[at]), down);
}

fn called(asked: &Asked) -> String {
    match asked {
        Asked::Named(name) => name.clone(),
        Asked::Own(own) => own.name.clone(),
    }
}

fn name(field: &str) -> Result<canvas_metrics::FieldName> {
    read_field(field).map_err(|p| Problem::new(Code::UnknownField, p.message))
}

fn ask(metric: &Metric, others: &[Asked], names: &Names) -> Result<Asked> {
    let own = match &metric.is {
        Some(is) => parsed(is)?,
        None if metric.how.is_none() && metric.per.is_none() => {
            return Ok(Asked::Named(metric.metric.clone()));
        }
        None => Expr::Name(metric.metric.clone()),
    };
    let own = match &metric.per {
        Some(per) => per.take.formula(own, name(&per.field)?),
        None => own,
    };
    let is = metric.how.map_or(own.clone(), |how| how.formula(own)).to_string();
    // The engine finds the metric to order by through its name, so no two can have the same.
    let label = metric.label(names);
    let taken = |name: &str| {
        names.metric(name).is_some() || others.iter().any(|other| same(&called(other), name))
    };
    let more = (2..).map(|n| format!("{label} ({n})"));
    let name = std::iter::once(label.clone()).chain(more).find(|name| !taken(name));
    let name = name.unwrap_or_default();
    Ok(Asked::Own(Own { name, is }))
}

fn condition(filter: &Filter) -> Result<Option<Condition>> {
    let FieldFilter { field, with, each, test } = match filter {
        Filter::All { .. } => return Ok(None),
        Filter::Formula { formula } => return Ok(Some(Condition::Text(formula.clone()))),
        Filter::Field(filter) => filter,
    };
    let field = name(field)?;
    if let (Some(each), Test::Is(values)) = (each, test) {
        let day = |value: &Value| match value {
            Value::Day(day) | Value::Month(day) => Json::String(canvas_metrics::write_day(*day)),
            _ => Json::Null,
        };
        let is = values.iter().map(day).collect();
        return Ok(Some(Condition::Picked(Picked { field, each: Some(*each), is })));
    }
    let x = || {
        let field = || Expr::Field(field.clone());
        Box::new(with.as_ref().map_or_else(field, |with| Expr::Name(with.clone())))
    };
    let value = |value: &Value| {
        let missing = || Problem::new(Code::WrongValue, "A blank is neither more nor less.");
        value.expr().map(Box::new).ok_or_else(missing)
    };
    use canvas_metrics::Op;
    let two = |op, other: &Value| Ok(Expr::Two(op, x(), value(other)?));
    let any = |values: &[Value]| {
        let some: Vec<Expr> = values.iter().filter_map(Value::expr).collect();
        let blank = values.contains(&Value::Blank).then(|| Expr::IsBlank(x()));
        let some = match some.as_slice() {
            [] => None,
            [one] => Some(Expr::Two(Op::Eq, x(), Box::new(one.clone()))),
            _ => Some(Expr::In(x(), some)),
        };
        match (some, blank) {
            (Some(some), Some(blank)) => Expr::Two(Op::Or, Box::new(some), Box::new(blank)),
            (Some(one), None) | (None, Some(one)) => one,
            (None, None) => Expr::Bool(true),
        }
    };
    let text = |text: &str| Box::new(Expr::Text(text.into()));
    let x = match test {
        Test::Is(values) => any(values),
        Test::Not(values) => Expr::Not(Box::new(any(values))),
        Test::Over(other) => two(Op::Gt, other)?,
        Test::Under(other) => two(Op::Lt, other)?,
        Test::AtLeast(other) => two(Op::Ge, other)?,
        Test::AtMost(other) => two(Op::Le, other)?,
        Test::Between([from, to]) => Expr::Between(x(), value(from)?, value(to)?),
        Test::Contains(words) => Expr::Contains(x(), text(words)),
        Test::StartsWith(words) => Expr::StartsWith(x(), text(words)),
    };
    let x = if with.is_some() { Expr::By(Box::new(x), field) } else { x };
    Ok(Some(Condition::Text(x.to_string())))
}

/// The fields that a widget is about.
fn fields_in(sentence: &Sentence) -> Vec<&str> {
    let groups: Vec<&Group> = match sentence {
        Sentence::Show(show) => show.by.iter().chain(&show.each).collect(),
        Sentence::Filter(control) => vec![&control.by],
        Sentence::Set(_) => Vec::new(),
    };
    let conditions = sentence.filters().iter().filter_map(|filter| match filter {
        Filter::Field(filter) => Some(filter.field.as_str()),
        _ => None,
    });
    groups.into_iter().map(|group| group.field.as_str()).chain(conditions).collect()
}

/// A field over a column or in a title. Nothing is read back from there, so its table is named only where the same
/// widget has another field of that name.
fn heading(field: &str, among: &[&str], names: &Names) -> String {
    let Ok(own) = read_field(field) else { return names.shown(field) };
    let is_other = |one: &&str| {
        read_field(one)
            .is_ok_and(|one| same(&one.field, &own.field) && !same(&one.table, &own.table))
    };
    if among.iter().any(is_other) { names.shown(field) } else { names.name_of(field) }
}

/// `Revenue by Month and Shop, Region North`. What is left out is always said, so that a part is not taken for the
/// whole.
pub fn title(sentence: &Sentence, names: &Names) -> String {
    let fields = fields_in(sentence);
    let short = |field: &str| heading(field, &fields, names);
    let list = |all: Vec<String>| match all.split_last() {
        Some((last, first)) if !first.is_empty() => format!("{} and {last}", first.join(", ")),
        _ => all.concat(),
    };
    let group = |group: &Group| {
        let shown = short(&group.field);
        group.top.as_ref().map_or(shown.clone(), |top| {
            format!("{shown} ({} {})", if top.lowest { "bottom" } else { "top" }, top.count)
        })
    };
    let mut title = match sentence {
        Sentence::Show(show) => {
            // The change and the target of a big number have their own words under it, and are no second thing.
            let chart =
                show.chart.as_deref().and_then(chart).unwrap_or_else(|| by_rule(show, names));
            let metrics = show.metrics.iter().zip(chart.roles(&show.metrics));
            let shown = metrics.filter(|(_, role)| {
                *role != Role::Change && (chart.id != "number" || *role != Role::Target)
            });
            let mut title = list(shown.map(|(metric, _)| metric.label(names)).collect());
            // A big number is about all of them together, and only its small line goes by month.
            if !show.by.is_empty() && chart.id != "number" {
                title.push_str(&format!(" by {}", list(show.by.iter().map(group).collect())));
            }
            if let Some(each) = &show.each {
                title.push_str(&format!(", for each {}", group(each)));
            }
            title
        }
        Sentence::Filter(control) => short(&control.by.field),
        Sentence::Set(set) => {
            names.input(&set.input).map_or(set.input.as_str(), |input| input.shown()).into()
        }
    };
    for filter in sentence.filters() {
        match filter {
            Filter::All { .. } => {}
            Filter::Formula { formula } => title.push_str(&format!(", {formula}")),
            Filter::Field(filter) => {
                let plain = |values: &[Value]| {
                    let all = values.iter().map(|value| match value {
                        Value::Text(text) => text.clone(),
                        value => value.to_string(),
                    });
                    all.collect::<Vec<_>>().join(" or ")
                };
                let said = match &filter.test {
                    Test::Is(values) => plain(values),
                    Test::Not(values) => format!("not {}", plain(values)),
                    other => test(other),
                };
                let with = filter.with.as_ref();
                let with = with.map(|with| names.metric(with).map_or(with.as_str(), |m| m.shown()));
                let with = with.map(|with| format!(" with {with}")).unwrap_or_default();
                title.push_str(&format!(", {}{with} {said}", short(&filter.field)));
            }
        }
    }
    title
}
