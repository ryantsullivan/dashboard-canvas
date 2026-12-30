//! The totals of one page, asked in the place of the engine that has all rows.

use std::collections::{BTreeMap, HashMap, HashSet};

use canvas_metrics::{
    Answer, Behind, Code, ColumnData, Engine, Expr, FieldLine, FieldName, Filter, Input, Kind,
    Line, Model, Number, Problem, Question, Raw, RawValues, Result, Rows, Seek, Sought, Stages,
    TableData, Unworkable, Value, Values, by_scenario, parse_day,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};

use crate::answers::{Answers, question_key, which};
use crate::book::{Book, needs_rows};
use crate::bytes;
use crate::needs::{formula, metric};
use crate::shrink::rows_of;
use crate::walk::{is_scenario, key, low};
use crate::worked::bands_of;

/// What a page's part of the file says beside its tables.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(crate) struct Head {
    pub id: String,
    pub prefix: String,
    pub model: Model,
    pub book: Book,
    pub answers: Answers,
    /// What the engine says about a widget that the totals alone do not show, by its metrics.
    pub notes: BTreeMap<String, Json>,
    /// Questions that only their saved answers may answer, by their metrics.
    pub closed: HashSet<String>,
    /// Questions that have saved answers, by their metrics.
    pub saved: HashSet<String>,
    /// Why some widgets have no numbers with the rows either, by their questions without filters.
    pub refused: BTreeMap<String, Problem>,
}

/// The rows of a table that somebody ticked, in the order of the source.
#[derive(Clone, Debug, PartialEq)]
pub struct Detail {
    pub table: String,
    pub fields: Vec<FieldName>,
    pub data: TableData,
}

/// One page of the file. It answers what `clicks/` and the widgets ask, and refuses what it cannot know.
pub struct Totals {
    pub(crate) head: Head,
    engine: Engine,
    details: Vec<Detail>,
    /// For each table with rows: the total that each row is in.
    cells: HashMap<String, Vec<u32>>,
}

pub(crate) fn metrics_key(question: &Question) -> Result<String> {
    question_key(&Question { metrics: question.metrics.clone(), ..Question::default() })
}

pub(crate) fn unfiltered_key(question: &Question) -> Result<String> {
    question_key(&Question { filters: Vec::new(), inputs: Default::default(), ..question.clone() })
}

impl Totals {
    /// Opens a page of the file. `page` and `rows` are its parts, unpacked.
    pub fn open(page: &[u8], rows: &[&[u8]]) -> Result<Totals> {
        let ((head, count), mut tables): ((Head, usize), _) = bytes::read(page)?;
        let mut cells = HashMap::new();
        for table in tables.split_off(count.min(tables.len())) {
            let own = (0..rows_of(&table)).map(|row| match value_at(&table.columns[0], row) {
                Value::Number(n) => n.to_f64() as u32,
                _ => 0,
            });
            cells.insert(table.name.clone(), own.collect());
        }
        let mut details = Vec::new();
        for part in rows {
            let (fields, tables): (Vec<FieldName>, _) = bytes::read(part)?;
            for data in tables {
                details.push(Detail {
                    table: data.name.to_lowercase(),
                    fields: fields.clone(),
                    data,
                });
            }
        }
        Totals::new(head, tables, cells, details)
    }

    fn new(
        head: Head,
        tables: Vec<TableData>,
        cells: HashMap<String, Vec<u32>>,
        details: Vec<Detail>,
    ) -> Result<Totals> {
        let mut engine = Engine::new();
        engine.set_model(head.model.clone())?;
        for mut table in tables {
            if cells.contains_key(&table.name.to_lowercase()) {
                let numbers = RawValues::I64((0..rows_of(&table) as i64).collect());
                table.columns.push(ColumnData {
                    name: format!("{} cell", head.prefix),
                    kind: Kind::Number,
                    places: None,
                    values: Values::Raw(Raw { values: numbers, blank: Vec::new() }),
                });
            }
            engine.set_table(table)?;
        }
        Ok(Totals { head, engine, details, cells })
    }

    pub fn id(&self) -> &str {
        &self.head.id
    }

    /// The answer to a question, in the JSON of [`canvas_metrics::Answer`]. A question that needs rows is refused.
    pub fn ask(&mut self, question: &Question) -> Result<Json> {
        let mut answer = self.ask_columns(&self.head.book.in_columns(question))?;
        for (i, group) in question.by.iter().enumerate() {
            if let Some(name) = answer.pointer_mut(&format!("/columns/{i}/field/name")) {
                *name = json!(group.field());
            }
        }
        Ok(answer)
    }

    fn ask_columns(&mut self, question: &Question) -> Result<Json> {
        if let Some(answer) = self.head.answers.all.get(&question_key(question)?) {
            return known(answer, question, &self.listed());
        }
        let answer = self.worked(question)?;
        let mut answer = serde_json::to_value(answer)
            .map_err(|e| Problem::new(Code::Unsupported, e.to_string()))?;
        if let Some(notes) = self.head.notes.get(&metrics_key(question)?) {
            answer["notes"] = notes.clone();
        }
        Ok(answer)
    }

    /// The answer from the totals alone.
    fn worked(&mut self, question: &Question) -> Result<Answer> {
        if let Some(problem) = self.head.refused.get(&unfiltered_key(question)?) {
            return Err(problem.clone());
        }
        // What cannot be said of scenarios is refused as with the rows, and not for the rows.
        let mut is_fine = false;
        let said = by_scenario(&self.head.model.scenarios, question, &mut |_| {
            is_fine = true;
            Err(needs_rows("this combination"))
        });
        if let Some(problem) = said.err().filter(|_| !is_fine) {
            return Err(problem);
        }
        let metrics = metrics_key(question)?;
        if self.head.closed.contains(&metrics) {
            return Err(needs_rows("this combination"));
        }
        let smaller = self.head.book.question(question).map_err(|problem| {
            // The metric that it names need not be the one that cannot be added up.
            let is_saved = self.head.saved.contains(&metrics);
            if is_saved { needs_rows("this combination") } else { problem }
        })?;
        if let Some(input) = self.stuck(question)? {
            let name = input.label.as_deref().unwrap_or(&input.name);
            return Err(needs_rows(&format!("moving {name}")));
        }
        self.engine.ask(&smaller)
    }

    /// An input that the question moves inside something that was added up, where it stays at its start.
    fn stuck(&self, question: &Question) -> Result<Option<&Input>> {
        let mut fixed = HashSet::new();
        for asked in &question.metrics {
            fixed.extend(self.head.book.names(&formula(asked)?, true));
        }
        let model = &self.head.model;
        let mut fixed: Vec<&Input> = model
            .inputs
            .iter()
            .filter(|input| fixed.contains(&input.name.to_lowercase()))
            .collect();
        if fixed.is_empty() {
            return Ok(None);
        }
        let by_scenario = question.by.iter().any(|group| is_scenario(group.field()));
        let picks = |name: &str| {
            let name = name.to_lowercase();
            question.filters.iter().any(|filter| match filter {
                Filter::Picked(picked) if is_scenario(&picked.field) => {
                    picked.is.iter().any(|v| v.as_str().is_some_and(|v| v.to_lowercase() == name))
                }
                Filter::Picked(_) => false,
                // Whichever way it names one, or leaves the others.
                filter => {
                    crate::needs::filter_key(filter).1.iter().any(is_scenario)
                        || matches!(filter, Filter::Text(text) if text.to_lowercase().contains("inputs["))
                }
            })
        };
        let scenarios = model.scenarios.iter().filter(|one| by_scenario || picks(&one.name));
        let moved: Vec<(&str, f64)> = scenarios
            .flat_map(|one| one.set.iter().map(|own| (&*own.input, own.to.to_f64())))
            .chain(question.inputs.iter().map(|(n, to)| (&**n, to.as_f64().unwrap_or(f64::NAN))))
            .collect();
        fixed.retain(|input| {
            let start = input.start.to_f64();
            moved.iter().any(|(name, to)| input.name.eq_ignore_ascii_case(name) && *to != start)
        });
        Ok(fixed.first().copied())
    }

    /// The value of an input that brings a metric to a goal.
    pub fn seek(&mut self, seek: &Seek) -> Result<Sought> {
        let inputs = self.head.model.inputs.clone();
        seek.run(&inputs, |question| self.worked(&self.head.book.in_columns(question)))
    }

    /// The inputs that a formula goes by, in the order of the model.
    fn inputs_of(&self, x: &Expr) -> Vec<&str> {
        let names = self.head.book.names(x, false);
        let own = self.head.model.inputs.iter().map(|input| &*input.name);
        own.filter(|name| names.contains(&name.to_lowercase())).collect()
    }

    /// The field as people know it, for a column that stands for its ranges.
    fn named(&self, field: &str) -> String {
        let own = canvas_metrics::read_field(field).ok();
        let mut ranges = self.head.book.ranges.iter();
        let one = ranges.find(|one| own.as_ref().is_some_and(|own| low(own) == low(&one.column)));
        one.map_or_else(|| field.to_string(), |one| one.field.to_string())
    }

    /// Every order that the values of a field have, but for that of their letters.
    fn listed(&self) -> Vec<Stages> {
        let model = &self.head.model;
        let bands =
            |line: &FieldLine| Stages { field: line.name.clone(), values: bands_of(&line.is) };
        model.stages.iter().cloned().chain(model.fields.iter().map(bands)).collect()
    }

    /// What a metric is made of, and the fields by which this file can divide and filter it.
    pub fn describe(&mut self, text: &str) -> Result<Json> {
        let named = self.head.book.written.iter();
        let mut named = named.filter(|m| m.name.eq_ignore_ascii_case(text.trim()));
        let own = match named.next() {
            Some(own) => own.clone(),
            None => match Line::read(text)? {
                Line::Metric(metric) => metric,
                _ => return Err(Problem::new(Code::Syntax, "This line is no metric.")),
            },
        };
        let by_name = key(&Expr::Name(own.name.clone()));
        let follows = &self.head.answers.follows;
        let inputs = json!(self.inputs_of(&own.is));
        let smaller = match self.head.book.adds_up(&own.is) {
            Ok(()) => self.head.book.formula(&own.is, false),
            Err(problem) => Err(problem),
        };
        let mut out = match smaller {
            Ok(is) => {
                let said = self.engine.describe(&metric(&own.name, is));
                let is_own = |field: &&String| {
                    canvas_metrics::read_field(field)
                        .is_ok_and(|field| !field.field.starts_with(&self.head.prefix))
                };
                let many = &self.head.answers.many;
                let many = many.get(&key(&own.is)).or_else(|| many.get(&by_name));
                let many = many.into_iter().flatten().map(ToString::to_string);
                let own_fields = said.fields.iter().filter(is_own).cloned();
                let fields = distinct(own_fields.chain(many).map(|field| self.named(&field)));
                let is = own.is.to_string();
                let mut out = json!({ "name": own.name, "is": is, "uses": said.uses,
                    "tables": said.tables, "fields": fields });
                if let Some(problem) = said.problem {
                    out["problem"] = json!(problem);
                }
                out
            }
            Err(problem) => {
                let found = follows.get(&key(&own.is)).or_else(|| follows.get(&by_name));
                let mut fields: Vec<String> = found
                    .into_iter()
                    .flatten()
                    .map(|field| self.named(&field.to_string()))
                    .collect();
                fields.sort_unstable();
                fields.dedup();
                let mut out = json!({ "name": own.name, "is": own.is.to_string(), "uses": [],
                    "tables": [], "fields": fields });
                if found.is_none() {
                    out["problem"] = json!(problem);
                }
                out
            }
        };
        out["inputs"] = inputs;
        Ok(out)
    }

    /// The date that each table goes by, where the file has it.
    pub fn dates(&mut self) -> BTreeMap<String, FieldName> {
        self.engine.dates()
    }

    /// The tables whose rows are in the file.
    pub fn tables_with_rows(&self) -> Vec<&str> {
        let own = self.details.iter().filter(|one| self.cells.contains_key(&one.table));
        own.map(|one| &one.data.name[..]).collect()
    }

    /// The rows that a number was added up from, when the person put them into the file.
    pub fn behind(&mut self, ask: &Behind) -> Result<Rows> {
        if self.details.is_empty() {
            return Err(Problem::new(Code::NoData, "This file has only totals, and no rows."));
        }
        let asked = ask.metric.as_ref();
        let asked = asked
            .ok_or_else(|| Problem::new(Code::Unsupported, "Say which metric the rows are for."))?;
        let x = self.head.book.formula(&formula(asked)?, true)?;
        let tables = self.engine.describe(&metric("rows", x.clone())).tables;
        let table = match &ask.table {
            Some(table) => tables.iter().find(|own| own.eq_ignore_ascii_case(table)),
            None => tables.first(),
        };
        let none = || Problem::new(Code::NoData, "This number does not come from any rows.");
        let table = table.cloned().ok_or_else(none)?;
        let own = table.to_lowercase();
        let missing =
            || Problem::new(Code::NoData, format!("The rows of {table} are not in this file."));
        let detail = self.details.iter().find(|one| one.table == own).ok_or_else(missing)?;
        let cells = self.cells.get(&own).ok_or_else(missing)?;
        let field = FieldName { table: table.clone(), field: format!("{} cell", self.head.prefix) };
        let mut which = which(x.to_string(), self.head.book.filters(&ask.filters)?, field);
        which.table = Some(table.clone());
        which.as_of = ask.as_of;
        which.inputs = ask.inputs.clone();
        let mut counts = vec![false; cells.iter().max().map_or(0, |most| *most as usize + 1)];
        for row in self.engine.behind(&which)?.rows {
            if let [Value::Number(n)] = row[..] {
                counts[n.to_f64() as usize] = true;
            }
        }
        let columns: Vec<usize> = if ask.fields.is_empty() {
            (0..detail.fields.len()).collect()
        } else {
            let place = |field: &FieldName| {
                let at = detail.fields.iter().position(|own| low(own) == low(field));
                at.ok_or_else(|| {
                    Problem::new(Code::NoData, format!("{field} is not in this file."))
                })
            };
            ask.fields.iter().map(place).collect::<Result<_>>()?
        };
        let all = cells.iter().enumerate().filter(|(_, cell)| counts[**cell as usize]);
        let limit = if ask.limit == 0 { 1000 } else { ask.limit };
        let row = |(row, _): (usize, &u32)| {
            columns.iter().map(|at| value_at(&detail.data.columns[*at], row)).collect()
        };
        Ok(Rows {
            rows: all.clone().skip(ask.skip).take(limit).map(row).collect(),
            count: all.count(),
            tables,
            table,
            fields: columns.iter().map(|at| detail.fields[*at].to_string()).collect(),
        })
    }
}

fn distinct(all: impl Iterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    all.filter(|one| seen.insert(one.clone())).collect()
}

/// A saved answer, in the order and the length that are wanted now.
fn known(answer: &Json, question: &Question, stages: &[Stages]) -> Result<Json> {
    let mut answer = answer.clone();
    let width = question.by.len();
    // The names as the question has them, which can be written another way.
    for (i, group) in question.by.iter().enumerate() {
        answer["columns"][i]["field"]["name"] = json!(group.field());
    }
    let mut order = Vec::new();
    for wanted in &question.order {
        let name = |column: &Json| {
            let own = column.get("field").or(column.get("metric"))?;
            Some(own["name"].as_str()?.eq_ignore_ascii_case(&wanted.by))
        };
        let columns = answer["columns"].as_array().into_iter().flatten();
        let at = columns.into_iter().position(|column| name(column) == Some(true));
        let at = at.ok_or_else(|| {
            let message = format!(
                "The rows cannot be put in order by {}, which is not in the question.",
                wanted.by
            );
            Problem::new(Code::UnknownName, message)
        })?;
        order.push((at, wanted.down));
    }
    let listed = question.by.iter().map(|group| {
        let own =
            canvas_metrics::read_field(&group.field().to_string()).ok().map(|field| low(&field));
        stages.iter().find(|one| Some(low(&one.field)) == own).map(|one| &one.values[..])
    });
    let listed: Vec<Option<&[String]>> = listed.collect();
    // Stages are in their own order, and what is none of them comes after, as the engine has it.
    let by_stage = |at: usize, a: &Json, b: &Json, down: bool| {
        let (Some(Some(stages)), Some(a), Some(b)) = (listed.get(at), a.as_str(), b.as_str())
        else {
            return std::cmp::Ordering::Equal;
        };
        let place = |v: &str| stages.iter().position(|stage| stage == v).unwrap_or(usize::MAX);
        let own = place(a).cmp(&place(b));
        if down { own.reverse() } else { own }
    };
    let mut more = 0;
    if let Some(rows) = answer["rows"].as_array_mut() {
        let is_rest = |row: &Json| {
            let own = row.as_array().into_iter().flatten().take(width);
            own.into_iter().any(|value| value.get("rest").is_some())
        };
        if let Some((first, _)) = order.first() {
            rows.sort_by(|a, b| {
                let rest = if *first >= width {
                    is_rest(a).cmp(&is_rest(b))
                } else {
                    std::cmp::Ordering::Equal
                };
                order.iter().fold(rest, |so_far, (at, down)| {
                    so_far
                        .then_with(|| by_stage(*at, &a[*at], &b[*at], *down))
                        .then_with(|| for_show(&a[*at], &b[*at], *down))
                })
            });
        }
        if let Some(limit) = question.limit {
            more = rows.len().saturating_sub(limit);
            rows.truncate(limit);
        }
    }
    answer["more"] = json!(more);
    if !question.total
        && let Some(answer) = answer.as_object_mut()
    {
        answer.shift_remove("total");
    }
    Ok(answer)
}

/// The order in which the engine shows values: what is no real value goes last, either way.
fn for_show(a: &Json, b: &Json, down: bool) -> std::cmp::Ordering {
    let rank = |v: &Json| match v {
        Json::Null => 1,
        Json::Object(map) if map.contains_key("error") => 2,
        Json::Object(map) if map.contains_key("rest") => 3,
        _ => 0,
    };
    let text = |v: &Json| {
        let own = v.get("from").unwrap_or(v).as_str().unwrap_or_default().to_string();
        (if v.is_object() { own.clone() } else { own.to_lowercase() }, own)
    };
    let number = |v: &Json| v.get("n").unwrap_or(v).as_f64();
    rank(a).cmp(&rank(b)).then_with(|| {
        let order = match (number(a), number(b), a.as_bool(), b.as_bool()) {
            (Some(a), Some(b), ..) => a.total_cmp(&b),
            (_, _, Some(a), Some(b)) => a.cmp(&b),
            _ => text(a).cmp(&text(b)),
        };
        if down { order.reverse() } else { order }
    })
}

fn value_at(column: &ColumnData, row: usize) -> Value {
    match &column.values {
        Values::Json(all) => match &all[row] {
            Json::Null => Value::Blank,
            Json::Bool(yes) => Value::Bool(*yes),
            Json::Number(n) => Value::Number(Number::from_f64(n.as_f64().unwrap_or_default())),
            Json::String(text) if column.kind == Kind::Date => {
                parse_day(text).map_or(Value::Blank, Value::Date)
            }
            Json::String(text) => Value::Text(text.as_str().into()),
            _ => Value::Error(Unworkable::BadValue),
        },
        Values::Raw(raw) => {
            if raw.blank.get(row) == Some(&true) {
                return Value::Blank;
            }
            match &raw.values {
                RawValues::F64(all) => Value::Number(Number::Float(all[row])),
                RawValues::I64(all) if column.kind == Kind::DateTime => Value::Time(all[row]),
                RawValues::I64(all) => {
                    Value::Number(Number::exact(all[row].into(), column.places.unwrap_or(0)))
                }
                RawValues::I32(all) => Value::Date(all[row]),
                RawValues::Bool(all) => Value::Bool(all[row]),
                RawValues::Text(codes, words) => Value::Text(words[codes[row] as usize].clone()),
            }
        }
    }
}
