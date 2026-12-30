//! From the parts to the text. What is written always reads back as the same parts: that is tried before it is given
//! out, and names that would be read as something else get their full form.

use canvas_metrics::Unit;
use serde::Serialize;

use crate::chart::chart;
use crate::how::unit_word;
use crate::names::Names;
use crate::problem::{Code, Part, Problem, Result};
use crate::read::{formula, read};
use crate::sentence::{Control, Filter, Group, Metric, Order, Sentence, Show, Test, Top};

/// A stretch of the text. Those with a `part` are what a press opens a menu on; the others are words between them.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Piece {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<Part>,
}

/// The sentence as text.
pub fn text(sentence: &Sentence, names: &Names) -> Result<String> {
    write(sentence, names).map(|pieces| joined(&pieces))
}

fn joined(pieces: &[Piece]) -> String {
    pieces.iter().map(|piece| piece.text.as_str()).collect()
}

/// The sentence in pieces, which together are its text.
pub fn write(sentence: &Sentence, names: &Names) -> Result<Vec<Piece>> {
    let sentence = &tidied(sentence, names)?;
    let mut full: Vec<usize> = Vec::new();
    let mut writer = Writer::new(names, &full);
    writer.sentence(sentence);
    let count = writer.count;
    let good = |pieces: &[Piece]| read(&joined(pieces), names).as_ref() == Ok(sentence);
    let mut pieces = writer.pieces;
    // A label such as “Sold by month” can swallow what comes after another one. Then names are written in full, one more
    // at a time, until it is clear.
    for name in 0..count {
        if good(&pieces) {
            return Ok(pieces);
        }
        full.push(name);
        let mut writer = Writer::new(names, &full);
        writer.sentence(sentence);
        pieces = writer.pieces;
    }
    if good(&pieces) {
        return Ok(pieces);
    }
    Err(Problem::new(
        Code::Syntax,
        "There are no words for this widget. Take one of its parts out.",
    ))
}

/// The same with every name and value as the model has it.
pub(crate) fn tidied(sentence: &Sentence, names: &Names) -> Result<Sentence> {
    let mut sentence = sentence.clone();
    if let Sentence::Set(set) = &mut sentence {
        tidy_metric(&mut set.input, names);
    }
    if let Sentence::Show(show) = &mut sentence {
        for metric in &mut show.metrics {
            metric.change &= !metric.how.is_some_and(|how| how.is_change());
            if let Some(per) = &mut metric.per {
                tidy_field(&mut per.field, names);
            }
            match &mut metric.is {
                Some(is) => *is = formula(is)?,
                None => tidy_metric(&mut metric.metric, names),
            }
        }
        if let Some(chart) = show.chart.as_mut()
            && let Some(known) = self::chart(chart)
        {
            *chart = known.name.into();
        }
    }
    for group in sentence.groups_mut() {
        tidy_field(&mut group.field, names);
        if let Some(by) = group.top.as_mut().and_then(|top| top.by.as_mut()) {
            tidy_metric(by, names);
        }
    }
    for filter in sentence.filters_mut().into_iter().flatten() {
        match filter {
            Filter::All { .. } => {}
            Filter::Formula { formula: own } => *own = formula(own)?,
            Filter::Field(filter) => {
                tidy_field(&mut filter.field, names);
                match &mut filter.with {
                    Some(with) => tidy_metric(with, names),
                    None => {
                        for value in filter.test.values_mut() {
                            names.fit(&filter.field, value);
                        }
                    }
                }
            }
        }
    }
    Ok(sentence)
}

/// What people see also does, where it is clear.
fn tidy_metric(name: &mut String, names: &Names) {
    if let Some(metric) = names.metric(name).or_else(|| names.labelled(name)) {
        name.clone_from(&metric.name);
    }
}

fn tidy_field(field: &mut String, names: &Names) {
    let called = names.called(field);
    let info = names.field(field).or(if let [one] = called.as_slice() { Some(one) } else { None });
    if let Some(info) = info {
        *field = info.field.to_string();
    }
}

struct Writer<'a> {
    names: &'a Names,
    /// The names to write in full, by their place in the sentence.
    full: &'a [usize],
    count: usize,
    pieces: Vec<Piece>,
}

impl<'a> Writer<'a> {
    fn new(names: &'a Names, full: &'a [usize]) -> Writer<'a> {
        Writer { names, full, count: 0, pieces: Vec::new() }
    }

    fn say(&mut self, text: &str) {
        match self.pieces.last_mut() {
            Some(last) if last.part.is_none() => last.text.push_str(text),
            _ => self.pieces.push(Piece { text: text.into(), part: None }),
        }
    }

    fn part(&mut self, text: String, part: Part) {
        self.pieces.push(Piece { text, part: Some(part) });
    }

    fn in_full(&mut self) -> bool {
        self.count += 1;
        self.full.contains(&(self.count - 1))
    }

    /// `, `, and ` and ` before the last.
    fn between(&mut self, at: usize, count: usize) {
        match at {
            0 => {}
            _ if at + 1 == count => self.say(" and "),
            _ => self.say(", "),
        }
    }

    fn sentence(&mut self, sentence: &Sentence) {
        match sentence {
            Sentence::Show(show) => self.show(show),
            Sentence::Filter(control) => self.control(control),
            Sentence::Set(set) => {
                self.say("Set ");
                let text = self.metric_name(&set.input);
                self.part(text, Part::Metric(0));
                self.look(set.look.as_ref(), &Sentence::SETS);
            }
        }
    }

    fn show(&mut self, show: &Show) {
        self.say("Show ");
        for (i, metric) in show.metrics.iter().enumerate() {
            self.between(i, show.metrics.len());
            let text = self.metric(metric);
            self.part(text, Part::Metric(i));
        }
        for (i, group) in show.by.iter().enumerate() {
            if i == 0 {
                self.say(" by ");
            }
            self.between(i, show.by.len());
            let text = self.group(group);
            self.part(text, Part::Group(i));
        }
        if let Some(name) = &show.chart {
            self.say(" as ");
            self.part(chart(name).map_or_else(|| name.clone(), |chart| chart.words()), Part::Chart);
        }
        if let Some(each) = &show.each {
            self.say(", one for each ");
            let text = self.group(each);
            self.part(text, Part::Each);
        }
        self.filters(&show.filters, if show.each.is_some() { ", for " } else { " for " });
        if show.total {
            self.say(", ");
            self.part("with a total".into(), Part::Total);
        }
    }

    fn control(&mut self, control: &Control) {
        self.say("Filter by ");
        let text = self.group(&control.by);
        self.part(text, Part::Group(0));
        self.look(control.look.as_ref(), &Sentence::LOOKS);
        self.filters(&control.filters, " for ");
    }

    fn look(&mut self, look: Option<&String>, looks: &[(&str, &str)]) {
        let Some(name) = look else { return };
        self.say(" as ");
        let known = looks.iter().find(|(_, look)| look == name);
        let text = match known {
            Some((article, look)) if !article.is_empty() => format!("{article} {look}"),
            _ => name.clone(),
        };
        self.part(text, Part::Chart);
    }

    fn metric(&mut self, metric: &Metric) -> String {
        let mut text = match &metric.is {
            Some(is) if *is == metric.metric => format!("{{{is}}}"),
            Some(is) => format!("{{{is}}} called \"{}\"", metric.metric.replace('"', "\"\"")),
            None => self.metric_name(&metric.metric),
        };
        let order = metric.order.map(|order| match order {
            Order::LargestFirst => "largest first".to_string(),
            Order::SmallestFirst => "smallest first".to_string(),
        });
        let change = metric.change.then(|| "as the change".to_string());
        let per = metric.per.as_ref();
        let per = per.map(|per| format!("{} {}", per.take.words(), self.field(&per.field)));
        let how = metric.how.map(|how| how.words());
        let brackets: Vec<String> = [per, how, order, change].into_iter().flatten().collect();
        if !brackets.is_empty() {
            text.push_str(&format!(" ({})", brackets.join(", ")));
        }
        text
    }

    fn metric_name(&mut self, name: &str) -> String {
        let full = self.in_full();
        match self.names.metric(name) {
            Some(metric) if !full => {
                metric.shown().split_whitespace().collect::<Vec<_>>().join(" ")
            }
            None if !full => name.into(),
            _ => format!("'{}'", name.replace('\'', "''")),
        }
    }

    fn field(&mut self, field: &str) -> String {
        match (self.in_full(), self.names.field(field)) {
            (false, _) => self.names.shown(field).split_whitespace().collect::<Vec<_>>().join(" "),
            (true, Some(_)) => field.into(),
            // A full name reads back by itself.
            (true, None) if canvas_metrics::read_field(field).is_ok() => field.into(),
            (true, None) => format!("'{}'", field.replace('\'', "''")),
        }
    }

    fn group(&mut self, group: &Group) -> String {
        let field = self.field(&group.field);
        let mut brackets: Vec<String> =
            group.each.map(|unit| unit_word(unit).into()).into_iter().collect();
        if let Some(ranges) = &group.ranges {
            let ends = [("of", ranges.width), ("from", ranges.from), ("to", ranges.to)];
            let ends = ends.iter().filter_map(|(word, n)| Some(format!(" {word} {}", (*n)?)));
            brackets.push(format!("in ranges{}", ends.collect::<String>()));
        }
        if let Some(Top { count, by, lowest, rest }) = &group.top {
            let mut top = format!("{} {count}", if *lowest { "bottom" } else { "top" });
            if let Some(by) = by {
                top.push_str(&format!(" by {}", self.metric_name(by)));
            }
            if *rest {
                top.push_str(" and the rest");
            }
            brackets.push(top);
        }
        if group.last_first {
            let time = self.names.field(&group.field).is_some_and(|info| info.is_period());
            brackets.push(if time { "latest first" } else { "last first" }.into());
        }
        if brackets.is_empty() { field } else { format!("{field} ({})", brackets.join(", ")) }
    }

    fn filters(&mut self, filters: &[Filter], before: &str) {
        for (i, filter) in filters.iter().enumerate() {
            if i == 0 {
                self.say(before);
            }
            self.between(i, filters.len());
            let text = match filter {
                Filter::All { all } => format!("all {all}"),
                Filter::Formula { formula } => format!("{{{formula}}}"),
                Filter::Field(filter) => {
                    let field = self.field(&filter.field);
                    let with = filter.with.as_ref();
                    let with = with.map(|with| format!(" with {}", self.metric_name(with)));
                    let each = |unit: Unit| format!(" ({})", unit_word(unit));
                    format!(
                        "{field}{}{} {}",
                        filter.each.map(each).unwrap_or_default(),
                        with.unwrap_or_default(),
                        test(&filter.test)
                    )
                }
            };
            self.part(text, Part::Filter(i));
        }
    }
}

pub(crate) fn test(test: &Test) -> String {
    let list = |all: &[crate::value::Value]| {
        let all: Vec<String> = all.iter().map(ToString::to_string).collect();
        match all.split_last() {
            Some((last, first)) if !first.is_empty() => format!("{} or {last}", first.join(", ")),
            _ => all.concat(),
        }
    };
    let quoted = |text: &str| format!("\"{}\"", text.replace('"', "\"\""));
    match test {
        Test::Is(all) => list(all),
        Test::Not(all) => format!("not {}", list(all)),
        Test::Over(x) => format!("{} {x}", if x.is_time() { "after" } else { "over" }),
        Test::Under(x) => format!("{} {x}", if x.is_time() { "before" } else { "under" }),
        Test::AtLeast(x) => format!("{} {x}", if x.is_time() { "from" } else { "at least" }),
        Test::AtMost(x) => format!("{} {x}", if x.is_time() { "up to" } else { "at most" }),
        Test::Between([from, to]) => format!("from {from} to {to}"),
        Test::Contains(text) => format!("containing {}", quoted(text)),
        Test::StartsWith(text) => format!("starting with {}", quoted(text)),
    }
}
