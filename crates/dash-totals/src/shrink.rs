//! Tables of totals in the place of tables of rows.
//!
//! Every table that the page needs is made smaller in the same way: the rows that are alike in all that the page can
//! ask become one. The engine itself adds up what belongs to each of them, so nothing here has rules of its own for
//! blanks, decimals or errors. A table that is only looked up, such as the shops, is made smaller too: when a page asks
//! for regions, each region stands there once and no shop is named.

use std::collections::{BTreeMap, HashMap, HashSet};

use canvas_metrics::{
    Aggregate, Asked, Behind, Code, Engine, Expr, FieldLine, FieldName, Filter, Kind, Link, Model,
    Number, Op, Own, Problem, Question, Raw, RawValues, Result, TableData, TableLine, Value,
    Values,
};
use serde::{Deserialize, Serialize};

use crate::needs::{Needs, Source, count_of};
use crate::walk::{fields as fields_in, low};
use crate::worked::{bands_of, in_bands, texts_of};

/// Rows that are looked at in one go.
const STRETCH: usize = 100_000;
/// The engine answers with at most this many.
const MOST_ROWS: usize = 50_000;

/// What stands in a column of sums.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Adds {
    Sum,
    /// How many are filled in. A zero is a blank, so that an average of nothing is a blank too.
    Count,
    Min,
    Max,
}

/// A column of sums, and what it is the sum of.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct SumColumn {
    pub adds: Adds,
    /// The formula inside the brackets, see [`crate::walk::key`].
    pub key: String,
    /// The same for a person.
    pub says: String,
    pub field: FieldName,
}

/// A column with the answer to a condition.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct FlagColumn {
    pub key: String,
    pub says: String,
    /// What the condition is about, in lower case.
    pub about: Vec<FieldName>,
    pub field: FieldName,
}

/// What a column of a smaller table is.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Holds {
    Field(FieldName),
    Flag(usize),
    Sum(usize),
    /// A number that leads to another table, or the numbers that such a one leads to.
    Way,
}

pub(crate) struct Small {
    /// As it is written, and in lower case.
    pub name: String,
    pub key: String,
    pub data: TableData,
    pub holds: Vec<Holds>,
    /// How many rows of the source each row stands for. Empty for a table that is only looked up.
    pub stands_for: Vec<usize>,
    pub source_rows: usize,
}

pub(crate) struct Shrunk {
    pub model: Model,
    pub tables: Vec<Small>,
    pub sums: Vec<SumColumn>,
    pub flags: Vec<FlagColumn>,
    /// For each table that rows were ticked of: which total each of its rows is in.
    pub cells: HashMap<String, Vec<u32>>,
}

/// One column before it is written: its different values in order, and which one each row has.
struct Coded {
    values: Vec<Value>,
    codes: Vec<u32>,
}

#[derive(PartialEq, Eq, Hash)]
enum Key {
    Blank,
    Exact(i128, u8),
    Float(u64),
    Text(std::sync::Arc<str>),
    Bool(bool),
    Day(i32),
    Time(i64),
    Other(String),
}

fn key_of(value: &Value) -> Key {
    match value {
        Value::Blank => Key::Blank,
        Value::Number(Number::Exact { digits, scale }) => Key::Exact(*digits, *scale),
        Value::Number(Number::Float(x)) => Key::Float((x + 0.0).to_bits()),
        Value::Text(text) => Key::Text(text.clone()),
        Value::Bool(yes) => Key::Bool(*yes),
        Value::Date(day) => Key::Day(*day),
        Value::Time(time) => Key::Time(*time),
        other => Key::Other(format!("{other:?}")),
    }
}

fn in_order(a: &Value, b: &Value) -> std::cmp::Ordering {
    let rank = |v: &Value| match v {
        Value::Blank => 1,
        Value::Error(_) => 2,
        _ => 0,
    };
    rank(a).cmp(&rank(b)).then_with(|| match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.to_f64().total_cmp(&b.to_f64()),
        (Value::Text(a), Value::Text(b)) => a.cmp(b),
        (Value::Bool(a), Value::Bool(b)) => a.cmp(b),
        (Value::Date(a), Value::Date(b)) => a.cmp(b),
        (Value::Time(a), Value::Time(b)) => a.cmp(b),
        _ => std::cmp::Ordering::Equal,
    })
}

#[derive(Default)]
struct Coding {
    seen: HashMap<Key, u32>,
    values: Vec<Value>,
    codes: Vec<u32>,
}

impl Coding {
    fn push(&mut self, value: Value) {
        let next = self.values.len() as u32;
        let code = *self.seen.entry(key_of(&value)).or_insert_with(|| {
            self.values.push(value);
            next
        });
        self.codes.push(code);
    }

    /// The values in order, so that the order of the rows in the source is not in the file.
    fn done(self) -> Coded {
        let mut order: Vec<u32> = (0..self.values.len() as u32).collect();
        order.sort_by(|a, b| in_order(&self.values[*a as usize], &self.values[*b as usize]));
        let mut place = vec![0; order.len()];
        for (at, code) in order.iter().enumerate() {
            place[*code as usize] = at as u32;
        }
        Coded {
            values: order.iter().map(|code| self.values[*code as usize].clone()).collect(),
            codes: self.codes.iter().map(|code| place[*code as usize]).collect(),
        }
    }
}

/// Which tables stay, what divides each of them, and which links lead from one to the next.
#[derive(Default)]
struct Routes {
    columns: BTreeMap<String, HashSet<FieldName>>,
    /// The links of each table, by their place in the shape.
    ways: BTreeMap<String, Vec<usize>>,
}

impl Routes {
    fn go(
        &mut self,
        source: &Source,
        at: &str,
        wants: &HashSet<FieldName>,
        path: &mut Vec<String>,
    ) {
        let own = wants.iter().filter(|field| field.table == at).cloned();
        self.columns.entry(at.to_string()).or_default().extend(own);
        path.push(at.to_string());
        for (i, way) in source.shape.links.iter().enumerate() {
            if !way.fits || way.from != at || path.contains(&way.to) {
                continue;
            }
            let reach = source.shape.reach(&way.to);
            let there: HashSet<FieldName> =
                wants.iter().filter(|field| reach.contains(&field.table)).cloned().collect();
            if there.is_empty() {
                continue;
            }
            let ways = self.ways.entry(at.to_string()).or_default();
            if !ways.contains(&i) {
                ways.push(i);
            }
            self.go(source, &way.to, &there, path);
        }
        path.pop();
    }

    /// The tables, those that others lead to first.
    fn order(&self, source: &Source) -> Result<Vec<String>> {
        fn go(
            routes: &Routes,
            source: &Source,
            at: &str,
            path: &mut Vec<String>,
            done: &mut Vec<String>,
        ) -> Result<()> {
            if done.iter().any(|own| own == at) {
                return Ok(());
            }
            if path.iter().any(|own| own == at) {
                let message = "The links of these tables lead back to where they began.";
                return Err(Problem::new(Code::Unsupported, message));
            }
            path.push(at.to_string());
            for way in routes.ways.get(at).into_iter().flatten() {
                go(routes, source, &source.shape.links[*way].to, path, done)?;
            }
            path.pop();
            done.push(at.to_string());
            Ok(())
        }
        let mut done = Vec::new();
        for table in self.columns.keys() {
            go(self, source, table, &mut Vec::new(), &mut done)?;
        }
        Ok(done)
    }
}

/// A smaller table on its way.
struct Making {
    key: String,
    columns: Vec<(Holds, Kind, Coded)>,
    /// For each link the place in the shape, the table, and for each row here which one of its rows. `None` for no match.
    ways: Vec<(usize, String, Vec<Option<u32>>)>,
    /// The first row of the source that is in each cell.
    rows: usize,
    sums: Vec<(usize, Vec<Value>)>,
    stands_for: Vec<usize>,
    source_rows: usize,
}

struct Names<'a> {
    prefix: &'a str,
}

impl Names<'_> {
    fn field(&self, table: &str, what: &str) -> FieldName {
        FieldName { table: table.into(), field: format!("{} {what}", self.prefix) }
    }
}

fn numbers(name: String, values: Vec<i64>) -> canvas_metrics::ColumnData {
    let values = Values::Raw(Raw { values: RawValues::I64(values), blank: Vec::new() });
    canvas_metrics::ColumnData { name, kind: Kind::Number, places: None, values }
}

/// A column from values one by one. `kind` is what it is when nothing in it is filled in.
pub(crate) fn column(name: String, kind: Kind, values: &[Value]) -> canvas_metrics::ColumnData {
    let blank: Vec<bool> = values.iter().map(|v| matches!(v, Value::Blank)).collect();
    let blank = if blank.contains(&true) { blank } else { Vec::new() };
    let first = values.iter().find(|v| !matches!(v, Value::Blank | Value::Error(_)));
    let kind = match first {
        None => kind,
        Some(Value::Text(_)) => Kind::Text,
        Some(Value::Bool(_)) => Kind::Bool,
        Some(Value::Date(_)) => Kind::Date,
        Some(Value::Time(_)) => Kind::DateTime,
        Some(_) => Kind::Number,
    };
    let done = |kind, places, values| canvas_metrics::ColumnData {
        name: name.clone(),
        kind,
        places,
        values,
    };
    if values.iter().any(|v| matches!(v, Value::Error(_))) {
        let json = values.iter().map(|value| serde_json::to_value(value).unwrap_or_default());
        return done(
            kind,
            matches!(kind, Kind::Decimal).then_some(9),
            Values::Json(json.collect()),
        );
    }
    let raw = |values| Values::Raw(Raw { values, blank: blank.clone() });
    macro_rules! each {
        ($of:ident, $none:expr) => {
            values.iter().map(|v| if let Value::$of(x) = v { *x } else { $none }).collect()
        };
    }
    match kind {
        Kind::Text => {
            let mut words: Vec<std::sync::Arc<str>> = Vec::new();
            let mut seen: HashMap<std::sync::Arc<str>, u32> = HashMap::new();
            let codes = values
                .iter()
                .map(|v| {
                    let Value::Text(text) = v else { return 0 };
                    *seen.entry(text.clone()).or_insert_with(|| {
                        words.push(text.clone());
                        words.len() as u32 - 1
                    })
                })
                .collect();
            if words.is_empty() {
                words.push("".into());
            }
            done(kind, None, raw(RawValues::Text(codes, words)))
        }
        Kind::Bool => done(kind, None, raw(RawValues::Bool(each!(Bool, false)))),
        Kind::Date => done(kind, None, raw(RawValues::I32(each!(Date, 0)))),
        Kind::DateTime => done(kind, None, raw(RawValues::I64(each!(Time, 0)))),
        Kind::Number | Kind::Decimal => {
            let all: Vec<Number> = each!(Number, Number::ZERO);
            let scale = all.iter().try_fold(0u8, |most, n| match n {
                Number::Exact { scale, .. } if *scale <= 9 => Some(most.max(*scale)),
                _ => None,
            });
            let exact = scale.and_then(|scale| {
                let one = |n: &Number| match n {
                    Number::Exact { digits, scale: own } => {
                        let more = 10i128.pow(u32::from(scale - own));
                        i64::try_from(digits.checked_mul(more)?).ok()
                    }
                    Number::Float(_) => None,
                };
                Some((scale, all.iter().map(one).collect::<Option<Vec<i64>>>()?))
            });
            match exact {
                Some((0, all)) => done(Kind::Number, None, raw(RawValues::I64(all))),
                Some((scale, all)) => done(Kind::Decimal, Some(scale), raw(RawValues::I64(all))),
                None => {
                    let all = all.iter().map(|n| n.to_f64()).collect();
                    done(Kind::Number, None, raw(RawValues::F64(all)))
                }
            }
        }
    }
}

pub(crate) fn rows_of(table: &TableData) -> usize {
    table.columns.first().map_or(0, |column| match &column.values {
        Values::Json(all) => all.len(),
        Values::Raw(raw) => match &raw.values {
            RawValues::F64(all) => all.len(),
            RawValues::I64(all) => all.len(),
            RawValues::I32(all) => all.len(),
            RawValues::Bool(all) => all.len(),
            RawValues::Text(all, _) => all.len(),
        },
    })
}

/// Fields of every row of a table, those of the tables that it leads to as well.
pub(crate) fn every_row(
    source: &mut Source,
    table: &str,
    fields: &[FieldName],
    filters: &[Filter],
    see: &mut dyn FnMut(Vec<Value>),
) -> Result<()> {
    let is = count_of(source.shape, table).to_string();
    let ask = Behind {
        metric: Some(Asked::Own(Own { name: "rows".into(), is })),
        filters: filters.to_vec(),
        fields: fields.to_vec(),
        ..Behind::default()
    };
    pages_of(source.engine, ask, see)
}

/// All rows behind a number, a stretch at a time.
pub(crate) fn pages_of(
    engine: &mut Engine,
    mut ask: Behind,
    see: &mut dyn FnMut(Vec<Value>),
) -> Result<()> {
    ask.limit = STRETCH;
    loop {
        let found = engine.behind(&ask)?;
        found.rows.into_iter().for_each(&mut *see);
        ask.skip += STRETCH;
        if ask.skip >= found.count {
            return Ok(());
        }
    }
}

/// `tables` are those of the source, by their names in lower case, and `worked` has what the model works out. `ticked` are the tables whose rows go into the file.
pub(crate) fn shrink(
    source: &mut Source,
    needs: &Needs,
    tables: &HashMap<String, &TableData>,
    worked: &[TableData],
    ticked: &HashSet<String>,
    prefix: &str,
) -> Result<Shrunk> {
    let names = Names { prefix };
    let mut routes = Routes::default();
    for (home, wants) in &needs.wants {
        routes.go(source, home, wants, &mut Vec::new());
    }
    let order = routes.order(source)?;

    // The answer of each condition, row by row.
    let mut answers: HashMap<String, Vec<bool>> = HashMap::new();
    for flag in &needs.flags {
        let data = tables[&flag.table];
        let rows = rows_of(data);
        let number = names.field(&data.name, "row");
        put(source, data, vec![numbers(number.field.clone(), (0..rows as i64).collect())])?;
        let mut holds = vec![false; rows];
        every_row(
            source,
            &flag.table,
            &[number],
            std::slice::from_ref(&flag.filter),
            &mut |row| {
                if let [Value::Number(n)] = row[..] {
                    holds[n.to_f64() as usize] = true;
                }
            },
        )?;
        answers.insert(flag.key.clone(), holds);
    }

    let sums = sum_columns(needs, tables, &names);
    let mut made: Vec<Making> = Vec::new();
    let mut cells = HashMap::new();
    for table in &order {
        let data = tables[table];
        let ways = routes.ways.get(table).cloned().unwrap_or_default();
        let (making, cell_of) =
            make(source, needs, data, &routes.columns[table], &ways, &answers, &names)?;
        let cell = names.field(&data.name, "cell");
        let of_row = cell_of.iter().map(|cell| i64::from(*cell)).collect();
        put(source, data, vec![numbers(cell.field.clone(), of_row)])?;
        let mut making = making;
        add_up(source, &mut making, &sums, &cell)?;
        // Numbers come from its rows, and are not only looked up in it.
        if ticked.contains(table) && needs.wants.contains_key(table) {
            cells.insert(table.clone(), cell_of);
        }
        made.push(making);
    }

    // The shops that nobody asks for are no business of whoever opens the file.
    for at in (0..made.len()).rev() {
        let key = made[at].key.clone();
        if needs.wants.contains_key(&key) {
            continue;
        }
        let mut used = vec![false; made[at].rows];
        for (_, _, rows) in made.iter().flat_map(|one| &one.ways).filter(|(_, to, _)| *to == key) {
            rows.iter().flatten().for_each(|row| used[*row as usize] = true);
        }
        let mut place = Vec::with_capacity(used.len());
        let mut next = 0;
        for used in &used {
            place.push(next);
            next += u32::from(*used);
        }
        for (_, _, rows) in
            made.iter_mut().flat_map(|one| &mut one.ways).filter(|(_, to, _)| *to == key)
        {
            rows.iter_mut().flatten().for_each(|row| *row = place[*row as usize]);
        }
        let own = &mut made[at];
        let mut keep = used.iter().copied().cycle();
        for (_, _, coded) in &mut own.columns {
            coded.codes.retain(|_| keep.next().unwrap_or(true));
        }
        for (_, _, rows) in &mut own.ways {
            rows.retain(|_| keep.next().unwrap_or(true));
        }
        own.rows = next as usize;
    }
    let flags = needs.flags.iter().enumerate().map(|(i, flag)| FlagColumn {
        key: flag.key.clone(),
        says: flag.says.clone(),
        about: flag.fields.clone(),
        field: names.field(&tables[&flag.table].name, &format!("if {}", i + 1)),
    });
    write(source, needs, tables, made, sums, flags.collect(), cells, &names, worked)
}

/// Gives the engine a table with some columns more, in the place of the one there.
fn put(source: &mut Source, data: &TableData, more: Vec<canvas_metrics::ColumnData>) -> Result<()> {
    let mut data = data.clone();
    data.columns.extend(more);
    source.engine.set_table(data)
}

fn sum_columns(
    needs: &Needs,
    tables: &HashMap<String, &TableData>,
    names: &Names,
) -> Vec<SumColumn> {
    let mut out: Vec<SumColumn> = Vec::new();
    for sum in &needs.sums {
        let adds: &[Adds] = match sum.what {
            Aggregate::Sum | Aggregate::Last | Aggregate::First => &[Adds::Sum],
            Aggregate::Count => &[Adds::Count],
            Aggregate::Average => &[Adds::Sum, Adds::Count],
            Aggregate::Min => &[Adds::Min],
            Aggregate::Max => &[Adds::Max],
            _ => &[],
        };
        for adds in adds {
            let field = names.field(&tables[&sum.table].name, &format!("sum {}", out.len() + 1));
            let says = formula(*adds, &sum.of).to_string();
            let new = SumColumn { adds: *adds, key: sum.key.clone(), says, field };
            let same = |one: &SumColumn| one.adds == new.adds && one.key == new.key;
            if !out.iter().any(same) {
                out.push(new);
            }
        }
    }
    out
}

fn formula(adds: Adds, of: &Expr) -> Expr {
    let what = match adds {
        Adds::Sum => Aggregate::Sum,
        Adds::Count => Aggregate::Count,
        Adds::Min => Aggregate::Min,
        Adds::Max => Aggregate::Max,
    };
    Expr::Aggregate { what, of: Box::new(of.clone()), part: None, by: Vec::new(), filter: None }
}

/// Puts the rows that are alike together. Also which of them each row of the source went into.
fn make(
    source: &mut Source,
    needs: &Needs,
    data: &TableData,
    wants: &HashSet<FieldName>,
    ways: &[usize],
    answers: &HashMap<String, Vec<bool>>,
    names: &Names,
) -> Result<(Making, Vec<u32>)> {
    let table = data.name.to_lowercase();
    let own: Vec<FieldName> = source.shape.columns[&table]
        .iter()
        .filter(|field| wants.contains(field))
        .cloned()
        .collect();
    let day = |field: &FieldName| {
        source.shape.kinds.get(field) == Some(&Kind::DateTime)
            && !needs.whole.contains(field)
            && source.shape.is_date(field)
    };
    let by_day: Vec<bool> = own.iter().map(day).collect();
    let mut fields = own.clone();
    let shape = source.shape;
    for way in ways {
        let to = shape.links[*way].link.to_table();
        fields.push(names.field(to, "cell"));
    }
    let mut coding: Vec<Coding> = fields.iter().map(|_| Coding::default()).collect();
    let source_rows = rows_of(data);
    if !fields.is_empty() {
        every_row(source, &table, &fields, &[], &mut |row| {
            for (i, (value, coding)) in row.into_iter().zip(&mut coding).enumerate() {
                coding.push(match value {
                    Value::Time(time) if by_day.get(i) == Some(&true) => {
                        Value::Date(time.div_euclid(86_400) as i32)
                    }
                    value => value,
                });
            }
        })?;
    }
    let mut columns: Vec<(Holds, Kind, Coded)> = Vec::new();
    let mut coded = coding.into_iter().map(Coding::done);
    for (field, by_day) in own.iter().zip(&by_day) {
        let kind = if *by_day { Kind::Date } else { shape.kinds[field] };
        columns.extend(coded.next().map(|one| (Holds::Field(field.clone()), kind, one)));
    }
    let mut keys: Vec<Coded> = coded.collect();
    for (i, flag) in needs.flags.iter().enumerate() {
        if flag.table == table && wants.contains(&flag.field()) {
            let codes = answers[&flag.key].iter().map(|yes| u32::from(*yes)).collect();
            let values = vec![Value::Bool(false), Value::Bool(true)];
            columns.push((Holds::Flag(i), Kind::Bool, Coded { values, codes }));
        }
    }

    let mut order: Vec<u32> = (0..source_rows as u32).collect();
    let all: Vec<&[u32]> =
        columns.iter().map(|(_, _, one)| one).chain(&keys).map(|one| &one.codes[..]).collect();
    let compare = |a: &u32, b: &u32| {
        let one = |codes: &&[u32]| codes[*a as usize].cmp(&codes[*b as usize]);
        all.iter().map(one).find(|order| order.is_ne()).unwrap_or(std::cmp::Ordering::Equal)
    };
    order.sort_unstable_by(|a, b| compare(a, b).then(a.cmp(b)));
    let mut cell_of = vec![0u32; source_rows];
    let mut firsts: Vec<u32> = Vec::new();
    let mut stands_for: Vec<usize> = Vec::new();
    for row in &order {
        if firsts.last().is_none_or(|first| compare(first, row).is_ne()) {
            firsts.push(*row);
            stands_for.push(0);
        }
        let cell = firsts.len() - 1;
        cell_of[*row as usize] = cell as u32;
        stands_for[cell] += 1;
    }
    let only = |coded: &mut Coded| {
        coded.codes = firsts.iter().map(|row| coded.codes[*row as usize]).collect();
    };
    columns.iter_mut().for_each(|(_, _, coded)| only(coded));
    keys.iter_mut().for_each(only);
    let row_of = |coded: &Coded| {
        let one = |code: &u32| match &coded.values[*code as usize] {
            Value::Number(n) => Some(n.to_f64() as u32),
            _ => None,
        };
        coded.codes.iter().map(one).collect()
    };
    let to = |way: &usize| shape.links[*way].to.clone();
    let ways = ways.iter().zip(&keys).map(|(way, key)| (*way, to(way), row_of(key))).collect();
    let rows = firsts.len();
    let making =
        Making { key: table, columns, ways, rows, sums: Vec::new(), stands_for, source_rows };
    Ok((making, cell_of))
}

/// What the engine makes of the rows of each total.
fn add_up(
    source: &mut Source,
    making: &mut Making,
    sums: &[SumColumn],
    cell: &FieldName,
) -> Result<()> {
    let table = &making.key;
    let own: Vec<usize> =
        (0..sums.len()).filter(|i| sums[*i].field.table.to_lowercase() == *table).collect();
    if own.is_empty() {
        return Ok(());
    }
    let mut found: Vec<Vec<Value>> = vec![Vec::with_capacity(making.rows); own.len()];
    let mut from = 0;
    while from < making.rows {
        let whole = |n: usize| Box::new(Expr::Number(Number::whole(n as i128)));
        let side = |op, n| Box::new(Expr::Two(op, Box::new(Expr::Field(cell.clone())), whole(n)));
        let until = making.rows.min(from + MOST_ROWS);
        let within = Expr::Two(Op::And, side(Op::Ge, from), side(Op::Lt, until));
        let answer = source.engine.ask(&Question {
            metrics: own
                .iter()
                .map(|i| Asked::Own(Own { name: format!("sum{i}"), is: sums[*i].says.clone() }))
                .collect(),
            by: vec![canvas_metrics::Group::Field(cell.clone())],
            filters: vec![Filter::Parts(within)],
            ..Question::default()
        })?;
        if answer.rows.len() != until - from {
            return Err(Problem::new(Code::NoData, "The totals do not fit the rows."));
        }
        for row in answer.rows {
            for (i, (value, all)) in row.into_iter().skip(1).zip(&mut found).enumerate() {
                let is_none = matches!(&value, Value::Number(n) if n.to_f64() == 0.0);
                let counts = sums[own[i]].adds == Adds::Count;
                all.push(if counts && is_none { Value::Blank } else { value });
            }
        }
        from = until;
    }
    making.sums = own.into_iter().zip(found).collect();
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn write(
    source: &Source,
    needs: &Needs,
    tables: &HashMap<String, &TableData>,
    made: Vec<Making>,
    sums: Vec<SumColumn>,
    flags: Vec<FlagColumn>,
    cells: HashMap<String, Vec<u32>>,
    names: &Names,
    worked: &[TableData],
) -> Result<Shrunk> {
    let shape = source.shape;
    let old = source.engine.model();
    let is_shown = |field: &FieldName| {
        let own = Holds::Field(low(field));
        let mut chains = needs.askings.iter().flat_map(|one| one.chains.iter().flatten());
        made.iter().any(|one| one.columns.iter().any(|(holds, ..)| *holds == own))
            || chains.any(|level| level.field == low(field))
    };
    // The bands of a field that was worked out stand in the order of its formula, which stays out of the file. The
    // engine knows such an order only from a formula, so the file gets one that says nothing but the order. As stages
    // of the model they would order a field that this one leads to as well. Only bands that some row is in are named.
    let listed = |field: &FieldName| old.stages.iter().any(|one| low(&one.field) == low(field));
    let bands = old.fields.iter().filter(|one| is_shown(&one.name) && !listed(&one.name));
    let bands: Vec<FieldLine> = bands
        .enumerate()
        .filter_map(|(i, one)| {
            let there = texts_of(worked, &one.name);
            let mut values = bands_of(&one.is);
            values.retain(|band| there.contains(&band[..]));
            let from = names.field(&one.name.table, &format!("band {}", i + 1));
            let is = in_bands(&from, &values)?;
            Some(FieldLine { name: one.name.clone(), is, note: None })
        })
        .collect();
    // The column that a field with bands takes them from.
    let from_of = |field: &FieldName| {
        let own = bands.iter().find(|line| low(&line.name) == *field)?;
        fields_in(&own.is).into_iter().next().map(|from| from.field)
    };
    let mut model = Model {
        calendar: old.calendar.clone(),
        currency: old.currency.clone(),
        // Stages that no page shows are not in the file.
        stages: old.stages.iter().filter(|one| is_shown(&one.field)).cloned().collect(),
        fields: bands.clone(),
        ..Model::default()
    };
    let mut out: Vec<Small> = Vec::new();
    // A key that is there itself leads on as it did. The others become numbers that say nothing.
    let is_there = |way: usize, one: &Making| {
        let has = |field: &FieldName| {
            one.columns.iter().any(|(holds, ..)| *holds == Holds::Field(field.clone()))
        };
        shape.links[way].ends.as_ref().is_some_and(|(from, _)| has(from))
    };
    let mut numbered: HashSet<&str> = HashSet::new();
    for one in &made {
        for (way, to, _) in &one.ways {
            if !is_there(*way, one) {
                numbered.insert(to);
            }
        }
    }
    for one in &made {
        let name = tables[&one.key].name.clone();
        let mut data = TableData { name: name.clone(), columns: Vec::new() };
        let mut holds = Vec::new();
        for (own, kind, coded) in &one.columns {
            let values: Vec<Value> =
                coded.codes.iter().map(|code| coded.values[*code as usize].clone()).collect();
            let name = match own {
                Holds::Field(field) => from_of(field).unwrap_or_else(|| shape.name(field).field),
                Holds::Flag(i) => flags[*i].field.field.clone(),
                _ => continue,
            };
            data.columns.push(column(name, *kind, &values));
            holds.push(own.clone());
        }
        for (i, values) in &one.sums {
            // A largest date is a date, also when there is none.
            let is_day = sums[*i].adds != Adds::Sum
                && needs.sums.iter().any(|sum| {
                    let of = if let Expr::Field(field) = &sum.of { Some(low(field)) } else { None };
                    sum.key == sums[*i].key
                        && of.is_some_and(|of| shape.kinds.get(&of) == Some(&Kind::Date))
                });
            let kind =
                if is_day && sums[*i].adds != Adds::Count { Kind::Date } else { Kind::Number };
            data.columns.push(column(sums[*i].field.field.clone(), kind, values));
            holds.push(Holds::Sum(*i));
        }
        for (way, to, rows) in &one.ways {
            let link = &shape.links[*way].link;
            if is_there(*way, one) {
                model.links.push(link.clone());
                continue;
            }
            let from = names.field(&name, &format!("way {}", way + 1));
            let number = |row: &Option<u32>| {
                row.map_or(Value::Blank, |row| Value::Number(Number::whole(row.into())))
            };
            let values: Vec<Value> = rows.iter().map(number).collect();
            data.columns.push(column(from.field.clone(), Kind::Number, &values));
            holds.push(Holds::Way);
            let to = names.field(&tables[to].name, "number");
            model.links.push(Link { from: vec![from], to: vec![to], both: false });
        }
        if numbered.contains(&one.key[..]) || data.columns.is_empty() {
            let field = names.field(&name, "number").field;
            data.columns.push(numbers(field, (0..one.rows as i64).collect()));
            holds.push(Holds::Way);
        }
        // Without its date, a table must not go by some other one.
        let date = match shape.dates.get(&one.key).filter(|_| needs.days.contains(&one.key)) {
            Some(date) => shape.name(date).to_string(),
            None => format!("{} no date", names.prefix),
        };
        model.tables.push(TableLine { name: name.clone(), from: None, date: Some(date) });
        let is_home = needs.wants.contains_key(&one.key);
        out.push(Small {
            name,
            key: one.key.clone(),
            data,
            holds,
            stands_for: if is_home { one.stands_for.clone() } else { Vec::new() },
            source_rows: one.source_rows,
        });
    }
    // A table that others look things up in says less about where the data ends, also when those are not on the page.
    for (i, one) in made.iter().enumerate() {
        let looked_up = shape.links.iter().any(|way| way.to == one.key);
        let still = made.iter().flat_map(|one| &one.ways).any(|(_, to, _)| *to == one.key);
        if looked_up && !still && needs.days.contains(&one.key) {
            let other = format!("{} looks up {}", names.prefix, i + 1);
            let first = out[i].data.columns[0].name.clone();
            let kind = out[i].data.columns[0].kind;
            let to = FieldName { table: out[i].name.clone(), field: first };
            let from = names.field(&other, "way");
            let data = TableData {
                name: other.clone(),
                columns: vec![column(from.field.clone(), kind, &[])],
            };
            model.links.push(Link { from: vec![from], to: vec![to], both: false });
            out.push(Small {
                key: other.to_lowercase(),
                name: other,
                data,
                holds: vec![Holds::Way],
                stands_for: Vec::new(),
                source_rows: 0,
            });
        }
    }
    Ok(Shrunk { model, tables: out, sums, flags, cells })
}
