//! Fields that the model works out from others, such as `Tickets[Days open] = Tickets[Closed] - Tickets[Opened]`.
//!
//! The engine that has the rows works them out. From there on they are columns like all others: what a page needs of
//! them goes into the file as values, and never the formula or what it is made of.

use std::collections::HashSet;

use canvas_metrics::{
    Aggregate, Asked, Behind, Engine, Expr, FieldName, Function, Kind, Op, Own, RawValues, Result,
    TableData, Value, Values,
};

use crate::shrink::{column, pages_of};
use crate::walk::low;

/// The fields that can be worked out, in tables with the names of those that they belong to.
pub(crate) fn worked_out(engine: &mut Engine, tables: &[TableData]) -> Result<Vec<TableData>> {
    let lines = engine.model().fields.clone();
    let mut out = Vec::new();
    for table in tables {
        let own = lines.iter().filter(|line| line.name.table.eq_ignore_ascii_case(&table.name));
        let mut columns = Vec::new();
        for line in own {
            // One that is wrong is left out here, and the engine refuses every question that needs it.
            let Ok(values) = values_of(engine, &table.name, &line.name) else { continue };
            let is_filled = |v: &Value| !matches!(v, Value::Blank | Value::Error(_));
            let kind = match values.iter().any(is_filled) {
                true => Kind::Number,
                false => kind_of(engine, &table.name, &line.name),
            };
            columns.push(column(line.name.field.clone(), kind, &values));
        }
        if !columns.is_empty() {
            out.push(TableData { name: table.name.clone(), columns });
        }
    }
    Ok(out)
}

pub(crate) fn count(table: &str, filter: Option<Expr>) -> Asked {
    let of = Box::new(Expr::Name(table.into()));
    let what = Aggregate::Count;
    let is = Expr::Aggregate { what, of, part: None, by: Vec::new(), filter: filter.map(Box::new) };
    Asked::Own(Own { name: "rows".into(), is: is.to_string() })
}

/// The values of a field, one for each row.
pub(crate) fn values_of(engine: &mut Engine, table: &str, field: &FieldName) -> Result<Vec<Value>> {
    let ask = Behind {
        metric: Some(count(table, None)),
        fields: vec![field.clone()],
        ..Behind::default()
    };
    let mut values = Vec::new();
    pages_of(engine, ask, &mut |row| values.extend(row))?;
    Ok(values)
}

/// What a field without a single value would hold: the first that the engine lets it be compared with.
fn kind_of(engine: &mut Engine, table: &str, field: &FieldName) -> Kind {
    let field = Box::new(Expr::Field(field.clone()));
    let kinds = [
        (Kind::Text, Expr::Text(String::new())),
        (Kind::Bool, Expr::Bool(true)),
        (Kind::Date, Expr::Date(0)),
    ];
    let mut fits = |with: Expr| {
        let is = Expr::Two(Op::Eq, field.clone(), Box::new(with));
        let ask = canvas_metrics::Question {
            metrics: vec![count(table, Some(is))],
            ..canvas_metrics::Question::default()
        };
        engine.ask(&ask).is_ok()
    };
    kinds.into_iter().find_map(|(kind, with)| fits(with).then_some(kind)).unwrap_or(Kind::Number)
}

/// The fields whose values a formula hands on as they are, in lower case.
pub(crate) fn results_of(x: &Expr) -> Vec<FieldName> {
    match x {
        Expr::Field(field) => vec![low(field)],
        Expr::Call(Function::If, args) => args.iter().skip(1).flat_map(results_of).collect(),
        Expr::Call(Function::IfBlank, args) => args.iter().flat_map(results_of).collect(),
        _ => Vec::new(),
    }
}

/// The bands of `IF(Orders[Units] < 10, "Small", "Large")` in their order, as the engine finds them.
pub(crate) fn bands_of(x: &Expr) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut rest = Some(x);
    while let Some(x) = rest {
        let (band, next) = match x {
            Expr::Call(Function::If, args) => (args.get(1), args.get(2)),
            last => (Some(last), None),
        };
        let Some(Expr::Text(text)) = band else { return Vec::new() };
        if !out.contains(text) {
            out.push(text.clone());
        }
        rest = next;
    }
    out
}

/// `IF(T[from] = "Small", "Small", IF(T[from] = "Large", "Large"))`, so that the engine in the file knows the order.
/// None for a single band.
pub(crate) fn in_bands(from: &FieldName, bands: &[String]) -> Option<Expr> {
    let one = |rest: Option<Expr>, band: &String| {
        let text = Expr::Text(band.clone());
        let is = Expr::Two(Op::Eq, Expr::Field(from.clone()).into(), text.clone().into());
        // Without an “else”, a blank stays one.
        Some(Expr::Call(Function::If, [is, text].into_iter().chain(rest).collect()))
    };
    bands.iter().rev().fold(None, one).filter(|_| bands.len() > 1)
}

/// The different texts of a field that was worked out.
pub(crate) fn texts_of<'a>(worked: &'a [TableData], field: &FieldName) -> HashSet<&'a str> {
    let own = worked.iter().filter(|one| one.name.eq_ignore_ascii_case(&field.table));
    let own = own.flat_map(|one| &one.columns).find(|one| one.name == field.field);
    match own.map(|column| &column.values) {
        Some(Values::Raw(raw)) => match &raw.values {
            RawValues::Text(_, words) => words.iter().map(|word| &**word).collect(),
            _ => HashSet::new(),
        },
        Some(Values::Json(all)) => all.iter().filter_map(|value| value.as_str()).collect(),
        None => HashSet::new(),
    }
}
