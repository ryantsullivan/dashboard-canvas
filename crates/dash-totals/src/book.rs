//! Turns what a page asks of rows into the same question for the totals.

use std::collections::HashSet;

use canvas_metrics::{
    Aggregate, Asked, Code, Expr, FieldName, Filter, Function, Link, Metric, Number, Op, Own,
    Problem, Question, Result, Scope, Whole,
};
use serde::{Deserialize, Serialize};

use crate::needs::{filter_key, formula, parts_of, with_metrics};
use crate::ranges::{InRanges, filters as in_ranges, in_columns};
use crate::shape::canonical;
use crate::shrink::{Adds, FlagColumn, SumColumn};
use crate::walk::{change, conditions, each, for_each, is_made, key, low, of_metric};

/// What somebody asked for is not in the file. The page says so, in place of a number.
pub(crate) fn needs_rows(of: &str) -> Problem {
    Problem::new(Code::NoData, format!("This file has only totals, and {of} needs the rows."))
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(crate) struct Book {
    pub sums: Vec<SumColumn>,
    pub flags: Vec<FlagColumn>,
    /// The fields that the tables of totals have, in lower case.
    pub fields: HashSet<FieldName>,
    pub tables: HashSet<String>,
    /// The links of the source that have one field on each side.
    pub links: Vec<Link>,
    /// The metrics as they were written, with those that cannot be put together from totals.
    pub written: Vec<Metric>,
    /// For what cannot be added up: the table that it is about, by the formula inside its brackets.
    pub homes: Vec<(String, String)>,
    /// The fields that stand in ranges. The columns for them are among `fields`.
    pub ranges: Vec<InRanges>,
}

fn number(n: i128) -> Box<Expr> {
    Box::new(Expr::Number(Number::whole(n)))
}

impl Book {
    /// Every other name in a formula is that of a metric.
    fn is_input(&self, name: &str) -> bool {
        !self.written.iter().any(|metric| metric.name.eq_ignore_ascii_case(name))
    }

    fn has(&self, field: &FieldName) -> bool {
        is_made(field) || self.fields.contains(&low(field))
    }

    /// The question about what is in the file: a field in ranges is the column that stands for it.
    pub fn in_columns(&self, question: &Question) -> Question {
        in_columns(&self.ranges, question, &|field| self.has(field))
    }

    /// The formula for the totals. With `rows`, what cannot be added up only says which rows it is about.
    pub fn formula(&self, x: &Expr, rows: bool) -> Result<Expr> {
        change(x, &mut |x| {
            Ok(Some(match x {
                Expr::Aggregate { of, by, filter, .. }
                    if for_each(x, &|name| self.is_input(name)) =>
                {
                    let by_metric = |x: &Expr| of_metric(x, &|name| self.is_input(name));
                    if !rows || by.is_empty() || filter.as_deref().is_some_and(by_metric) {
                        return Err(needs_rows(&x.to_string()));
                    }
                    // The rows behind it: those of nobody are not among them.
                    let filled = |field: &FieldName| {
                        Expr::Not(Box::new(Expr::IsBlank(Box::new(Expr::Field(field.clone())))))
                    };
                    let and = |a, b| Expr::Two(Op::And, Box::new(a), Box::new(b));
                    let all = filter.as_deref().cloned().into_iter().chain(by.iter().map(filled));
                    let all = all.reduce(and).unwrap_or(Expr::Bool(true));
                    let filter = Box::new(self.condition(&all)?);
                    Expr::Where(Box::new(self.formula(of, rows)?), filter)
                }
                Expr::Aggregate { what, of, by, filter, .. } => {
                    let filter = filter.as_deref().map(|x| self.condition(x)).transpose()?;
                    self.aggregate(x, *what, of, by, filter, rows)?
                }
                Expr::Reaching(..) | Expr::OpenUntil(..) => return Err(needs_rows(&x.to_string())),
                Expr::Where(inner, filter) => Expr::Where(
                    Box::new(self.formula(inner, rows)?),
                    Box::new(self.condition(filter)?),
                ),
                Expr::Of(inner, Whole::All(scopes)) => {
                    let inner = Box::new(self.formula(inner, rows)?);
                    match self.scopes(scopes) {
                        Some(scopes) => Expr::Of(inner, Whole::All(scopes)),
                        None => *inner,
                    }
                }
                Expr::ShareOf(inner, Whole::All(scopes)) => {
                    let inner = Box::new(self.formula(inner, rows)?);
                    match self.scopes(scopes) {
                        Some(scopes) => Expr::ShareOf(inner, Whole::All(scopes)),
                        None => Expr::Two(Op::Div, inner.clone(), inner),
                    }
                }
                Expr::Name(name) if rows => {
                    let own = |m: &&Metric| m.name.to_lowercase() == name.to_lowercase();
                    let Some(metric) = self.written.iter().find(own) else { return Ok(None) };
                    self.formula(&metric.is, rows)?
                }
                _ => return Ok(None),
            }))
        })
    }

    fn aggregate(
        &self,
        x: &Expr,
        what: Aggregate,
        of: &Expr,
        by: &[FieldName],
        filter: Option<Expr>,
        rows: bool,
    ) -> Result<Expr> {
        let inner = key(of);
        let filter = filter.map(Box::new);
        let new = |what, of: Expr, by: &[FieldName]| Expr::Aggregate {
            what,
            of: Box::new(of),
            part: None,
            by: by.to_vec(),
            filter: filter.clone(),
        };
        let sum = |adds: Adds| {
            let column = self.sums.iter().find(|one| one.adds == adds && one.key == inner);
            column.map(|one| Expr::Field(one.field.clone()))
        };
        let missing = || needs_rows(&x.to_string());
        use Aggregate::*;
        Ok(match what {
            Sum | Last | First => new(what, sum(Adds::Sum).ok_or_else(missing)?, by),
            Count => {
                let counted = new(Sum, sum(Adds::Count).ok_or_else(missing)?, by);
                Expr::Call(Function::IfBlank, vec![counted, *number(0)])
            }
            Average => {
                let all = new(Sum, sum(Adds::Sum).ok_or_else(missing)?, by);
                let filled = new(Sum, sum(Adds::Count).ok_or_else(missing)?, by);
                Expr::Two(Op::Div, Box::new(all), Box::new(filled))
            }
            Min | Max | CountUnique | Median | Percentile | Stdev => {
                let adds = match what {
                    Min => sum(Adds::Min),
                    Max => sum(Adds::Max),
                    _ => None,
                };
                let is_there = matches!(of, Expr::Field(field) if self.has(field));
                match (adds, what) {
                    (Some(column), _) => new(what, column, by),
                    (None, Min | Max | CountUnique) if is_there => new(what, of.clone(), by),
                    _ if rows => {
                        let home = self.homes.iter().find(|(key, _)| *key == inner);
                        let (_, home) = home.ok_or_else(missing)?;
                        new(Count, Expr::Name(home.clone()), by)
                    }
                    _ => return Err(missing()),
                }
            }
        })
    }

    fn condition(&self, x: &Expr) -> Result<Expr> {
        let mut all: Option<Expr> = None;
        for one in conditions(x) {
            let one = match self.filter(&Filter::Parts(one.clone()))? {
                Filter::Parts(x) => x,
                _ => one.clone(),
            };
            all = Some(match all {
                Some(all) => Expr::Two(Op::And, Box::new(all), Box::new(one)),
                None => one,
            });
        }
        Ok(all.unwrap_or(Expr::Bool(true)))
    }

    /// One condition: about a field that is there, or answered already.
    fn filter(&self, filter: &Filter) -> Result<Filter> {
        if let Filter::Parts(x @ Expr::By(..)) = filter {
            return Err(needs_rows(&format!("the filter {x}")));
        }
        let (key, fields) = filter_key(filter);
        if let Some(flag) = self.flags.iter().find(|flag| flag.key == key) {
            let field = Box::new(Expr::Field(flag.field.clone()));
            return Ok(Filter::Parts(Expr::Two(Op::Eq, field, Box::new(Expr::Bool(true)))));
        }
        match fields.iter().find(|field| !self.has(field)) {
            Some(field) => {
                // As the question writes it.
                let mut own = field.clone();
                match filter {
                    Filter::Picked(picked) => own = picked.field.clone(),
                    Filter::Parts(x) => each(x, &mut |x| match x {
                        Expr::Field(one) if low(one) == *field => own = one.clone(),
                        _ => {}
                    }),
                    Filter::Text(_) => {}
                }
                Err(needs_rows(&format!("a filter on {own}")))
            }
            None => Ok(filter.clone()),
        }
    }

    pub fn filters(&self, filters: &[Filter]) -> Result<Vec<Filter>> {
        let mut out = Vec::new();
        for filter in &in_ranges(&self.ranges, filters, &|field| self.has(field)) {
            for one in parts_of(filter)? {
                out.push(self.filter(&one)?);
            }
        }
        Ok(out)
    }

    /// What a share is a share of, in the fields that are there. None when nothing of it is.
    fn scopes(&self, scopes: &[Scope]) -> Option<Vec<Scope>> {
        let covers = |field: &FieldName| {
            let field = canonical(&self.links, field);
            scopes.iter().any(|scope| match scope {
                Scope::Field(own) => canonical(&self.links, own) == field,
                Scope::Table(table) => table.to_lowercase() == field.table,
            })
        };
        let mut out: Vec<Scope> = Vec::new();
        for scope in scopes {
            match scope {
                Scope::Field(own) if self.has(own) => out.push(scope.clone()),
                Scope::Field(own) => {
                    // The same field under another name.
                    let own = canonical(&self.links, own);
                    let mut same: Vec<&FieldName> = self
                        .fields
                        .iter()
                        .filter(|field| canonical(&self.links, field) == own)
                        .collect();
                    same.sort_by_key(|field| field.to_string());
                    out.extend(same.first().map(|field| Scope::Field((*field).clone())));
                }
                Scope::Table(table) => {
                    let table = table.to_lowercase();
                    if table == crate::walk::CALENDAR || self.tables.contains(&table) {
                        out.push(scope.clone());
                    }
                }
            }
        }
        for flag in &self.flags {
            let own_table = flag.field.table.to_lowercase();
            let has_table = |scope: &Scope| matches!(scope, Scope::Table(table) if table.to_lowercase() == own_table);
            if flag.about.iter().all(covers) && !out.iter().any(has_table) {
                out.push(Scope::Field(flag.field.clone()));
            }
        }
        (!out.is_empty()).then_some(out)
    }

    pub fn question(&self, question: &Question) -> Result<Question> {
        let mut metrics = Vec::new();
        for asked in &question.metrics {
            metrics.push(match asked {
                Asked::Named(name) => {
                    self.adds_up(&Expr::Name(name.clone()))?;
                    asked.clone()
                }
                Asked::Own(own) => {
                    let x = formula(asked)?;
                    self.adds_up(&x)?;
                    let is = self.formula(&x, false)?.to_string();
                    Asked::Own(Own { name: own.name.clone(), is })
                }
            });
        }
        for group in &question.by {
            if !self.has(group.field()) {
                return Err(needs_rows(&format!("dividing by {}", group.field())));
            }
        }
        Ok(Question { metrics, filters: self.filters(&question.filters)?, ..question.clone() })
    }

    /// Refuses a formula when a metric somewhere in it cannot be put together from totals.
    pub fn adds_up(&self, x: &Expr) -> Result<()> {
        let model = canvas_metrics::Model { metrics: self.written.clone(), ..Default::default() };
        let (_, used) = with_metrics(&model, x);
        for metric in used {
            self.formula(&metric.is, false)
                .map_err(|_| needs_rows(metric.label.as_deref().unwrap_or(&metric.name)))?;
        }
        Ok(())
    }

    /// The names in a formula and in every metric that it is made of, in lower case: all of them, or only those inside
    /// what is added up. The inputs of the model are among them.
    pub fn names(&self, x: &Expr, added: bool) -> HashSet<String> {
        let model = canvas_metrics::Model { metrics: self.written.clone(), ..Default::default() };
        let mut out = HashSet::new();
        for x in with_metrics(&model, x).0 {
            let mut add = |x: &Expr| {
                each(x, &mut |x| {
                    if let Expr::Name(name) = x {
                        out.insert(name.to_lowercase());
                    }
                });
            };
            if !added {
                add(&x);
                continue;
            }
            each(&x, &mut |x| {
                if let Expr::Aggregate { of, .. } = x {
                    add(of);
                }
            });
        }
        out
    }

    /// The metrics that can be put together from totals.
    pub fn metrics(&self) -> Vec<Metric> {
        let one = |metric: &Metric| {
            self.adds_up(&metric.is).ok()?;
            Some(Metric { is: self.formula(&metric.is, false).ok()?, ..metric.clone() })
        };
        self.written.iter().filter_map(one).collect()
    }
}
