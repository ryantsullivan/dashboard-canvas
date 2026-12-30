//! From text to the parts of a sentence. Upper and lower case are the same, and the parts after the metrics can come in
//! any order. `docs/SENTENCE.md` has the words.

use canvas_metrics::{Expr, Ranges, read_field, read_formula};

use crate::chart::CHARTS;
use crate::how::{How, Per, Take, unit};
use crate::names::Names;
use crate::problem::{Code, Problem, Result};
use crate::sentence::{
    Control, FieldFilter, Filter, Group, Metric, Order, Sentence, Set, Show, Test, Top,
};
use crate::value::Value;

/// Longer than anybody writes, and short enough to be read at every key.
const LONGEST: usize = 5_000;

/// Reads a sentence. Metrics, fields and charts that are not there are kept as they are written, and
/// [`crate::problems`] names them.
pub fn read(text: &str, names: &Names) -> Result<Sentence> {
    let mut reader = Reader { text: text.chars().collect(), at: 0, names };
    if reader.text.len() > LONGEST {
        return Err(Problem::new(Code::Syntax, "This is too long for one widget."));
    }
    if reader.word("show") {
        reader.show()
    } else if reader.word("filter") {
        reader.control()
    } else if reader.word("set") {
        reader.set()
    } else {
        reader.wrong("“Show”, “Filter by” or “Set”")
    }
}

/// A formula of the metrics language, as that writes it.
pub(crate) fn formula(text: &str) -> Result<String> {
    parsed(text).map(|x| x.to_string())
}

pub(crate) fn parsed(text: &str) -> Result<Expr> {
    read_formula(text).map_err(|p| Problem { at: p.at, ..Problem::new(Code::Syntax, p.message) })
}

struct Reader<'a> {
    text: Vec<char>,
    at: usize,
    names: &'a Names,
}

/// The words that begin another part.
const PARTS: [&str; 9] = [
    "by",
    "as",
    "for",
    "where",
    "with a total",
    "with total",
    "one for each",
    "one small chart for each",
    "a small chart for each",
];
/// The words of a test, which end the name of a field that is not known.
const TESTS: [&str; 18] = [
    "is",
    "not",
    "over",
    "more than",
    "after",
    "under",
    "less than",
    "before",
    "at least",
    "at most",
    "up to",
    "from",
    "between",
    "containing",
    "contains",
    "starting with",
    "starts with",
    "blank",
];

fn part_of_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn tidy(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl<'a> Reader<'a> {
    fn space(&mut self) {
        while self.text.get(self.at).is_some_and(|c| c.is_whitespace()) {
            self.at += 1;
        }
    }

    fn peek(&mut self) -> Option<char> {
        self.space();
        self.text.get(self.at).copied()
    }

    /// Where these words end, if they stand at `from`.
    fn stands(&self, words: &str, from: usize) -> Option<usize> {
        let mut at = from;
        let mut last = ' ';
        for c in words.chars() {
            if c == ' ' {
                let start = at;
                while self.text.get(at).is_some_and(|c| c.is_whitespace()) {
                    at += 1;
                }
                if at == start {
                    return None;
                }
            } else {
                let own = self.text.get(at)?;
                if *own != c && !own.to_lowercase().eq(c.to_lowercase()) {
                    return None;
                }
                at += 1;
            }
            last = c;
        }
        let goes_on = part_of_word(last) && self.text.get(at).is_some_and(|c| part_of_word(*c));
        (!words.is_empty() && !goes_on).then_some(at)
    }

    fn word(&mut self, words: &str) -> bool {
        self.space();
        let end = self.stands(words, self.at);
        self.at = end.unwrap_or(self.at);
        end.is_some()
    }

    fn any(&mut self, words: &[&str]) -> bool {
        words.iter().any(|words| self.word(words))
    }

    fn sees(&mut self, words: &[&str]) -> bool {
        self.space();
        words.iter().any(|words| self.stands(words, self.at).is_some())
    }

    fn sign(&mut self, sign: char) -> bool {
        let yes = self.peek() == Some(sign);
        self.at += usize::from(yes);
        yes
    }

    fn fail<T>(&self, at: usize, message: impl Into<String>) -> Result<T> {
        Err(Problem { at: Some(at), ..Problem::new(Code::Syntax, message) })
    }

    fn wrong<T>(&mut self, wanted: &str) -> Result<T> {
        self.space();
        let found: String =
            self.text[self.at..].iter().take_while(|c| !c.is_whitespace()).collect();
        let found = if found.is_empty() { "the end".into() } else { format!("“{found}”") };
        self.fail(self.at, format!("Here {wanted} should come, and not {found}."))
    }

    /// Whether the end of a name can be here: another part begins, or a list goes on.
    fn ends(&mut self, more: &[&str]) -> bool {
        matches!(self.peek(), None | Some(',' | '('))
            || self.is_last()
            || self.sees(&["and"])
            || self.sees(&PARTS)
            || self.sees(more)
    }

    /// Nothing more, but perhaps for a full stop.
    fn is_last(&mut self) -> bool {
        self.space();
        matches!(&self.text[self.at..], [] | ['.'])
    }

    /// Everything up to a sign or one of these words.
    fn run(&mut self, stops: &[&str]) -> String {
        self.space();
        let start = self.at;
        let mut fresh = true;
        while let Some(c) = self.text.get(self.at) {
            if matches!(c, ',' | '(' | ')' | '{' | '}' | '"')
                || fresh
                    && self.at > start
                    && stops.iter().any(|stop| self.stands(stop, self.at).is_some())
            {
                break;
            }
            fresh = !part_of_word(*c);
            self.at += 1;
        }
        tidy(&self.text[start..self.at].iter().collect::<String>())
    }

    /// Between two of the same sign, which is written twice to stand for itself.
    fn between(&mut self, sign: char) -> Result<Option<String>> {
        if self.peek() != Some(sign) {
            return Ok(None);
        }
        let start = self.at;
        let mut out = String::new();
        self.at += 1;
        while let Some(c) = self.text.get(self.at) {
            self.at += 1;
            if *c == sign {
                if self.text.get(self.at) != Some(&sign) {
                    return Ok(Some(out));
                }
                self.at += 1;
            }
            out.push(*c);
        }
        self.fail(start, format!("The {sign} here is not closed."))
    }

    /// The longest of these names that stands here, and everything that it can mean.
    fn longest<T>(&mut self, all: impl Iterator<Item = (&'a str, T)>) -> Option<(usize, Vec<T>)> {
        self.space();
        let mut found: Option<(usize, Vec<T>)> = None;
        for (name, what) in all {
            let Some(end) = self.stands(&tidy(name), self.at) else { continue };
            match &mut found {
                Some((longest, all)) if *longest == end => all.push(what),
                Some((longest, _)) if *longest > end => {}
                _ => found = Some((end, vec![what])),
            }
        }
        found
    }

    /// Goes on with a list. A comma before another part does not.
    fn more(&mut self) -> bool {
        let start = self.at;
        if self.sign(',') {
            if !self.word("and") && self.sees(&PARTS) {
                self.at = start;
                return false;
            }
            return true;
        }
        self.word("and")
    }

    fn show(&mut self) -> Result<Sentence> {
        let mut show = Show::default();
        loop {
            let metric = self.metric()?;
            show.metrics.push(metric);
            if !self.more() {
                break;
            }
        }
        let mut seen: Vec<&str> = Vec::new();
        while !self.is_last() {
            self.sign(',');
            self.space();
            let start = self.at;
            let part = if self.word("by") {
                loop {
                    let group = self.group()?;
                    show.by.push(group);
                    if !self.more() {
                        break "by";
                    }
                }
            } else if self.any(&PARTS[6..]) {
                show.each = Some(self.group()?);
                "one for each"
            } else if self.word("as") {
                show.chart = Some(self.chart()?);
                "as"
            } else if self.any(&["with a total", "with total"]) {
                show.total = true;
                "with a total"
            } else if self.any(&["for", "where"]) {
                show.filters = self.filters()?;
                "for"
            } else {
                return self.wrong("“by”, “as”, “for” or the end");
            };
            if seen.contains(&part) {
                return self.fail(start, format!("“{part}” is there twice."));
            }
            seen.push(part);
        }
        Ok(Sentence::Show(show))
    }

    fn control(&mut self) -> Result<Sentence> {
        if !self.word("by") {
            return self.wrong("“by” and a field");
        }
        let mut control = Control { by: self.group()?, look: None, filters: Vec::new() };
        while !self.is_last() {
            self.sign(',');
            if control.look.is_none() && self.word("as") {
                control.look = Some(self.look(&Sentence::LOOKS)?);
            } else if control.filters.is_empty() && self.any(&["for", "where"]) {
                control.filters = self.filters()?;
            } else {
                return self.wrong("“as”, “for” or the end");
            }
        }
        Ok(Sentence::Filter(control))
    }

    /// `a menu`, or the words as they are when it is none of these.
    fn look(&mut self, looks: &[(&'static str, &'static str)]) -> Result<String> {
        let start = self.at;
        let _ = self.any(&["an", "a"]);
        if let Some((end, all)) = self.longest(looks.iter().map(|(_, look)| (*look, *look))) {
            self.at = end;
            return Ok(all[0].into());
        }
        self.at = start;
        self.unknown(&["for", "where"], "how it looks")
    }

    fn set(&mut self) -> Result<Sentence> {
        let input = self.metric_name(&[])?;
        let look = if self.word("as") { Some(self.look(&Sentence::SETS)?) } else { None };
        if !self.is_last() {
            return self.wrong("“as” or the end");
        }
        Ok(Sentence::Set(Set { input, look }))
    }

    fn unknown(&mut self, stops: &[&str], wanted: &str) -> Result<String> {
        if self.sees(stops) {
            return self.wrong(wanted);
        }
        let name = self.run(stops);
        let name = name.strip_suffix('.').unwrap_or(&name).to_string();
        if name.is_empty() { self.wrong(wanted) } else { Ok(name) }
    }

    /// The formula between `{` and `}`. Either can stand in a name or a text inside.
    fn braces(&mut self) -> Result<Option<String>> {
        if self.peek() != Some('{') {
            return Ok(None);
        }
        let start = self.at + 1;
        let mut close = None;
        let mut at = start;
        while let Some(c) = self.text.get(at) {
            match (close, *c) {
                (Some(end), c) if c == end => close = None,
                (Some(_), _) => {}
                (None, '"' | '\'') => close = Some(*c),
                (None, '[') => close = Some(']'),
                (None, '}') => {
                    let inside: String = self.text[start..at].iter().collect();
                    self.at = at + 1;
                    let shift = |p: Problem| Problem { at: p.at.map(|own| own + start), ..p };
                    return formula(&inside).map(Some).map_err(shift);
                }
                _ => {}
            }
            at += 1;
        }
        self.fail(start - 1, "The { here is not closed.")
    }

    fn metric(&mut self) -> Result<Metric> {
        let mut metric = Metric::default();
        if let Some(is) = self.braces()? {
            let name = if self.word("called") {
                match self.between('"')? {
                    Some(name) if !name.trim().is_empty() => Some(name),
                    _ => return self.wrong("a name in quotes"),
                }
            } else {
                None
            };
            match (parsed(&is)?, name) {
                // A formula that is only a metric.
                (Expr::Name(own), None) => {
                    metric.metric = self.names.metric(&own).map_or(own, |m| m.name.clone())
                }
                (_, name) => {
                    metric.metric = name.unwrap_or_else(|| is.clone());
                    metric.is = Some(is);
                }
            }
        } else {
            metric.metric = self.metric_name(&[])?;
        }
        if self.sign('(') {
            loop {
                self.space();
                let start = self.at;
                let take = Take::ALL.into_iter().find(|take| self.word(take.words()));
                if let (Some(take), None) = (take, &metric.per) {
                    metric.per = Some(Per { take, field: self.field(true)? });
                    if !self.sign(',') {
                        break;
                    }
                    continue;
                }
                self.at = start;
                let words = self.run(&[]).to_lowercase();
                let order = match words.as_str() {
                    "largest first" => Some(Order::LargestFirst),
                    "smallest first" => Some(Order::SmallestFirst),
                    _ => None,
                };
                let how = How::read(&words);
                if order.is_some() && metric.order.is_none() {
                    metric.order = order;
                } else if how.is_some() && metric.how.is_none() {
                    metric.how = how;
                } else if words == "as the change" && !metric.change {
                    metric.change = true;
                } else {
                    let message = format!(
                        "“{words}” cannot stand here. There are last year, change from last year, growth from last \
                         year, share of total, last 28 days, year to date, running total, average per Customer, largest first and as the change."
                    );
                    return self.fail(start, message);
                }
                if !self.sign(',') {
                    break;
                }
            }
            if !self.sign(')') {
                return self.wrong("“)”");
            }
        }
        Ok(metric)
    }

    /// The name of the metric that these words mean, or the words when there is none.
    fn metric_name(&mut self, stops: &[&str]) -> Result<String> {
        self.space();
        let start = self.at;
        if let Some(name) = self.between('\'')? {
            return Ok(self.names.metric(&name).map_or(name, |metric| metric.name.clone()));
        }
        let names = self.names;
        let all = || {
            names.metrics.iter().flat_map(|metric| {
                let label = metric.label.as_deref().map(|label| (label, metric));
                [(metric.name.as_str(), metric)].into_iter().chain(label)
            })
        };
        for skip in ["", "the"] {
            self.at = start;
            if !skip.is_empty() && !self.word(skip) {
                break;
            }
            let Some((end, mut found)) = self.longest(all()) else { continue };
            self.at = end;
            if !self.ends(stops) && self.peek() != Some(')') {
                continue;
            }
            self.at = end;
            found.dedup_by(|a, b| a.name == b.name);
            if let [one] = found.as_slice() {
                return Ok(one.name.clone());
            }
            let words: String = self.text[start..end].iter().collect();
            return Err(Problem {
                at: Some(start),
                choices: found.iter().map(|metric| format!("'{}'", metric.name)).collect(),
                ..Problem::new(
                    Code::TwoMeanings,
                    format!("There are {} metrics called “{words}”.", found.len()),
                )
            });
        }
        self.at = start;
        let stops: Vec<&str> = PARTS.iter().chain(&["and"]).chain(stops).copied().collect();
        self.unknown(&stops, "a metric")
    }

    /// The full name of the field that these words mean, or the words when there is none.
    fn field(&mut self, in_filter: bool) -> Result<String> {
        self.space();
        let start = self.at;
        if let Some(end) = self.full_name() {
            let text: String = self.text[start..end].iter().collect();
            self.at = end;
            let name = read_field(&text)
                .map_err(|p| Problem { at: Some(start), ..Problem::new(Code::Syntax, p.message) })?
                .to_string();
            return Ok(self.names.field(&name).map_or(name, |info| info.field.to_string()));
        }
        let names = self.names;
        if let Some(name) = self.between('\'')? {
            return Ok(match names.called(&name).as_slice() {
                [one] => one.field.to_string(),
                _ => name,
            });
        }
        let all = || names.fields.iter().map(|info| (info.field.field.as_str(), info));
        for skip in ["", "the"] {
            self.at = start;
            if !skip.is_empty() && !self.word(skip) {
                break;
            }
            let Some((end, found)) = self.longest(all()) else { continue };
            self.at = end;
            if !in_filter && !self.ends(&[]) {
                continue;
            }
            self.at = end;
            let fields = names.called(&found[0].field.field);
            if let [one] = fields.as_slice() {
                return Ok(one.field.to_string());
            }
            let column = &found[0].field.field;
            return Err(Problem {
                at: Some(start),
                choices: fields.iter().map(|info| info.field.to_string()).collect(),
                ..Problem::new(
                    Code::TwoMeanings,
                    format!("There are {} fields called “{column}”.", fields.len()),
                )
            });
        }
        self.at = start;
        let mut stops: Vec<&str> = PARTS.iter().chain(&["and"]).copied().collect();
        if in_filter {
            stops.extend(TESTS);
        }
        self.unknown(&stops, "a field")
    }

    /// Where `Shops[Region]` ends, or `'Our shops'[Region]`.
    fn full_name(&self) -> Option<usize> {
        let mut at = self.at;
        let ended = |at: usize, close: char| {
            let mut at = at + 1;
            loop {
                if self.text.get(at)? == &close {
                    if self.text.get(at + 1) != Some(&close) {
                        return Some(at + 1);
                    }
                    at += 1;
                }
                at += 1;
            }
        };
        if self.text.get(at) == Some(&'\'') {
            at = ended(at, '\'')?;
        } else {
            while self.text.get(at).is_some_and(|c| part_of_word(*c)) {
                at += 1;
            }
        }
        if at == self.at || self.text.get(at) != Some(&'[') { None } else { ended(at, ']') }
    }

    fn group(&mut self) -> Result<Group> {
        let mut group = Group { field: self.field(false)?, ..Group::default() };
        if !self.sign('(') {
            return Ok(group);
        }
        loop {
            self.space();
            let start = self.at;
            let lowest = self.word("bottom");
            if group.top.is_none() && (lowest || self.word("top")) {
                group.top = Some(self.top(lowest)?);
            } else {
                let words = self.run(&[]).to_lowercase();
                let each = words.strip_prefix("each ").or(words.strip_prefix("by "));
                match (words.as_str(), unit(each.unwrap_or(&words))) {
                    ("last first" | "latest first" | "z to a", _) => group.last_first = true,
                    (_, Some(unit)) if group.each.is_none() => group.each = Some(unit),
                    _ if group.ranges.is_none() && ranges(&words).is_some() => {
                        group.ranges = ranges(&words);
                    }
                    _ => {
                        let message = format!(
                            "“{words}” cannot stand here. There are top 5, bottom 5, last first, for a date week, month, \
                             quarter or year, and for a number in ranges of 50."
                        );
                        return self.fail(start, message);
                    }
                }
            }
            if !self.sign(',') {
                break;
            }
        }
        if self.sign(')') { Ok(group) } else { self.wrong("“)”") }
    }

    fn top(&mut self, lowest: bool) -> Result<Top> {
        const REST: [&str; 2] = ["and the rest", "with the rest"];
        self.space();
        let start = self.at;
        while self.text.get(self.at).is_some_and(char::is_ascii_digit) {
            self.at += 1;
        }
        let count: String = self.text[start..self.at].iter().collect();
        let Some(count) = count.parse().ok().filter(|n| (1..=1000).contains(n)) else {
            self.at = start;
            return self.wrong("a number from 1 to 1000");
        };
        let by = if self.word("by") { Some(self.metric_name(&REST)?) } else { None };
        Ok(Top { count, by, lowest, rest: self.any(&REST) })
    }

    fn chart(&mut self) -> Result<String> {
        self.space();
        let start = self.at;
        let all =
            || CHARTS.iter().flat_map(|c| c.also.iter().chain([&c.name]).map(move |n| (*n, c)));
        for article in ["", "a", "an", "the"] {
            self.at = start;
            if !article.is_empty() && !self.word(article) {
                continue;
            }
            if let Some((end, found)) = self.longest(all()) {
                self.at = end;
                if self.ends(&[]) {
                    self.at = end;
                    return Ok(found[0].name.into());
                }
            }
        }
        self.at = start;
        self.unknown(&PARTS, "a chart")
    }

    fn filters(&mut self) -> Result<Vec<Filter>> {
        let mut filters = Vec::new();
        loop {
            let filter = self.filter()?;
            filters.push(filter);
            if !self.more() {
                return Ok(filters);
            }
        }
    }

    fn filter(&mut self) -> Result<Filter> {
        if let Some(formula) = self.braces()? {
            return Ok(Filter::Formula { formula });
        }
        if self.word("all") {
            let stops: Vec<&str> = PARTS.iter().chain(&["and"]).copied().collect();
            return Ok(Filter::All { all: self.unknown(&stops, "what all of it is")? });
        }
        self.space();
        let start = self.at;
        let field = self.field(true)?;
        let mut each = None;
        if self.sign('(') {
            let words = self.run(&[]).to_lowercase();
            each = unit(&words);
            if each.is_none() || !self.sign(')') {
                return self.wrong("week, month, quarter or year, and “)”");
            }
        }
        if self.names.field(&field).is_none() && self.is_last() {
            // Without a field it is not clear where its value begins.
            let near = self.names.near_field(&field);
            let problem = Problem::unknown(Code::UnknownField, "field", &field, near);
            return Err(Problem { at: Some(start), ..problem });
        }
        let with = if !self.sees(&["with a total", "with total"]) && self.word("with") {
            Some(self.metric_name(&TESTS)?)
        } else {
            None
        };
        // The values are then those of the metric, which are numbers.
        let test = self.test(if with.is_some() { "" } else { &field })?;
        Ok(Filter::Field(FieldFilter { field, with, each, test }))
    }

    fn test(&mut self, field: &str) -> Result<Test> {
        let _ = self.word("is") || self.sign('=');
        Ok(if self.any(&["not", "<>"]) {
            Test::Not(self.values(field)?)
        } else if self.any(&["at least", ">="]) {
            Test::AtLeast(self.value(field)?)
        } else if self.any(&["at most", "up to", "<="]) {
            Test::AtMost(self.value(field)?)
        } else if self.any(&["over", "more than", "after", ">"]) {
            Test::Over(self.value(field)?)
        } else if self.any(&["under", "less than", "before", "<"]) {
            Test::Under(self.value(field)?)
        } else if self.word("from") {
            let from = self.value(field)?;
            if self.word("to") {
                Test::Between([from, self.value(field)?])
            } else {
                Test::AtLeast(from)
            }
        } else if self.word("between") {
            let from = self.value(field)?;
            if !self.word("and") {
                return self.wrong("“and” and the other end");
            }
            Test::Between([from, self.value(field)?])
        } else if self.any(&["containing", "contains"]) {
            Test::Contains(self.words()?)
        } else if self.any(&["starting with", "starts with"]) {
            Test::StartsWith(self.words()?)
        } else {
            Test::Is(self.values(field)?)
        })
    }

    fn words(&mut self) -> Result<String> {
        match self.bare()? {
            (text, _) if text.is_empty() => self.wrong("a text"),
            (text, _) => Ok(text),
        }
    }

    fn values(&mut self, field: &str) -> Result<Vec<Value>> {
        let mut values = vec![self.value(field)?];
        loop {
            let start = self.at;
            let comma = self.sign(',');
            let or = self.word("or");
            let next = self.peek().is_some_and(|c| c == '"' || c == '-' || c.is_ascii_digit());
            if !(or || comma && (next || self.sees(&["blank", "true", "false"]))) {
                self.at = start;
                return Ok(values);
            }
            values.push(self.value(field)?);
        }
    }

    fn value(&mut self, field: &str) -> Result<Value> {
        let (text, quoted) = self.bare()?;
        if quoted {
            return Ok(Value::Text(text));
        }
        if text.is_empty() {
            return self.wrong("a value");
        }
        let text_field = self.names.field(field).is_some_and(|info| info.is_text());
        if text_field && !text.eq_ignore_ascii_case("blank") {
            return Ok(Value::Text(text));
        }
        let mut value = Value::bare(&text);
        self.names.fit(field, &mut value);
        Ok(value)
    }

    /// A text, and whether it stood in quotes.
    fn bare(&mut self) -> Result<(String, bool)> {
        if let Some(text) = self.between('"')? {
            return Ok((text, true));
        }
        if self.sees(&["and", "or", "to"]) || self.sees(&PARTS) {
            return self.wrong("a value");
        }
        let start = self.at;
        let stops: Vec<&str> = PARTS.iter().chain(&["and", "or", "to"]).copied().collect();
        let text = self.run(&stops);
        if text.ends_with('.') {
            // The full stop could belong to either.
            return self
                .fail(start, format!("Put “{text}” in quotes, or leave out the full stop."));
        }
        Ok((text, false))
    }
}

/// `in ranges of 50 from 0 to 500`, where only the first two words have to be there.
fn ranges(words: &str) -> Option<Ranges> {
    let mut words = words.strip_prefix("in ranges")?.split_whitespace();
    let mut out = Ranges::default();
    while let Some(word) = words.next() {
        let to = match word {
            "of" => &mut out.width,
            "from" => &mut out.from,
            "to" => &mut out.to,
            _ => return None,
        };
        let Value::Number(n) = Value::bare(words.next()?) else { return None };
        if to.replace(n).is_some() {
            return None;
        }
    }
    Some(out)
}
