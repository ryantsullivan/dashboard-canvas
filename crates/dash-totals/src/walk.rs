//! Going through the parts of a formula, and changing some of them.

use canvas_metrics::{Aggregate, Expr, Op, Result};

pub(crate) use canvas_metrics::FieldName;

pub(crate) const CALENDAR: &str = "calendar";

/// Names are the same in upper and lower case, so they are compared in lower case.
pub(crate) fn low(field: &FieldName) -> FieldName {
    FieldName { table: field.table.to_lowercase(), field: field.field.to_lowercase() }
}

pub(crate) fn is_calendar(field: &FieldName) -> bool {
    field.table.eq_ignore_ascii_case(CALENDAR)
}

/// The scenarios of the model stand as a field that no table has. The engine in the file knows them too.
pub(crate) fn is_scenario(field: &FieldName) -> bool {
    field.table.eq_ignore_ascii_case(canvas_metrics::INPUTS)
}

/// A field that is there without a column in the file.
pub(crate) fn is_made(field: &FieldName) -> bool {
    is_calendar(field) || is_scenario(field)
}

/// Whether it names an input. A condition can name nothing else.
pub(crate) fn has_input(x: &Expr) -> bool {
    let mut found = false;
    each(x, &mut |x| found |= matches!(x, Expr::Name(_)));
    found
}

fn children(x: &Expr) -> Vec<&Expr> {
    match x {
        Expr::Number(_)
        | Expr::Text(_)
        | Expr::Bool(_)
        | Expr::Date(_)
        | Expr::Month(_)
        | Expr::Field(_)
        | Expr::Name(_) => Vec::new(),
        Expr::Aggregate { of, filter, .. } => {
            std::iter::once(&**of).chain(filter.as_deref()).collect()
        }
        Expr::Minus(x)
        | Expr::Not(x)
        | Expr::IsBlank(x)
        | Expr::At(x, _)
        | Expr::Over(x, _)
        | Expr::UpTo(x, _)
        | Expr::Reaching(x, _)
        | Expr::OpenUntil(x, _)
        | Expr::By(x, _)
        | Expr::Of(x, _)
        | Expr::ShareOf(x, _) => vec![x],
        Expr::Two(_, a, b) | Expr::Contains(a, b) | Expr::StartsWith(a, b) | Expr::Where(a, b) => {
            vec![a, b]
        }
        Expr::In(x, items) => std::iter::once(&**x).chain(items).collect(),
        Expr::Between(x, a, b) => vec![x, a, b],
        Expr::Call(_, args) => args.iter().collect(),
    }
}

/// Every part, from the outside in.
pub(crate) fn each<'a>(x: &'a Expr, see: &mut dyn FnMut(&'a Expr)) {
    see(x);
    for child in children(x) {
        each(child, see);
    }
}

/// The fields of rows in it, each once and in lower case.
pub(crate) fn fields(x: &Expr) -> Vec<FieldName> {
    let mut out = Vec::new();
    let mut add = |field: &FieldName| {
        let field = low(field);
        if !out.contains(&field) {
            out.push(field);
        }
    };
    each(x, &mut |x| match x {
        Expr::Field(field)
        | Expr::Reaching(_, field)
        | Expr::OpenUntil(_, field)
        | Expr::By(_, field) => add(field),
        Expr::Aggregate { by, .. } => by.iter().for_each(&mut add),
        _ => {}
    });
    out
}

/// The same formula with other parts. Where `change` has nothing to say, its own parts are asked.
pub(crate) fn change(x: &Expr, how: &mut dyn FnMut(&Expr) -> Result<Option<Expr>>) -> Result<Expr> {
    if let Some(new) = how(x)? {
        return Ok(new);
    }
    let mut go = |x: &Expr| change(x, how).map(Box::new);
    Ok(match x {
        Expr::Aggregate { what, of, part, by, filter } => Expr::Aggregate {
            what: *what,
            of: go(of)?,
            part: *part,
            by: by.clone(),
            filter: filter.as_deref().map(go).transpose()?,
        },
        Expr::Minus(x) => Expr::Minus(go(x)?),
        Expr::Not(x) => Expr::Not(go(x)?),
        Expr::Two(op, a, b) => Expr::Two(*op, go(a)?, go(b)?),
        Expr::In(x, items) => Expr::In(go(x)?, items.clone()),
        Expr::Between(x, a, b) => Expr::Between(go(x)?, go(a)?, go(b)?),
        Expr::IsBlank(x) => Expr::IsBlank(go(x)?),
        Expr::Contains(x, text) => Expr::Contains(go(x)?, text.clone()),
        Expr::StartsWith(x, text) => Expr::StartsWith(go(x)?, text.clone()),
        Expr::Call(function, args) => {
            Expr::Call(*function, args.iter().map(|x| Ok(*go(x)?)).collect::<Result<_>>()?)
        }
        Expr::At(x, when) => Expr::At(go(x)?, *when),
        Expr::Over(x, window) => Expr::Over(go(x)?, *window),
        Expr::UpTo(x, table) => Expr::UpTo(go(x)?, table.clone()),
        Expr::Reaching(x, field) => Expr::Reaching(go(x)?, field.clone()),
        Expr::OpenUntil(x, field) => Expr::OpenUntil(go(x)?, field.clone()),
        Expr::By(x, field) => Expr::By(go(x)?, field.clone()),
        Expr::Of(x, whole) => Expr::Of(go(x)?, whole.clone()),
        Expr::ShareOf(x, whole) => Expr::ShareOf(go(x)?, whole.clone()),
        Expr::Where(x, condition) => Expr::Where(go(x)?, go(condition)?),
        same => same.clone(),
    })
}

/// One text for formulas that mean the same but for the capitals of their names.
pub(crate) fn key(x: &Expr) -> String {
    lowered(x).to_string()
}

fn lowered(x: &Expr) -> Expr {
    let lower = |x: &Expr| {
        Ok(match x {
            Expr::Field(field) => Some(Expr::Field(low(field))),
            Expr::Name(name) => Some(Expr::Name(name.to_lowercase())),
            Expr::Reaching(x, field) if *field != low(field) => {
                Some(Expr::Reaching(Box::new(lowered(x)), low(field)))
            }
            Expr::OpenUntil(x, field) if *field != low(field) => {
                Some(Expr::OpenUntil(Box::new(lowered(x)), low(field)))
            }
            Expr::By(x, field) if *field != low(field) => {
                Some(Expr::By(Box::new(lowered(x)), low(field)))
            }
            Expr::Aggregate { what, of, part, by, filter } if by.iter().any(|f| *f != low(f)) => {
                Some(Expr::Aggregate {
                    what: *what,
                    of: Box::new(lowered(of)),
                    part: *part,
                    by: by.iter().map(low).collect(),
                    filter: filter.as_deref().map(|x| Box::new(lowered(x))),
                })
            }
            _ => None,
        })
    };
    // Nothing in here refuses.
    change(x, &mut { lower }).unwrap_or_else(|_| x.clone())
}

/// The name of a table whose rows are counted, as in `COUNT(Orders)`. Any other name is that of a metric.
pub(crate) fn counted(x: &Expr) -> Option<&Expr> {
    match x {
        Expr::Aggregate { what: Aggregate::Count, of, by, .. } if by.is_empty() => {
            Some(&**of).filter(|of| matches!(of, Expr::Name(_)))
        }
        _ => None,
    }
}

/// Whether a condition is about what many rows came to, such as `orders > 1`, and not about one.
pub(crate) fn of_metric(x: &Expr, is_input: &dyn Fn(&str) -> bool) -> bool {
    let mut found = false;
    each(x, &mut |x| {
        found |= matches!(x, Expr::Aggregate { .. });
        found |= matches!(x, Expr::Name(name) if !is_input(name));
    });
    found
}

/// Something that is worked out for each of a field and then taken together, as in `AVERAGE(revenue BY Orders[Customer])`.
pub(crate) fn for_each(x: &Expr, is_input: &dyn Fn(&str) -> bool) -> bool {
    match x {
        Expr::Aggregate { what: Aggregate::Last | Aggregate::First, .. } => false,
        Expr::Aggregate { what, by, filter, .. } => {
            let by_metric = || filter.iter().any(|x| of_metric(x, is_input));
            !by.is_empty() || *what == Aggregate::CountUnique && by_metric()
        }
        _ => false,
    }
}

/// The conditions that all have to hold.
pub(crate) fn conditions(x: &Expr) -> Vec<&Expr> {
    match x {
        Expr::Two(Op::And, a, b) => {
            let mut all = conditions(a);
            all.extend(conditions(b));
            all
        }
        x => vec![x],
    }
}
