//! The values that a filter compares with.

use std::fmt::{self, Display, Formatter};

use canvas_metrics::{Day, Expr, Number, parse_day, write_day};
use serde::{Deserialize, Serialize, Serializer, ser::SerializeMap};
use serde_json::Value as Json;

/// In JSON a value is what an answer of the metrics engine gives, so a pressed bar needs no text: `"North"`, `2026`,
/// `null`, `"2026-06-30"`, or a period with `from`. A month can also be `"2026-06"`, and a text that looks like a date
/// is `{ "text": "2026-06" }`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(try_from = "Json")]
pub enum Value {
    Blank,
    Number(Number),
    Text(String),
    Bool(bool),
    Day(Day),
    /// Held as its first day.
    Month(Day),
}

pub(crate) fn date(text: &str) -> Option<Value> {
    if text.len() == 7 {
        return parse_day(&format!("{text}-01")).map(Value::Month);
    }
    parse_day(text).map(Value::Day)
}

impl Value {
    /// A value that stands without quotes.
    pub(crate) fn bare(text: &str) -> Value {
        // `Number` takes more than people write, such as a dot alone.
        let number = text.ends_with(|c: char| c.is_ascii_digit())
            && text.trim_start_matches('-').starts_with(|c: char| c.is_ascii_digit());
        let of_number = || Number::parse(text).filter(|_| number).map(Value::Number);
        match text.to_lowercase().as_str() {
            "blank" => Value::Blank,
            "true" | "yes" => Value::Bool(true),
            "false" | "no" => Value::Bool(false),
            _ => date(text).or_else(of_number).unwrap_or_else(|| Value::Text(text.into())),
        }
    }

    /// In a formula. A blank has no value there.
    pub(crate) fn expr(&self) -> Option<Expr> {
        Some(match self {
            Value::Blank => return None,
            Value::Number(n) => Expr::Number(*n),
            Value::Text(text) => Expr::Text(text.clone()),
            Value::Bool(yes) => Expr::Bool(*yes),
            Value::Day(day) => Expr::Date(*day),
            Value::Month(day) => Expr::Month(*day),
        })
    }

    pub(crate) fn is_time(&self) -> bool {
        matches!(self, Value::Day(_) | Value::Month(_))
    }
}

/// As it is written in a sentence.
impl Display for Value {
    fn fmt(&self, f: &mut Formatter) -> fmt::Result {
        match self {
            Value::Blank => f.write_str("blank"),
            Value::Number(n) => n.fmt(f),
            Value::Text(text) => write!(f, "\"{}\"", text.replace('"', "\"\"")),
            Value::Bool(yes) => yes.fmt(f),
            Value::Day(day) => f.write_str(&write_day(*day)),
            Value::Month(day) => f.write_str(&write_day(*day)[..7]),
        }
    }
}

impl TryFrom<Json> for Value {
    type Error = String;

    fn try_from(json: Json) -> Result<Value, String> {
        Ok(match json {
            Json::Null => Value::Blank,
            Json::Bool(yes) => Value::Bool(yes),
            Json::Number(n) => Value::Number(
                Number::parse(&n.to_string())
                    .unwrap_or_else(|| Number::from_f64(n.as_f64().unwrap_or_default())),
            ),
            Json::String(text) => date(&text).unwrap_or(Value::Text(text)),
            Json::Object(map) => {
                let text = |key: &str| map.get(key).and_then(Json::as_str);
                let step = text("name").filter(|_| map.contains_key("n"));
                match (text("text").or(step), text("from").and_then(date)) {
                    (Some(text), _) => Value::Text(text.into()),
                    (_, Some(day)) => day,
                    _ if map.contains_key("rest") => {
                        return Err("The rest of a top is no value that can be picked.".into());
                    }
                    _ => return Err("This is no value that can be picked.".into()),
                }
            }
            Json::Array(_) => return Err("A list is no value.".into()),
        })
    }
}

impl Serialize for Value {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Value::Blank => s.serialize_none(),
            Value::Number(n) => match n.to_string().parse::<serde_json::Number>() {
                Ok(n) => n.serialize(s),
                Err(_) => s.serialize_f64(n.to_f64()),
            },
            Value::Text(text) if date(text).is_some() => {
                let mut map = s.serialize_map(Some(1))?;
                map.serialize_entry("text", text)?;
                map.end()
            }
            Value::Text(text) => s.serialize_str(text),
            Value::Bool(yes) => s.serialize_bool(*yes),
            Value::Day(_) | Value::Month(_) => s.collect_str(self),
        }
    }
}
