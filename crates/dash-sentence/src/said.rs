//! What stands in braces within words: a number, words that a condition chooses, or the names that come first.
//!
//! - `{gap}`: a metric by its name or label, or a formula.
//! - `{IF(gap < 0, "behind", "ahead of")}`: one of these texts. An `IF` can stand within an `IF`.
//! - `{LOWEST(Shops[Shop], gap)}`: the name of the shop where the gap is lowest. `HIGHEST` is the other way round, and
//!   a number at the end asks for more names: `{HIGHEST(Shops[Shop], sales, 3)}`.
//!
//! So a sentence can say how things stand and goes on being true under every filter and with the next file.

use canvas_metrics::{
    Asked, Expr, Format, Function, Group, Op, Order, Own, Question, read_field, read_formula,
};
use serde::Serialize;

use crate::names::Names;
use crate::problem::{Code, Problem, Result};

/// A name that no model has.
const OWN: &str = "shown_last";
/// More names than this are a list, and no longer a sentence.
const MOST: usize = 5;

/// What to ask for one pair of braces, and how to read the answer.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Said {
    pub question: Question,
    /// The answer is the place of one of these, from 1.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub texts: Vec<String>,
    /// The first of so many rows are names. One more row is asked for, to see whether it is as high.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub names: Option<usize>,
    /// How the number of a formula is written: like the metric that it is made of, as in `ABS(gap)`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<Format>,
}

/// The parts of `LOWEST(Shops[Shop], gap, 2)`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ranked<'a> {
    pub highest: bool,
    pub field: &'a str,
    pub metric: &'a str,
    pub most: usize,
}

impl std::fmt::Display for Ranked<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let word = if self.highest { "HIGHEST" } else { "LOWEST" };
        write!(f, "{word}({}, {}", self.field, self.metric)?;
        if self.most > 1 {
            write!(f, ", {}", self.most)?;
        }
        f.write_str(")")
    }
}

fn wrong(what: &str) -> Problem {
    Problem::new(Code::Syntax, what)
}

/// Everything in braces within some words, in order.
pub fn braces(words: &str) -> impl Iterator<Item = &str> {
    words.split('{').skip(1).filter_map(|piece| Some(piece.split_once('}')?.0))
}

/// Reads `HIGHEST(…)` and `LOWEST(…)`, and gives nothing for all else.
pub fn ranked(inner: &str) -> Option<Result<Ranked<'_>>> {
    let (word, rest) = inner.trim().split_once('(')?;
    let highest = match word.trim() {
        word if word.eq_ignore_ascii_case("highest") => true,
        word if word.eq_ignore_ascii_case("lowest") => false,
        _ => return None,
    };
    let parts = || {
        let rest = rest.trim_end().strip_suffix(')')?;
        let end = rest.find(']')? + 1;
        let (field, rest) = (rest[..end].trim(), rest[end..].trim_start().strip_prefix(',')?);
        // `ROUND(gap, 2)` has a comma of its own, and ends with a bracket.
        let (metric, most) = match rest.rsplit_once(',').map(|(is, n)| (is, n.trim().parse())) {
            Some((metric, Ok(most))) => (metric, most),
            _ => (rest, 1),
        };
        let metric = metric.trim();
        (!metric.is_empty()).then_some(Ranked { highest, field, metric, most })
    };
    Some(match parts() {
        Some(Ranked { most, .. }) if !(1..=MOST).contains(&most) => {
            Err(wrong("Words can name one to five of them."))
        }
        Some(ranked) => Ok(ranked),
        None => Err(wrong("Write a field and a metric, as in `LOWEST(Shops[Shop], gap)`.")),
    })
}

/// What to ask for something in braces.
pub fn said(inner: &str, names: &Names) -> Result<Said> {
    if let Some(ranked) = ranked(inner) {
        let Ranked { highest, field, metric, most } = ranked?;
        let field = read_field(field).map_err(|p| wrong(&p.message))?;
        let metric = asked(metric, names);
        let by = match &metric {
            Asked::Named(name) => name.clone(),
            Asked::Own(own) => own.name.clone(),
        };
        let question = Question {
            metrics: vec![metric],
            by: vec![Group::Field(field)],
            // What has no number comes last in either order, and whoever reads the answer passes over it.
            order: vec![Order { by, down: highest }],
            limit: Some(most + 1),
            ..Question::default()
        };
        return Ok(Said { question, texts: Vec::new(), names: Some(most), format: None });
    }
    let mut texts = Vec::new();
    let mut metric = asked(inner, names);
    let mut format = None;
    if let Asked::Own(own) = &mut metric
        && let Ok(mut formula) = read_formula(inner)
    {
        match choose(&mut formula, &mut texts)? {
            true => own.is = formula.to_string(),
            false => format = format_of(&formula, names),
        }
    }
    let question = Question { metrics: vec![metric], ..Question::default() };
    Ok(Said { question, texts, names: None, format })
}

/// A metric of the model by its name or label, or else a formula of its own.
fn asked(inner: &str, names: &Names) -> Asked {
    match names.meant(inner) {
        Some(metric) => Asked::Named(metric.name.clone()),
        None => Asked::Own(Own { name: OWN.into(), is: inner.trim().into() }),
    }
}

/// The format of what a formula takes its number from, when nothing in it makes another kind of number.
fn format_of(formula: &Expr, names: &Names) -> Option<Format> {
    match formula {
        Expr::Name(name) => names.metric(name)?.format,
        Expr::Minus(x) | Expr::At(x, _) | Expr::Over(x, _) | Expr::Where(x, _) => {
            format_of(x, names)
        }
        Expr::Call(Function::Abs | Function::Round, parts) => format_of(parts.first()?, names),
        Expr::Aggregate { of, by, .. } if !by.is_empty() => format_of(of, names),
        Expr::Two(Op::Add | Op::Sub, a, b) => {
            format_of(a, names).filter(|own| format_of(b, names) == Some(*own))
        }
        _ => None,
    }
}

/// Puts the place of each text where the text stood, since a metric is a number. Says whether there were any.
fn choose(formula: &mut Expr, texts: &mut Vec<String>) -> Result<bool> {
    match formula {
        Expr::Text(text) => {
            texts.push(std::mem::take(text));
            // A place is a number, so this always reads.
            *formula = read_formula(&texts.len().to_string()).map_err(|p| wrong(&p.message))?;
            Ok(true)
        }
        Expr::Call(Function::If, parts) => {
            let mut are = Vec::new();
            for part in parts.iter_mut().skip(1) {
                are.push(choose(part, texts)?);
            }
            match are.iter().all(|is| *is == are[0]) {
                true => Ok(are.first() == Some(&true)),
                false => Err(wrong(
                    "Both ways of an `IF` in words have to be texts, or both have to be numbers.",
                )),
            }
        }
        _ => Ok(false),
    }
}
