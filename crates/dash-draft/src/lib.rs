//! The first draft of a dashboard: from the questions that it has to answer to a whole page.
//!
//! Claude finds out what the person needs, and writes the metrics and the questions. The rules here do the rest, the
//! same way each time: which chart answers each question, its title, its size and place, and the filters. So a draft
//! costs few tokens, and looks as if one careful person had made it.
//!
//! [`draft`] takes a [`Request`] and gives a [`Draft`]. The questions in it are complete, but not yet the sentences of
//! the files: `crates/dash-sentence` writes those. `README.md` beside this has every rule.

mod chart;
mod filters;
mod page;
mod request;
mod shape;
mod words;

use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::{Map, Value, json};

use chart::{Choice, callout, choose};
use filters::Filter;
pub use filters::SCENARIO;
pub use request::{
    Aim, Answer, FieldFacts, InputFacts, Order, Question, Request, Top, Wanted, group_field,
    metric_name,
};
use shape::Along;
pub use shape::Shape;

/// A dashboard that is ready to become files.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub title: String,
    pub pages: Vec<Page>,
    /// In reading order.
    pub widgets: Vec<Widget>,
    /// Questions that got no widget, each with the reason.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub left_out: Vec<LeftOut>,
    /// What the person should hear, in plain sentences.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Page {
    pub id: String,
    pub title: String,
    pub order: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LeftOut {
    pub asks: String,
    pub why: String,
}

/// One widget. `page`, `type`, `place`, `title`, `words`, `chart` and `group` go into its file as they are
/// (`docs/FORMAT.md`). The other fields are for its sentence.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Widget {
    pub id: String,
    pub page: String,
    /// `data`, `filter` or `words`.
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub place: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The text of a `words` widget, or the line under the title of a chart.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<String>,
    /// `answer` for the words that the page opens with.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub look: Option<&'static str>,
    /// The chart's id in the shared list.
    #[serde(rename = "as", skip_serializing_if = "Option::is_none")]
    pub shown: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub question: Option<Question>,
    /// What each field and metric does in the chart: `{ category: [..], value: [..] }`.
    #[serde(skip_serializing_if = "Map::is_empty")]
    pub fields: Map<String, Value>,
    /// The settings of the chart that differ from what it does by itself.
    #[serde(skip_serializing_if = "Map::is_empty")]
    pub chart: Map<String, Value>,
    /// The input that a slider moves.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<String>,
    /// The field of a filter.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    /// The value that a filter starts with.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// The questions of the person that it answers.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub asks: Vec<String>,
    /// Why it is this chart.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
}

/// More charts than this are too much to take in at once. The others go on a page of their own.
const CHARTS: usize = 8;
const NUMBERS: usize = 8;

/// A question on its way to the page.
struct Part<'a> {
    wanted: Wanted,
    shape: Shape,
    asks: Vec<String>,
    page: &'a str,
    choice: Option<Choice>,
}

impl Part<'_> {
    fn is_number(&self) -> bool {
        self.shape.groups.is_empty() && self.wanted.aim != Some(Aim::Stages)
    }
}

/// The whole page for a request. The same request always gives the same page.
pub fn draft(request: &Request) -> Draft {
    let mut notes = Vec::new();
    let mut left_out = Vec::new();
    let mut parts = Vec::new();
    for wanted in &request.questions {
        match read(wanted, &request.ordered, &mut notes) {
            Ok(all) => parts.extend(all),
            Err(why) => left_out.push(LeftOut { asks: wanted.asks.clone(), why }),
        }
    }
    for wanted in &request.questions {
        if wanted.aim == Some(Aim::Stages) && wanted.question.by.is_empty() {
            notes.push(format!(
                "\"{}\" is numbers and not a funnel: a funnel needs a field with the stages.",
                wanted.asks
            ));
        }
    }
    let mut parts = join(parts, &mut left_out);
    for part in &mut parts {
        stop_with_the_data(request, part, &mut notes);
    }

    let mut taken = BTreeSet::new();
    let mut out =
        Draft { title: request.title.clone(), pages: vec![], widgets: vec![], left_out, notes };
    for (title, mut on_page) in split(parts, &mut out.notes) {
        leave_out_totals(&mut on_page, &mut out.left_out);
        let id = words::id(title, &mut taken);
        out.pages.push(Page { id: id.clone(), title: title.into(), order: out.pages.len() + 1 });
        let first = out.pages.len() == 1;
        lay_out(request, &id, first, &mut on_page, &mut out);
    }
    if out.pages.is_empty() {
        out.pages.push(Page { id: "overview".into(), title: "Overview".into(), order: 1 });
    }
    out.notes.dedup();
    out
}

/// What a question becomes: one part, or one for each number when it has several and nothing to divide them by.
fn read<'a>(
    wanted: &'a Wanted,
    ordered: &[String],
    notes: &mut Vec<String>,
) -> Result<Vec<Part<'a>>, String> {
    if let Some(problem) = &wanted.problem {
        return Err(problem.clone());
    }
    let answer = wanted.answer.as_ref().ok_or("It has not been answered yet.")?;
    let mut shape = Shape::of(answer);
    for group in &mut shape.groups {
        if group.along == Along::Names && ordered.contains(&group.field) {
            group.along = Along::Ordered;
        }
    }
    let same = shape.metrics.len() == wanted.question.metrics.len()
        && shape.groups.len() == wanted.question.by.len();
    if shape.metrics.is_empty() || !same {
        return Err("Its answer belongs to another question.".into());
    }
    if shape.is_empty() {
        let dates = answer
            .rows
            .iter()
            .flatten()
            .any(|one| one.as_str().is_some_and(|text| !text.is_empty()));
        if shape.groups.is_empty() && dates {
            return Err("It is a date or a text, and a widget shows numbers only.".into());
        }
        return Err("The files have nothing for this.".into());
    }
    let page = wanted.page.as_deref().unwrap_or("Overview");
    let mut own = wanted.clone();
    if !own.question.order.is_empty() && choose(&own, &shape).chart == "table" {
        one_order(&mut own.question, &mut shape, &own.asks, notes);
    }
    let wanted = &own;
    let part = |wanted: Wanted, shape: Shape| {
        let asks = vec![wanted.asks.clone()];
        Part { wanted, shape, asks, page, choice: None }
    };
    let mut wanted = Wanted { answer: None, ..wanted.clone() };

    // A single category compares with nothing. The number says the same.
    if let [one] = shape.groups.as_slice()
        && one.count == 1
        && !matches!(wanted.aim, Some(Aim::Exact))
    {
        shape.groups.clear();
        wanted.question.by.clear();
        wanted.question.order.clear();
        wanted.question.top = None;
        wanted.aim = wanted.aim.filter(|aim| matches!(aim, Aim::Target | Aim::Change));
    }
    let pair = matches!(wanted.aim, Some(Aim::Target | Aim::Change)) && shape.metrics.len() == 2;
    if shape.groups.is_empty() && shape.metrics.len() > 1 && !pair {
        let each = shape.metrics.iter().zip(&wanted.question.metrics).map(|(metric, asked)| {
            let question = Question { metrics: vec![asked.clone()], ..wanted.question.clone() };
            let aim = wanted.aim.filter(|aim| !matches!(aim, Aim::Target | Aim::Change));
            part(
                Wanted { question, aim, title: None, ..wanted.clone() },
                Shape { groups: vec![], metrics: vec![metric.clone()], rows: 1, noted: false },
            )
        });
        return Ok(each.collect());
    }
    Ok(vec![part(wanted, shape)])
}

/// The rows of a table can be in one order: that of a metric, or that of its fields from left to right. So the fields that
/// the order begins with come first. What it asks for beyond that is said and left out.
fn one_order(question: &mut Question, shape: &mut Shape, asks: &str, notes: &mut Vec<String>) {
    let at = |by: &[Value], name: &str| by.iter().position(|group| group_field(group) == name);
    let fields = question.order.iter().take_while(|one| at(&question.by, &one.by).is_some());
    let fields = fields.count();
    for n in 0..fields {
        let from = at(&question.by, &question.order[n].by).expect("it is one of them");
        // One that is named twice stands already.
        if from > n {
            let group = question.by.remove(from);
            question.by.insert(n, group);
            let group = shape.groups.remove(from);
            shape.groups.insert(n, group);
        }
    }
    // After the first, only what the order of the fields does by itself.
    let kept = match fields {
        0 => question.order.len().min(1),
        _ => 1 + question.order[1..fields].iter().take_while(|one| !one.down).count(),
    };
    let rest = question.order.split_off(kept);
    // Rows that are alike in a metric follow the fields.
    let same = |one: &Order| fields == 0 && !one.down && at(&question.by, &one.by) == Some(0);
    if let Some(one) = rest.iter().find(|one| !same(one)) {
        notes.push(format!(
            "“{asks}” is in order of {} and not of {} as well: a table has one order.",
            question.order[0].by, one.by
        ));
    }
}

/// Says each thing once. Two questions with the same chart become one, and a number, its target and how it moved
/// stand together.
fn join<'a>(parts: Vec<Part<'a>>, left_out: &mut Vec<LeftOut>) -> Vec<Part<'a>> {
    let mut out: Vec<Part> = Vec::new();
    for mut part in parts {
        let choice = choose(&part.wanted, &part.shape);
        let twin = out.iter_mut().find(|other| {
            let (one, two) = (&other.wanted.question, &part.wanted.question);
            let place = other.page == part.page && one.filters == two.filters && one.by == two.by;
            let whole = one.metrics == two.metrics
                && other.choice.as_ref().is_some_and(|other| other.chart == choice.chart);
            let number = part.is_number() && one.metrics[0] == two.metrics[0];
            // Only one target and one change fit on a number.
            let room = !choice.fields.iter().skip(1).any(|(role, _)| {
                other.choice.iter().flat_map(|other| &other.fields).any(|(own, _)| own == role)
            });
            place && (whole || (number && room))
        });
        match twin {
            Some(other) if part.is_number() => {
                if let Some(kept) = &mut other.choice {
                    let all = choice.fields.iter().zip(&part.wanted.question.metrics);
                    for (n, (field, metric)) in all.enumerate().skip(1) {
                        if kept.fields.contains(field) {
                            continue;
                        }
                        kept.fields.push(field.clone());
                        kept.question.metrics.push(metric.clone());
                        other.wanted.question.metrics.push(metric.clone());
                        other.shape.metrics.push(part.shape.metrics[n].clone());
                    }
                    kept.notes.extend(choice.notes);
                }
                other.wanted.fields.retain(|field| part.wanted.fields.contains(field));
                other.wanted.title = other.wanted.title.take().or(part.wanted.title);
                other.wanted.says = other.wanted.says.take().or(part.wanted.says);
                other.asks.append(&mut part.asks);
            }
            Some(other) => {
                if let (Some(kept), Some(shade)) = (&mut other.choice, choice.settings.get("shade"))
                {
                    kept.settings.entry("shade").or_insert_with(|| shade.clone());
                }
                left_out.push(LeftOut {
                    asks: part.wanted.asks,
                    why: "Another chart on the page shows the same.".into(),
                });
            }
            None => {
                part.choice = Some(choice);
                out.push(part);
            }
        }
    }
    for part in &mut out {
        part.asks.dedup();
    }
    out
}

/// A target often goes on to the end of the year. Beside sales that end in June, its total would say that the shops
/// are far behind. So both end on the last day that has the first number.
///
/// A target that says `UP TO` in the model ends there by itself, and moves with the data. This is for one that does not.
fn stop_with_the_data(request: &Request, part: &mut Part, notes: &mut Vec<String>) {
    let Some(choice) = &mut part.choice else { return };
    let Some(target) = choice.fields.iter().find(|(role, _)| *role == "target") else { return };
    let value = request::metric_name(&choice.question.metrics[0]);
    let days = (request.last_day.get(value), request.last_day.get(&target.1));
    if let (Some(value), Some(target)) = days
        && value < target
    {
        let until = json!(format!("Calendar[Date] <= {value}"));
        choice.question.filters.push(until);
        let note = format!(
            "The target goes on after the last day of the data, {value}. Both are counted up to that day."
        );
        if !notes.contains(&note) {
            notes.push(note);
        }
    }
}

/// The pages, in the order in which they are first named. What does not fit on one goes on the next.
fn split<'a>(parts: Vec<Part<'a>>, notes: &mut Vec<String>) -> Vec<(&'a str, Vec<Part<'a>>)> {
    let mut pages: Vec<(&str, Vec<Part>)> = Vec::new();
    let mut over: Vec<Part> = Vec::new();
    for part in parts {
        let at = match pages.iter().position(|(title, _)| *title == part.page) {
            Some(at) => at,
            None => {
                pages.push((part.page, Vec::new()));
                pages.len() - 1
            }
        };
        let page = &mut pages[at].1;
        let same = page.iter().filter(|other| other.is_number() == part.is_number()).count();
        if same < if part.is_number() { NUMBERS } else { CHARTS } {
            page.push(part);
        } else {
            over.push(part);
        }
    }
    if !over.is_empty() {
        notes.push("There was more than fits on one page, so the rest is on \"Details\".".into());
        while !over.is_empty() {
            let rest = over.split_off(over.len().min(CHARTS));
            pages.push(("Details", std::mem::replace(&mut over, rest)));
        }
    }
    pages
}

/// How many there are in all is nothing to act on, and the last line of a table says it. So a number without a target or a
/// change is left out where a table on its page has it as a total, but for one that the person named.
fn leave_out_totals(parts: &mut Vec<Part>, left_out: &mut Vec<LeftOut>) {
    let totals: Vec<Question> = parts
        .iter()
        .filter_map(|part| part.choice.as_ref())
        .filter(|choice| choice.chart == "table" && choice.question.total)
        // Of the largest ten, the total is another number.
        .filter(|choice| choice.question.top.is_none() && choice.question.limit.is_none())
        .map(|choice| choice.question.clone())
        .collect();
    parts.retain(|part| {
        let Some(choice) = part.choice.as_ref().filter(|_| part.is_number()) else { return true };
        let named = part.wanted.chart.is_some() || !part.wanted.limits.is_empty();
        if named || choice.fields.len() > 1 {
            return true;
        }
        let own = &choice.question;
        let is_there = totals
            .iter()
            .any(|one| one.filters == own.filters && one.metrics.contains(&own.metrics[0]));
        if is_there {
            left_out.push(LeftOut {
                asks: part.asks.join(" "),
                why: format!(
                    "{} is the total of a table on the page already. `\"as\": \"number\"` shows it all the same, when the \
                     person asked for it.",
                    part.shape.metrics[0].label
                ),
            });
        }
        !is_there
    });
}

/// Puts everything of one page in its place.
fn lay_out(request: &Request, page: &str, first: bool, parts: &mut Vec<Part>, out: &mut Draft) {
    // Numbers, then what was asked in that order. A table that nobody asked for is there to look things up, and
    // comes last.
    let kind = |part: &Part| match part.choice.as_ref().map(|choice| choice.chart) {
        _ if part.is_number() => 0,
        Some("table" | "cross-tab")
            if part.wanted.aim != Some(Aim::Exact) && part.wanted.chart.is_none() =>
        {
            2
        }
        _ => 1,
    };
    parts.sort_by_key(kind);
    let numbers = parts.iter().filter(|part| part.is_number()).count();
    let kinds: Vec<usize> = parts[numbers..].iter().map(kind).collect();
    let mut charts: Vec<Option<Part>> = parts.split_off(numbers).into_iter().map(Some).collect();
    let sizes: Vec<page::Size> = charts.iter().flatten().map(size_of).collect();
    parts.extend(page::order(&sizes, &kinds).into_iter().filter_map(|n| charts[n].take()));
    if let Some(Part { choice: Some(lead), shape, .. }) = parts.get_mut(numbers) {
        callout(lead, shape);
    }

    let filters = page_filters(request, parts, &mut out.notes);
    let headline = if first { headline(request, parts, &mut out.notes) } else { None };
    let mut taken: BTreeSet<String> = out.widgets.iter().map(|widget| widget.id.clone()).collect();
    let place = |x: usize, y: usize, w: usize, h: usize| json!({ "x": x, "y": y, "w": w, "h": h });
    let mut y = 0;
    // The answer comes first, over the whole page. The filters stand between it and what they change.
    if let Some(words) = headline {
        let height = page::answer_height(&words);
        out.widgets.push(Widget {
            id: words::id("headline", &mut taken),
            page: page.into(),
            kind: "words",
            place: place(0, y, dash_model::Place::COLUMNS as usize, height),
            words: Some(words),
            look: Some("answer"),
            ..Widget::default()
        });
        y += height;
    }
    if !filters.is_empty() {
        let mut x = 0;
        for filter in filters {
            out.widgets.push(Widget {
                id: words::id(&format!("filter {}", filter.label), &mut taken),
                page: page.into(),
                kind: "filter",
                place: place(x, y, page::FILTER, page::TOP),
                title: Some(filter.label),
                field: Some(filter.field),
                set: filter.set,
                ..Widget::default()
            });
            x += page::FILTER;
        }
        y += page::TOP;
    }
    let sliders = sliders(request, parts);
    let (places, below) = page::sliders(y, sliders.len());
    for (input, at) in sliders.iter().zip(places) {
        out.widgets.push(Widget {
            id: words::id(&format!("set {}", input.label), &mut taken),
            page: page.into(),
            kind: "filter",
            place: place(at.x, at.y, at.w, at.h),
            title: Some(input.label.clone()),
            input: Some(input.name.clone()),
            ..Widget::default()
        });
    }
    y = below;

    let chosen = |part: &Part| part.choice.clone().expect("every part has its chart by now");
    let sizes: Vec<page::Size> = parts[numbers..].iter().map(size_of).collect();
    let (above, below) = page::arrange(y, numbers, &sizes);
    let mut titles: BTreeSet<String> = BTreeSet::new();
    // What holds for the whole page is not said over each chart.
    let everywhere = |filter: &Value| {
        parts.len() > 1
            && parts.iter().all(|part| {
                part.choice.as_ref().is_some_and(|choice| choice.question.filters.contains(filter))
            })
    };
    for (part, at) in parts.iter().zip(above.into_iter().chain(below)) {
        let choice = chosen(part);
        let title = title_of(request, part, &choice, &everywhere, &mut titles, &mut out.notes);
        let says = says(request, parts, part, &mut out.notes);
        let mut fields = Map::new();
        for (role, name) in &choice.fields {
            let all = fields.entry(*role).or_insert_with(|| json!([]));
            all.as_array_mut().expect("it was just made").push(json!(name));
        }
        out.notes.extend(choice.notes);
        if part.wanted.title.is_some() {
            out.notes.extend(unsaid(request, part, &choice.question, &title, &everywhere));
        }
        out.widgets.push(Widget {
            id: words::id(&title, &mut taken),
            page: page.into(),
            kind: "data",
            place: place(at.x, at.y, at.w, at.h),
            title: Some(title),
            words: says,
            shown: Some(choice.chart),
            question: Some(choice.question),
            fields,
            chart: choice.settings,
            group: (part.is_number() && numbers > 1).then(|| format!("{page}-numbers")),
            asks: part.asks.clone(),
            why: Some(choice.why),
            ..Widget::default()
        });
    }
    let note = request.note.as_deref().map(str::trim).filter(|note| first && !note.is_empty());
    if let Some(note) = note
        && whole(request, parts, note, "note", &mut out.notes)
    {
        let own = out.widgets.iter().filter(|widget| widget.page == page);
        let end = |widget: &Widget| {
            let of = |key: &str| widget.place[key].as_u64().unwrap_or_default() as usize;
            of("y") + of("h")
        };
        let y = own.map(end).max().unwrap_or(0);
        out.widgets.push(Widget {
            id: words::id("about these numbers", &mut taken),
            page: page.into(),
            kind: "words",
            place: place(0, y, dash_model::Place::COLUMNS as usize, page::words_height(note)),
            title: Some("About these numbers".into()),
            words: Some(note.into()),
            ..Widget::default()
        });
    }
}

fn size_of(part: &Part) -> page::Size {
    let choice = part.choice.as_ref().expect("every part has its chart by now");
    let top = choice.question.top.as_ref();
    // The rest is one more.
    let shown = top.map_or(usize::MAX, |top| top.count + usize::from(top.rest));
    let mut size = page::size(choice.chart, &part.shape, shown, choice.question.total);
    if let Some(says) = part.wanted.says.as_deref().filter(|_| !part.is_number()) {
        size.height += page::line_height(says, size.width);
    }
    size
}

/// The answer under the title of a chart. A big number has none: it is the answer.
fn says(request: &Request, parts: &[Part], part: &Part, notes: &mut Vec<String>) -> Option<String> {
    let says = part.wanted.says.as_deref().map(str::trim).filter(|says| !says.is_empty())?;
    if part.is_number() {
        notes.push(format!("“{says}” is left out: a big number says it already."));
        return None;
    }
    told(request, parts, says, "line", notes)
}

const OPEN: &str = "a metric without its closing brace";

/// Whether every metric in braces is there. A formula is tried where the files are. What is wrong goes into the notes.
/// `what` is the `headline` or the `note`.
fn whole(
    request: &Request,
    parts: &[Part],
    words: &str,
    what: &str,
    notes: &mut Vec<String>,
) -> bool {
    let known = |name: &str| {
        let is_formula = name.contains(|one: char| !one.is_alphanumeric() && one != '_');
        if is_formula {
            return true;
        }
        request.known.iter().any(|one| one == name)
            || parts.iter().any(|part| {
                let own = part.choice.as_ref().map(|choice| &choice.question.metrics);
                own.is_some_and(|all| all.iter().any(|one| request::metric_name(one) == name))
            })
    };
    let names =
        words.split('{').skip(1).map(|piece| piece.split_once('}').map_or(OPEN, |(name, _)| name));
    let unknown = names.into_iter().find(|name| *name == OPEN || !known(name));
    if let Some(name) = unknown {
        notes.push(format!(
            "The {what} is left out: nothing on the page shows {name}, which it needs."
        ));
    }
    unknown.is_none()
}

/// The inputs that move something on the page. One that moves nothing would only make people wonder.
fn sliders<'a>(request: &'a Request, parts: &[Part]) -> Vec<&'a request::InputFacts> {
    let shown: BTreeSet<&str> = parts
        .iter()
        .filter_map(|part| part.choice.as_ref())
        .flat_map(|choice| &choice.question.metrics)
        .map(request::metric_name)
        .collect();
    let moves =
        |input: &&request::InputFacts| input.moves.iter().any(|name| shown.contains(&**name));
    request.inputs.iter().filter(moves).collect()
}

fn page_filters(request: &Request, parts: &mut [Part], notes: &mut Vec<String>) -> Vec<Filter> {
    let mut questions: Vec<(&mut Question, &[String])> = parts
        .iter_mut()
        .filter_map(|part| Some((&mut part.choice.as_mut()?.question, &part.wanted.fields[..])))
        .collect();
    let shared = filters::shared(request, &mut questions);
    // What a part ends with stays its own, and does not keep the page from having a filter for time.
    let ends =
        |filter: &Value| filter.as_str().is_some_and(|text| text.starts_with("Calendar[Date] <= "));
    let kept: Vec<Question> = questions
        .iter()
        .map(|(question, _)| {
            let mut question = (*question).clone();
            question.filters.retain(|filter| !ends(filter));
            question
        })
        .collect();
    let asked: Vec<filters::Asked> = parts
        .iter()
        .zip(&kept)
        .map(|(part, question)| filters::Asked {
            question,
            fields: &part.wanted.fields,
            needs_period: part
                .shape
                .metrics
                .iter()
                .any(|metric| metric.error.as_deref() == Some("needs_period")),
            stages: part.wanted.aim == Some(Aim::Stages),
        })
        .collect();
    let mut all = filters::filters(request, &asked, notes);
    for one in shared {
        match all.iter_mut().find(|other| other.field == one.field) {
            Some(other) => other.set = one.set,
            None => all.insert(0, one),
        }
    }
    // One that cannot be worked out under any filter of the page is said, and shows as an error there.
    for part in parts.iter() {
        for metric in &part.shape.metrics {
            let solved = metric.error.as_deref() == Some("needs_period")
                && all.iter().any(|one| one.set.is_some() && one.field.starts_with("Calendar["));
            if let Some(error) = metric.error.as_ref().filter(|_| !solved) {
                let why = match error.as_str() {
                    "divided_by_zero" => "it would divide by zero",
                    "needs_period" => "it needs a period to compare with",
                    _ => "a value in the files is an error",
                };
                notes.push(format!("{} cannot be worked out: {why}.", metric.label));
            }
        }
    }
    all
}

/// The main point. Its numbers are metrics in braces, so that they follow the data and the filters.
fn headline(request: &Request, parts: &[Part], notes: &mut Vec<String>) -> Option<String> {
    let trimmed = |words: &Option<String>| {
        words.as_deref().map(|words| words.trim().replace('\n', " ")).filter(|all| !all.is_empty())
    };
    // The rules write none: all that they know stands in the tiles below it already.
    let headline = told(request, parts, &trimmed(&request.headline)?, "headline", notes)?;
    let summary = trimmed(&request.summary);
    let summary = summary.and_then(|words| told(request, parts, &words, "summary", notes));
    Some(summary.into_iter().fold(headline, |all, more| format!("{all}\n{more}")))
}

/// Words that say something of the numbers, when all that they name is there. A digit in them is pointed out, since it
/// stays when the numbers change.
fn told(
    request: &Request,
    parts: &[Part],
    words: &str,
    what: &str,
    notes: &mut Vec<String>,
) -> Option<String> {
    if whole(request, parts, words, what, notes) {
        let outside: String =
            words
                .split('{')
                .enumerate()
                .map(|(n, piece)| {
                    if n == 0 { piece } else { piece.split_once('}').map_or("", |(_, rest)| rest) }
                })
                .collect();
        let outside = words::without_dates(&outside);
        // `under 40%` and `the first 2 weeks` are limits when a metric or a question says them too.
        let mut theirs: Vec<String> = parts.iter().flat_map(|part| part.asks.clone()).collect();
        for part in parts {
            theirs.extend(part.shape.metrics.iter().map(|metric| metric.label.clone()));
            theirs.extend(part.wanted.title.clone());
        }
        let theirs = words::numbers(&theirs.join(" "));
        let digits = outside.split_whitespace().find(|word| {
            let own = words::numbers(word);
            !own.is_empty() && !own.is_subset(&theirs)
        });
        if let Some(word) = digits {
            notes.push(format!(
                "The {what} says {word}, which does not follow the data. Leave it only when it is a fixed limit."
            ));
        }
        return Some(words.into());
    }
    None
}

/// What a title that somebody wrote gets wrong or leaves out. One that the rules write has it all.
fn unsaid(
    request: &Request,
    part: &Part,
    question: &Question,
    title: &str,
    everywhere: &dyn Fn(&Value) -> bool,
) -> Vec<String> {
    let mut theirs: Vec<String> = part.asks.clone();
    theirs.extend(part.shape.metrics.iter().map(|metric| metric.label.clone()));
    theirs.extend(serde_json::to_string(question).ok());
    let mut notes: Vec<String> = words::wrong_in(title, &theirs).into_iter().collect();
    if let Some(top) = question.top.as_ref().filter(|top| !top.rest)
        && part.shape.groups.iter().any(|group| group.count > top.count)
        && !title.contains(&top.count.to_string())
    {
        notes.push(format!(
            "“{title}” shows only {} of them, and its title does not say so. `top` with a larger `count` shows more.",
            top.count
        ));
    }
    let own = question.filters.iter().filter(|filter| !everywhere(filter));
    for said in own.filter_map(|filter| match filters::one_value(request, filter) {
        Some((_, value)) => value["name"].as_str().or(value.as_str()).map(String::from),
        // A limit such as `above 0` is often what the title says in words.
        None => filters::said(filter)
            .filter(|_| !filter.as_str().is_some_and(|text| text.contains(['<', '>']))),
    }) {
        // A bare number says nothing in a title.
        if said.parse::<f64>().is_ok() {
            continue;
        }
        // One word of it is enough. `Weekend nights` has none of `Saturday or Sunday`, so the note only says “may”.
        if !words::shares_a_word(title, &said) {
            notes.push(format!("“{}” shows only {said}, and may not say so.", title.trim()));
        }
    }
    notes
}

fn title_of(
    request: &Request,
    part: &Part,
    choice: &Choice,
    everywhere: &dyn Fn(&Value) -> bool,
    taken: &mut BTreeSet<String>,
    notes: &mut Vec<String>,
) -> String {
    if let Some(title) = &part.wanted.title {
        if !taken.insert(title.clone()) {
            notes.push(format!(
                "“{title}” is the title of two things on the page. Give one of them another."
            ));
        }
        return title.clone();
    }
    let mut title = {
        let mut title = words::title(choice.chart, &part.shape.metrics, &part.shape.groups);
        // With the rest beside them, everything is there and the title need not say more.
        if let Some(top) = choice.question.top.as_ref().filter(|top| !top.rest) {
            let which = if top.lowest { "lowest" } else { "top" };
            title += &format!(", {which} {}", top.count);
        }
        for filter in &choice.question.filters {
            if let Some((_, value)) = filters::one_value(request, filter) {
                let name = value["name"].as_str().or(value.as_str()).map(String::from);
                title += &format!(", {}", name.unwrap_or_else(|| value.to_string()));
            } else if !everywhere(filter)
                && let Some(said) = filters::said(filter)
            {
                title += &format!(", {said}");
            }
        }
        // What it leaves out, such as other shops, would not fit into a question.
        let bare = title == words::title(choice.chart, &part.shape.metrics, &part.shape.groups);
        part.asks
            .first()
            .filter(|_| bare)
            .and_then(|asks| {
                words::from_question(asks, &part.shape.metrics, &part.shape.groups, &title)
            })
            .filter(|own| !taken.contains(own))
            .unwrap_or(title)
    };
    if !taken.insert(title.clone()) {
        title += match choice.chart {
            "table" | "cross-tab" => " in numbers",
            "number" => " in total",
            _ => " in detail",
        };
        taken.insert(title.clone());
    }
    title
}
