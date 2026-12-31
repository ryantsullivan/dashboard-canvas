//! What a sentence can speak of. People see the label of a metric and the name of a column, and here is which metric
//! and which field that is.

use canvas_metrics::{
    Aggregate, Calendar, ColumnData, Day, Engine, Expr, FieldName, Format, Good, INPUTS, Kind,
    Metric, Model, SCENARIO, TableData, TableLine, Unit, Values, read_field, read_formula,
};

use serde::Serialize;

use crate::value::Value;

const CALENDAR: &str = "Calendar";

/// The parts of the calendar, as the metrics engine has them.
const PARTS: [(&str, Kind); 9] = [
    ("Date", Kind::Date),
    ("Week", Kind::Date),
    ("Month", Kind::Date),
    ("Quarter", Kind::Date),
    ("Year", Kind::Number),
    ("Month of year", Kind::Text),
    ("Quarter of year", Kind::Text),
    ("Season", Kind::Text),
    ("Weekday", Kind::Text),
];

#[derive(Clone, Debug, PartialEq)]
pub struct MetricInfo {
    pub name: String,
    pub label: Option<String>,
    pub format: Option<Format>,
    pub good: Option<Good>,
    /// The field whose own numbers it is made of, as revenue is the sum of the amounts.
    pub of: Option<FieldName>,
    /// A number that readers move, which can be shown like a metric.
    pub input: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FieldInfo {
    pub field: FieldName,
    pub kind: Kind,
    /// The model works it out from other fields, so it is in no file.
    pub worked_out: bool,
}

/// The metrics of a model and the fields of its tables.
#[derive(Clone, Debug, Default)]
pub struct Names {
    pub(crate) metrics: Vec<MetricInfo>,
    pub(crate) fields: Vec<FieldInfo>,
    tables: Vec<TableLine>,
    /// The two sides of each link, field by field.
    links: Vec<(FieldName, FieldName)>,
    calendar: Calendar,
}

/// What a menu can offer: every metric and field, in the order of the model and the tables.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Listed {
    pub metrics: Vec<ListedMetric>,
    pub fields: Vec<ListedField>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ListedMetric {
    pub name: String,
    pub label: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub input: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ListedField {
    pub field: String,
    /// As a sentence writes it: `Shop`, or `Sales[Shop]` where that alone means two things.
    pub label: String,
    pub kind: Kind,
}

impl MetricInfo {
    /// What people see.
    pub fn shown(&self) -> &str {
        self.label.as_deref().unwrap_or(&self.name)
    }
}

impl FieldInfo {
    pub fn is_calendar(&self) -> bool {
        same(&self.field.table, CALENDAR)
    }

    /// The scenarios of the model, which are in no table.
    pub fn is_scenario(&self) -> bool {
        same(&self.field.table, INPUTS) && same(&self.field.field, SCENARIO)
    }

    /// A date of a table. The parts of the calendar are something else.
    pub(crate) fn is_date(&self) -> bool {
        !self.is_calendar() && matches!(self.kind, Kind::Date | Kind::DateTime)
    }

    pub(crate) fn is_number(&self) -> bool {
        !self.is_calendar() && matches!(self.kind, Kind::Number | Kind::Decimal)
    }

    pub(crate) fn is_text(&self) -> bool {
        self.kind == Kind::Text
    }

    /// Whether its values follow each other in time without end, so that a line between them says something.
    pub(crate) fn is_period(&self) -> bool {
        self.is_date() || self.is_calendar() && self.unit().is_some()
    }

    fn unit(&self) -> Option<Unit> {
        [
            ("Date", Unit::Day),
            ("Week", Unit::Week),
            ("Month", Unit::Month),
            ("Quarter", Unit::Quarter),
            ("Year", Unit::Year),
        ]
        .into_iter()
        .find(|(name, _)| self.is_calendar() && same(name, &self.field.field))
        .map(|(_, unit)| unit)
    }

    pub(crate) fn takes(&self, value: &Value) -> bool {
        match (value, self.kind) {
            (Value::Blank, _) => true,
            // A month is no week, and which one of its weeks is meant would be a guess.
            (Value::Month(_), Kind::Date) => self.unit() != Some(Unit::Week),
            (Value::Day(_), Kind::Date | Kind::DateTime) | (Value::Month(_), Kind::DateTime) => {
                true
            }
            (Value::Number(_), Kind::Number | Kind::Decimal) => true,
            (Value::Text(_), Kind::Text) | (Value::Bool(_), Kind::Bool) => true,
            _ => false,
        }
    }
}

pub(crate) fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// The columns of a table, by name and kind.
pub type Columns<'a> = Vec<(&'a str, Kind)>;

/// What the fields that a model works out hold. The metrics engine is asked, with tables that have no rows, so that
/// there are no rules for it here. One that cannot be worked out is left out.
fn kinds(model: &Model, tables: &[(&str, Columns)]) -> Vec<(FieldName, Kind)> {
    if model.fields.is_empty() {
        return Vec::new();
    }
    let mut engine = Engine::new();
    for (name, columns) in tables {
        let column = |(name, kind): &(&str, Kind)| ColumnData {
            name: (*name).into(),
            kind: *kind,
            places: None,
            values: Values::Json(Vec::new()),
        };
        let columns = columns.iter().map(column).collect();
        if engine.set_table(TableData { name: (*name).into(), columns }).is_err() {
            return Vec::new();
        }
    }
    if engine.set_model(model.clone()).is_err() {
        return Vec::new();
    }
    let mut fits = |field: &FieldName, condition: &str| {
        let is = read_formula(&format!("COUNT({field}) WHERE {condition}"));
        is.is_ok_and(|is| {
            let name = "kind of field".to_string();
            let metric = Metric { name, is, label: None, format: None, good: None, note: None };
            engine.describe(&metric).problem.is_none()
        })
    };
    let mut kind = |field: &FieldName| {
        let tries = [
            (format!("{field} = 1"), Kind::Number),
            (format!("{field} = \"x\""), Kind::Text),
            (format!("{field} = TRUE"), Kind::Bool),
            (format!("HOUR({field}) = 1"), Kind::DateTime),
            (format!("{field} IS BLANK"), Kind::Date),
        ];
        tries.into_iter().find(|(condition, _)| fits(field, condition)).map(|(_, kind)| kind)
    };
    let fields = model.fields.iter().map(|line| &line.name);
    fields.filter_map(|field| Some((field.clone(), kind(field)?))).collect()
}

/// The field that a metric sums or averages, so that each of its numbers is written as the metric is.
fn amounts(is: &Expr) -> Option<FieldName> {
    use Aggregate::{Average, First, Last, Max, Median, Min, Percentile, Sum};
    let Expr::Aggregate { what, of, .. } = is else { return None };
    match (what, &**of) {
        (Sum | Average | Min | Max | Median | Percentile | Last | First, Expr::Field(field)) => {
            Some(field.clone())
        }
        _ => None,
    }
}

fn is(a: &FieldName, b: &FieldName) -> bool {
    same(&a.table, &b.table) && same(&a.field, &b.field)
}

impl Names {
    /// The metrics, the calendar and the links. The fields come in with [`Names::with`].
    pub fn new(model: &Model) -> Names {
        let metrics = model.metrics.iter().map(|metric| MetricInfo {
            name: metric.name.clone(),
            label: metric.label.clone().filter(|label| !label.trim().is_empty()),
            format: metric.format,
            good: metric.good,
            of: amounts(&metric.is),
            input: false,
        });
        let inputs = model.inputs.iter().map(|input| MetricInfo {
            name: input.name.clone(),
            label: input.label.clone().filter(|label| !label.trim().is_empty()),
            format: input.format,
            good: None,
            of: None,
            input: true,
        });
        // The scenarios are a field, unless a file has a table of that name.
        let taken = model.tables.iter().any(|table| same(&table.name, INPUTS));
        let scenarios = (!model.scenarios.is_empty() && !taken).then(|| FieldInfo {
            field: FieldName { table: INPUTS.into(), field: SCENARIO.into() },
            kind: Kind::Text,
            worked_out: true,
        });
        let part = |(name, kind): &(&str, Kind)| FieldInfo {
            field: FieldName { table: CALENDAR.into(), field: (*name).into() },
            kind: *kind,
            worked_out: false,
        };
        // Where a row can match several, the two fields are not one and the same.
        let links = model.links.iter().filter(|link| !link.both);
        Names {
            metrics: metrics.chain(inputs).collect(),
            fields: PARTS.iter().map(part).chain(scenarios).collect(),
            tables: model.tables.clone(),
            links: links
                .flat_map(|link| link.from.iter().cloned().zip(link.to.iter().cloned()))
                .collect(),
            calendar: model.calendar.clone(),
        }
    }

    pub fn list(&self) -> Listed {
        let metric = |m: &MetricInfo| ListedMetric {
            name: m.name.clone(),
            label: m.shown().into(),
            input: m.input,
        };
        let field = |info: &FieldInfo| {
            let field = info.field.to_string();
            ListedField { label: self.shown(&field), field, kind: info.kind }
        };
        // A column that only leads to another table is the one there, as `called` has it.
        let own = |info: &&FieldInfo| {
            let called = self.called(&info.field.field);
            called.iter().any(|one| is(&one.field, &info.field))
        };
        Listed {
            metrics: self.metrics.iter().map(metric).collect(),
            fields: self.fields.iter().filter(own).map(field).collect(),
        }
    }

    /// The columns of a table, in the place of those that it had.
    #[must_use]
    pub fn with(mut self, table: &str, columns: &[(&str, Kind)]) -> Names {
        self.fields.retain(|info| !same(&info.field.table, table));
        self.fields.extend(columns.iter().map(|(field, kind)| FieldInfo {
            field: FieldName { table: table.into(), field: (*field).into() },
            kind: *kind,
            worked_out: false,
        }));
        self
    }

    /// Everything that a model and the columns of its tables give, with the fields that the model works out.
    pub fn of<'a>(
        model: &Model,
        tables: impl IntoIterator<Item = (&'a str, Columns<'a>)>,
    ) -> Names {
        let tables: Vec<_> = tables.into_iter().collect();
        let mut names = tables
            .iter()
            .fold(Names::new(model), |names, (table, columns)| names.with(table, columns));
        let worked_out = kinds(model, &tables);
        for (field, kind) in worked_out {
            // Under the name of its table as the others have it.
            let table = tables.iter().find(|(table, _)| same(table, &field.table));
            let Some((table, _)) = table else { continue };
            let field = FieldName { table: (*table).into(), field: field.field };
            if names.fields.iter().any(|info| is(&info.field, &field)) {
                continue;
            }
            let after = names.fields.iter().rposition(|info| same(&info.field.table, table));
            let at = after.map_or(names.fields.len(), |at| at + 1);
            names.fields.insert(at, FieldInfo { field, kind, worked_out: true });
        }
        names
    }

    /// How the numbers of a field are written, which a metric that is made of them says.
    pub(crate) fn format_of(&self, field: &str) -> Option<Format> {
        let field = read_field(field).ok()?;
        let own = |metric: &&MetricInfo| metric.of.as_ref().is_some_and(|of| is(of, &field));
        self.metrics.iter().filter(own).find_map(|metric| metric.format)
    }

    pub fn metric(&self, name: &str) -> Option<&MetricInfo> {
        self.metrics.iter().find(|metric| same(&metric.name, name))
    }

    /// The only metric that people see under this label.
    pub(crate) fn labelled(&self, label: &str) -> Option<&MetricInfo> {
        let mut all = self.metrics.iter().filter(|metric| same(metric.shown(), label));
        all.next().filter(|_| all.next().is_none())
    }

    /// The metric that words mean: by its name, or else by its label.
    pub fn meant(&self, word: &str) -> Option<&MetricInfo> {
        let word = word.trim();
        self.metric(word).or_else(|| self.metrics.iter().find(|metric| same(metric.shown(), word)))
    }

    /// By its full name, `Shops[Region]`.
    pub fn field(&self, name: &str) -> Option<&FieldInfo> {
        let name = read_field(name).ok()?;
        self.fields.iter().find(|info| is(&info.field, &name))
    }

    /// The fields that a column's name can mean. `Shop` in a table that is linked by it to the shops is the shop there,
    /// and the date that a table goes by is that of the calendar.
    pub(crate) fn called(&self, column: &str) -> Vec<&FieldInfo> {
        let all: Vec<&FieldInfo> =
            self.fields.iter().filter(|info| same(&info.field.field, column)).collect();
        let calendar = all.iter().any(|info| info.is_calendar());
        let another = |info: &FieldInfo| {
            calendar && self.goes_by(info)
                || self.links.iter().any(|(from, to)| {
                    is(from, &info.field) && all.iter().any(|other| is(to, &other.field))
                })
        };
        all.iter().copied().filter(|info| !another(info)).collect()
    }

    /// Whether this is the date that the calendar takes for its table.
    fn goes_by(&self, info: &FieldInfo) -> bool {
        let line = self.tables.iter().find(|line| same(&line.name, &info.field.table));
        match line.and_then(|line| line.date.as_ref()) {
            Some(date) => same(date, &info.field.field),
            None => {
                // One that the model works out counts only where the model names it.
                let of_table = |other: &&FieldInfo| {
                    same(&other.field.table, &info.field.table) && !other.worked_out
                };
                info.is_date()
                    && !info.worked_out
                    && self.fields.iter().filter(of_table).filter(|f| f.is_date()).count() == 1
            }
        }
    }

    /// The name of a column alone where that is clear, and the full name where not.
    pub fn shown(&self, field: &str) -> String {
        match self.field(field) {
            Some(info) => match self.called(&info.field.field).as_slice() {
                [one] if is(&one.field, &info.field) => info.field.field.clone(),
                _ => info.field.to_string(),
            },
            None => field.to_string(),
        }
    }

    /// The name of a field without its table, as its table writes it.
    pub(crate) fn name_of(&self, field: &str) -> String {
        self.field(field).map_or_else(|| field.to_string(), |info| info.field.field.clone())
    }

    /// What “all shops” is about: the tables and the fields of that name, in the singular or the plural.
    pub(crate) fn whole(&self, words: &str) -> Vec<FieldName> {
        let words = words.to_lowercase();
        let fits = |name: &str| {
            let name = name.to_lowercase();
            let ies = name.strip_suffix('y').map(|start| format!("{start}ies"));
            words == name
                || words.strip_prefix(&name).is_some_and(|end| matches!(end, "s" | "es"))
                || ies.is_some_and(|plural| plural == words)
        };
        let of = |info: &&FieldInfo| fits(&info.field.table) || fits(&info.field.field);
        self.fields.iter().filter(of).map(|info| info.field.clone()).collect()
    }

    /// The value as this field has it: the text of a number in a field of texts, and the month for its first day.
    pub(crate) fn fit(&self, field: &str, value: &mut Value) {
        let Some(info) = self.field(field) else { return };
        let day = match value {
            Value::Day(day) | Value::Month(day) => Some(*day),
            _ => None,
        };
        let first = |day: Day| canvas_metrics::write_day(day).ends_with("-01");
        match (info.kind, info.unit(), day) {
            (Kind::Text, ..) if !matches!(value, Value::Blank | Value::Text(_)) => {
                *value = Value::Text(value.to_string());
            }
            (_, Some(Unit::Year), Some(day)) => {
                let year = i128::from(self.calendar.year_number(day));
                *value = Value::Number(canvas_metrics::Number::whole(year));
            }
            (_, Some(Unit::Month | Unit::Quarter), Some(day))
                if first(day) && self.calendar.pattern.is_none() =>
            {
                *value = Value::Month(day);
            }
            _ => {}
        }
    }

    /// An input, by its name or by what people see.
    pub fn input(&self, name: &str) -> Option<&MetricInfo> {
        self.metric(name).or_else(|| self.labelled(name)).filter(|info| info.input)
    }

    pub(crate) fn near_metric(&self, name: &str) -> Option<String> {
        let names = self.metrics.iter().flat_map(|m| [m.shown(), &m.name].map(|own| (own, m)));
        nearest(name, names).map(|m| m.shown().to_string())
    }

    pub(crate) fn near_input(&self, name: &str) -> Option<String> {
        let inputs = self.metrics.iter().filter(|m| m.input);
        let names = inputs.flat_map(|m| [m.shown(), &m.name].map(|own| (own, m)));
        nearest(name, names).map(|m| m.shown().to_string())
    }

    pub(crate) fn near_field(&self, name: &str) -> Option<String> {
        let column = read_field(name).map_or_else(|_| name.to_string(), |field| field.field);
        let names = self.fields.iter().map(|info| (info.field.field.as_str(), info));
        nearest(&column, names).map(|info| self.shown(&info.field.to_string()))
    }
}

/// The one that a slip of the hand would give, if there is one.
pub(crate) fn nearest<'a, T>(name: &str, all: impl Iterator<Item = (&'a str, T)>) -> Option<T> {
    let name: Vec<char> = name.to_lowercase().chars().take(60).collect();
    all.map(|(other, what)| (distance(&name, &other.to_lowercase()), what))
        .filter(|(distance, _)| *distance <= (name.len() / 3).max(1) && *distance < name.len())
        .min_by_key(|(distance, _)| *distance)
        .map(|(_, what)| what)
}

/// How many letters have to change.
fn distance(a: &[char], b: &str) -> usize {
    let mut row: Vec<usize> = (0..=a.len()).collect();
    for (i, letter) in b.chars().enumerate() {
        let mut before = row[0];
        row[0] = i + 1;
        for j in 0..a.len() {
            let change = before + usize::from(a[j] != letter);
            before = row[j + 1];
            row[j + 1] = change.min(before + 1).min(row[j] + 1);
        }
    }
    row[a.len()]
}
