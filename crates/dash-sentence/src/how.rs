//! What stands in brackets after a metric: the same number at another time, as a change, or as a share.

use canvas_metrics::{
    Aggregate, Earlier, Expr, FieldName, Format, Good, Op, Shown, Unit, Whole, Window,
};
use serde::{Deserialize, Serialize};

/// `Revenue (change from last year)`. Each is short for a formula, which [`How::formula`] gives.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum How {
    /// `last year`, `3 months ago`, `previous period`
    At(Earlier),
    /// `change from last year`: the difference.
    Change(Earlier),
    /// `growth from last year`: the difference as a part of what it was.
    Growth(Earlier),
    /// `share of total`
    Share,
    /// `last 28 days`, `year to date`, `running total`
    Over(Window),
}

const UNITS: [(&str, Unit); 5] = [
    ("day", Unit::Day),
    ("week", Unit::Week),
    ("month", Unit::Month),
    ("quarter", Unit::Quarter),
    ("year", Unit::Year),
];

pub(crate) fn unit_word(unit: Unit) -> &'static str {
    UNITS.iter().find(|(_, one)| *one == unit).map_or("", |(word, _)| word)
}

/// `month`, `months`
pub(crate) fn unit(word: &str) -> Option<Unit> {
    let one = word.strip_suffix('s').unwrap_or(word);
    UNITS.iter().find(|(word, _)| *word == one).map(|(_, unit)| *unit)
}

fn earlier_words(earlier: Earlier) -> String {
    match earlier {
        Earlier::Ago { n: 1, unit } => format!("last {}", unit_word(unit)),
        Earlier::Ago { n, unit } => format!("{n} {}s ago", unit_word(unit)),
        Earlier::Previous => "previous period".into(),
    }
}

fn count(word: &str) -> Option<i32> {
    word.parse().ok().filter(|n| (1..=10_000).contains(n))
}

fn read_earlier(words: &[&str]) -> Option<Earlier> {
    match words {
        ["last", one] => {
            let ago = |unit| Earlier::Ago { n: 1, unit };
            unit(one).filter(|_| !one.ends_with('s')).map(ago)
        }
        [n, units, "ago"] => Some(Earlier::Ago { n: count(n)?, unit: unit(units)? }),
        ["previous", "period"] => Some(Earlier::Previous),
        _ => None,
    }
}

impl How {
    /// The words in lower case, one space between them.
    pub(crate) fn read(text: &str) -> Option<How> {
        let words: Vec<&str> = text.split(' ').collect();
        if let Some(earlier) = read_earlier(&words) {
            return Some(How::At(earlier));
        }
        match words.as_slice() {
            ["change" | "difference", "from", rest @ ..] => read_earlier(rest).map(How::Change),
            ["growth", "from", rest @ ..] => read_earlier(rest).map(How::Growth),
            ["share", "of", "total"] => Some(How::Share),
            ["running", "total"] => Some(How::Over(Window::AllToDate)),
            [one, "to", "date"] => Some(How::Over(Window::ToDate { unit: unit(one)? })),
            ["last", n, units] => {
                Some(How::Over(Window::Last { n: count(n)?, unit: unit(units)? }))
            }
            _ => None,
        }
    }

    pub fn words(self) -> String {
        match self {
            How::At(earlier) => earlier_words(earlier),
            How::Change(earlier) => format!("change from {}", earlier_words(earlier)),
            How::Growth(earlier) => format!("growth from {}", earlier_words(earlier)),
            How::Share => "share of total".into(),
            How::Over(Window::AllToDate) => "running total".into(),
            How::Over(Window::ToDate { unit }) => format!("{} to date", unit_word(unit)),
            How::Over(Window::Last { n, unit }) => {
                format!("last {n} {}{}", unit_word(unit), if n == 1 { "" } else { "s" })
            }
        }
    }

    pub fn formula(self, x: Expr) -> Expr {
        let two = |op, a: Expr, b: Expr| Expr::Two(op, Box::new(a), Box::new(b));
        let at = |earlier| Expr::At(Box::new(x.clone()), earlier);
        match self {
            How::At(earlier) => at(earlier),
            How::Change(earlier) => two(Op::Sub, x.clone(), at(earlier)),
            // Not `x / earlier - 1`: a shop that sold nothing this year would be blank there, and it is down by 100%.
            How::Growth(earlier) => two(Op::Div, two(Op::Sub, x.clone(), at(earlier)), at(earlier)),
            How::Share => Expr::ShareOf(Box::new(x), Whole::Total),
            How::Over(window) => Expr::Over(Box::new(x), window),
        }
    }

    /// Whether it says how a number moved, and not what it is.
    pub(crate) fn is_change(self) -> bool {
        matches!(self, How::Change(_) | How::Growth(_))
    }

    /// How its numbers are shown, when those of the metric are shown as `format`.
    pub(crate) fn format(self, format: Option<Format>) -> Option<Format> {
        match self {
            How::Growth(_) | How::Share => Some(Format { kind: Shown::Percent, places: None }),
            _ => format,
        }
    }

    /// More of a share is neither good nor bad by itself.
    pub(crate) fn good(self, good: Option<Good>) -> Option<Good> {
        if self == How::Share { None } else { good }
    }
}

/// `Revenue (average per Customer)`: the metric is worked out for each value of a field, and this is one number of all
/// of those.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Per {
    pub take: Take,
    pub field: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Take {
    Average,
    Median,
    Largest,
    Smallest,
}

impl Take {
    pub(crate) const ALL: [Take; 4] = [Take::Average, Take::Median, Take::Largest, Take::Smallest];

    /// The words before the field.
    pub(crate) fn words(self) -> &'static str {
        match self {
            Take::Average => "average per",
            Take::Median => "median per",
            Take::Largest => "largest per",
            Take::Smallest => "smallest per",
        }
    }

    pub(crate) fn formula(self, x: Expr, field: FieldName) -> Expr {
        let what = match self {
            Take::Average => Aggregate::Average,
            Take::Median => Aggregate::Median,
            Take::Largest => Aggregate::Max,
            Take::Smallest => Aggregate::Min,
        };
        Expr::Aggregate { what, of: Box::new(x), part: None, by: vec![field], filter: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_read_back() {
        for text in [
            "last year",
            "3 months ago",
            "previous period",
            "change from last year",
            "growth from 2 quarters ago",
            "share of total",
            "last 28 days",
            "last 1 week",
            "year to date",
            "running total",
        ] {
            assert_eq!(How::read(text).map(How::words).as_deref(), Some(text));
        }
        for text in ["last years", "0 days ago", "last", "change", "total", "last -1 days"] {
            assert_eq!(How::read(text), None, "{text}");
        }
    }
}
