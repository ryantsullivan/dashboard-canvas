//! The color rules of a table, `shade.rules` of its chart: `Margin below 0.2 danger`. The page reads and writes the same
//! lines, in `widgets/src/rules.ts`.

/// Colors of the kit that a rule can name. The other form is `#rrggbb`.
const COLORS: [&str; 4] = ["danger", "warning", "success", "accent"];

struct Word {
    text: String,
    quoted: bool,
}

struct Rule {
    /// All numbers of the table, where there is none.
    column: Option<String>,
    how: String,
    /// A number as it was written, or the name of another column.
    limit: Result<String, String>,
    color: String,
}

fn words(line: &str) -> Option<Vec<Word>> {
    let mut out = Vec::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c.is_whitespace() {
            continue;
        }
        let quoted = c == '"';
        let mut text = String::new();
        if quoted {
            loop {
                match chars.next()? {
                    '"' => break,
                    '\\' => text.push(chars.next()?),
                    c => text.push(c),
                }
            }
        } else {
            text.push(c);
            while let Some(c) = chars.next_if(|c| !c.is_whitespace() && *c != '"') {
                text.push(c);
            }
        }
        out.push(Word { text, quoted });
    }
    Some(out)
}

fn is_color(text: &str) -> bool {
    let hex = |hex: &str| hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit());
    COLORS.contains(&text) || text.strip_prefix('#').is_some_and(hex)
}

/// `-5`, `0.2` or `20%`.
fn is_number(text: &str) -> bool {
    let digits = text.strip_suffix('%').unwrap_or(text);
    let digits = digits.strip_prefix('-').unwrap_or(digits);
    let (whole, part) = digits.split_once('.').unwrap_or((digits, "0"));
    [whole, part].iter().all(|one| !one.is_empty() && one.chars().all(|c| c.is_ascii_digit()))
}

fn read(line: &str) -> Option<Rule> {
    let words = words(line)?;
    let at = words
        .iter()
        .position(|word| !word.quoted && ["below", "above"].contains(&word.text.as_str()))?;
    let (color, limit) = words[at + 1..].split_last()?;
    if limit.is_empty() || color.quoted || !is_color(&color.text) {
        return None;
    }
    let join =
        |some: &[Word]| some.iter().map(|word| word.text.as_str()).collect::<Vec<_>>().join(" ");
    Some(Rule {
        column: (at > 0).then(|| join(&words[..at])),
        how: words[at].text.clone(),
        limit: match limit {
            [one] if !one.quoted && is_number(&one.text) => Ok(one.text.clone()),
            name => Err(join(name)),
        },
        color: color.text.clone(),
    })
}

fn named(name: &str) -> String {
    let starts = name.starts_with(|c: char| c.is_alphabetic() || c == '_');
    let is_plain = name.chars().all(|c| c.is_alphanumeric() || "_./-".contains(c));
    if starts && is_plain && !["below", "above"].contains(&name) {
        return name.to_string();
    }
    format!("\"{}\"", name.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Why a line is no color rule.
pub fn check(line: &str) -> Result<(), String> {
    read(line).map(|_| ()).ok_or_else(|| {
        format!(
            "`{line}` is no color rule. It is a column, `below` or `above`, a number or another column, and `danger`, \
             `warning` or `success`: `Margin below 0.2 danger`, or `Revenue below Target danger`."
        )
    })
}

/// The line with the names that a table shows. `columns` has the numbers of the table: the name of each in the model, the
/// one at its head, and whether it is a percentage.
pub fn for_table(line: &str, columns: &[(String, String, bool)]) -> Result<String, String> {
    check(line)?;
    let rule = read(line).expect("it was just checked");
    let find = |name: &str| {
        let is = |one: &str| one.to_lowercase() == name.to_lowercase();
        let shown = columns.iter().find(|(_, shown, _)| is(shown));
        shown.or_else(|| columns.iter().find(|(own, ..)| is(own)))
    };
    let names = rule.column.iter().chain(rule.limit.as_ref().err());
    if let Some(name) = names.into_iter().find(|name| find(name).is_none()) {
        let all: Vec<_> = columns.iter().map(|(own, ..)| format!("`{own}`")).collect();
        return Err(format!(
            "`{line}` needs `{name}`, which is not in the table. Its numbers are {}.",
            all.join(", ")
        ));
    }
    // 20 for a margin would be 2,000%, and every row would have the color.
    let is_percent = rule.column.as_deref().and_then(find).is_some_and(|(.., percent)| *percent);
    if let Ok(number) = &rule.limit
        && is_percent
        && number.parse::<f64>().is_ok_and(|number| number.abs() > 1.0)
    {
        return Err(format!("`{line}` is about a percentage. Write its limit as `{number}%`."));
    }
    let shown = |name: &str| find(name).map(|(_, shown, _)| shown.clone());
    Ok(renamed(line, shown).unwrap_or_else(|| line.into()))
}

/// The line with new names for its columns, or nothing where it stays as it is.
pub fn renamed(line: &str, new: impl Fn(&str) -> Option<String>) -> Option<String> {
    let mut rule = read(line)?;
    let column = rule.column.as_deref().and_then(&new);
    let limit = rule.limit.as_ref().err().and_then(|name| new(name));
    if column.is_none() && limit.is_none() {
        return None;
    }
    rule.column = column.or(rule.column);
    let limit = match (limit, rule.limit) {
        (Some(name), _) | (None, Err(name)) => named(&name),
        (None, Ok(number)) => number,
    };
    let column = rule.column.map(|name| named(&name) + " ").unwrap_or_default();
    Some(format!("{column}{} {limit} {}", rule.how, rule.color))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rule_is_checked_and_follows_new_names() {
        for good in [
            "below 0 danger",
            "Margin below 20% danger",
            "Average order above \"Order goal\" #aa3311",
            "\"below\" below -1.5 success",
        ] {
            assert_eq!(check(good), Ok(()), "{good}");
        }
        for bad in ["", "Margin 3 danger", "Margin below danger", "below 3 red", "below \"3 danger"]
        {
            assert!(check(bad).is_err(), "{bad}");
        }
        let new = |name: &str| (name == "Revenue").then(|| "Net sales".to_string());
        let after = |line| renamed(line, new);
        assert_eq!(
            after("Revenue below Target danger").as_deref(),
            Some("\"Net sales\" below Target danger")
        );
        assert_eq!(
            after("Cost above Revenue danger").as_deref(),
            Some("Cost above \"Net sales\" danger")
        );
        assert_eq!(
            after("Revenue below 20% danger").as_deref(),
            Some("\"Net sales\" below 20% danger")
        );
        assert_eq!(after("Cost above 3 danger"), None);
    }

    #[test]
    fn a_rule_of_a_draft_is_about_numbers_of_its_table() {
        let one = |own: &str, shown: &str, percent| (own.to_string(), shown.to_string(), percent);
        let columns = [
            one("revenue", "Net sales", false),
            one("target", "Target", false),
            one("margin", "Margin", true),
        ];
        let ready = |line| for_table(line, &columns);
        assert_eq!(
            ready("revenue below target danger").unwrap(),
            "\"Net sales\" below Target danger"
        );
        assert_eq!(
            ready("\"net sales\" above 5 success").unwrap(),
            "\"Net sales\" above 5 success"
        );
        assert_eq!(ready("margin below 20% danger").unwrap(), "Margin below 20% danger");
        assert_eq!(ready("below 0 danger").unwrap(), "below 0 danger");
        assert!(ready("profit below 0 danger").unwrap_err().contains("`profit`, which is not"));
        assert!(ready("margin below 20 danger").unwrap_err().contains("as `20%`"));
        assert!(ready("margin under 20% danger").unwrap_err().contains("no color rule"));
    }
}
