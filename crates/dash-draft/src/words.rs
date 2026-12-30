//! Titles, and other words that the rules write. None of them has a number or says what happened, since a filter
//! could make that wrong.

use std::collections::BTreeSet;

use dash_model::is_id;

use crate::shape::{Along, Group, Metric};

/// As it stands inside a sentence: `Average order` becomes `average order`, and `IT cost` stays.
pub fn spoken(name: &str) -> String {
    let mut letters = name.chars();
    match (letters.next(), letters.next()) {
        (Some(first), Some(second)) if first.is_uppercase() && second.is_uppercase() => name.into(),
        (Some(first), _) => first.to_lowercase().chain(name.chars().skip(1)).collect(),
        _ => String::new(),
    }
}

/// With a capital at the start, except for a word such as `kWh`.
pub fn sentence(words: &str) -> String {
    let first = words.split(' ').next().unwrap_or_default();
    if first.chars().skip(1).any(char::is_uppercase) {
        return words.into();
    }
    let mut letters = words.chars();
    letters.next().map_or(String::new(), |one| one.to_uppercase().chain(letters).collect())
}

fn list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [all @ .., last] => format!("{} and {last}", all.join(", ")),
    }
}

/// The most letters that fit over a chart of half the page.
const LONGEST: usize = 60;

/// `Revenue and cost by month and shop`.
pub fn title(chart: &str, metrics: &[Metric], groups: &[Group]) -> String {
    let labels = || -> Vec<String> {
        let all = metrics.iter().enumerate();
        all.map(|(n, one)| if n == 0 { one.label.clone() } else { spoken(&one.label) }).collect()
    };
    let subject = match (chart, metrics) {
        ("target", [value, target, ..]) => {
            format!("{} against {}", value.label, spoken(&target.label))
        }
        ("number", [value, ..]) => value.label.clone(),
        _ => list(&labels()),
    };
    if let ("scatter" | "bubbles", [dot, ..]) = (chart, groups) {
        return format!("{subject} of each {}", dot.name);
    }
    let names: Vec<String> = groups.iter().map(|group| group.name.clone()).collect();
    let by = if names.is_empty() { String::new() } else { format!(" by {}", list(&names)) };
    let full = format!("{subject}{by}");
    let long = full.chars().count() > LONGEST && metrics.len() > 2;
    if long && matches!(chart, "table" | "cross-tab") {
        return format!("All numbers{by}");
    }
    if long {
        return format!("{}, {} and others{by}", metrics[0].label, spoken(&metrics[1].label));
    }
    full
}

/// The question itself as a title, where the names of its numbers would make a list that nobody reads. It has to say by
/// what they are divided, but for time, which its axis says, and nothing that can become wrong.
pub fn from_question(
    asks: &str,
    metrics: &[Metric],
    groups: &[Group],
    made: &str,
) -> Option<String> {
    let is_list = metrics.len() > 2 || metrics.len() == 2 && made.chars().count() > 40;
    let asks = asks.trim();
    let names = |word: &str| shares_a_word(asks, word);
    let fits = is_list
        && !groups.is_empty()
        && groups.iter().all(|group| group.along == Along::Time || names(&group.name))
        && (metrics.iter().any(|one| names(&one.label))
            || groups.iter().any(|one| names(&one.name)))
        && wrong_in(asks, &[]).is_none();
    fits.then(|| sentence(asks))
}

/// Whether two texts have a word in common that means something: `Ewes to go` and `Has to go`.
pub fn shares_a_word(one: &str, other: &str) -> bool {
    const SMALL: &[&str] = &[
        "a", "an", "and", "are", "as", "at", "by", "for", "from", "has", "have", "in", "is", "it",
        "not", "of", "on", "or", "that", "the", "to", "with",
    ];
    let one = one.to_lowercase();
    let own: Vec<&str> = one.split(|letter: char| !letter.is_alphanumeric()).collect();
    let other = other.to_lowercase();
    other
        .split(|letter: char| !letter.is_alphanumeric())
        .filter(|word| !word.is_empty() && !SMALL.contains(word))
        // A longer word can be part of one: `night` in `nights`.
        .any(|word| own.contains(&word) || word.chars().count() > 2 && one.contains(word))
}

/// The words of a sentence without its fixed dates, such as `12 May 2026`: the day on which something began stays.
pub fn without_dates(text: &str) -> String {
    const MONTHS: &[&str] =
        &["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    let words: Vec<&str> = text.split_whitespace().collect();
    // `may` is a month only with a capital.
    let month = |at: usize| {
        words.get(at).is_some_and(|word| {
            word.starts_with(char::is_uppercase)
                && word.get(..3).is_some_and(|own| MONTHS.contains(&own.to_lowercase().as_str()))
        })
    };
    let year = |word: &str| {
        let digits = word.trim_matches(|one: char| !one.is_alphanumeric());
        digits.len() == 4 && digits.bytes().all(|one| one.is_ascii_digit())
    };
    let is_date = |at: usize| {
        let near = month(at + 1) || at > 0 && month(at - 1);
        near || year(words[at]) && at > 1 && month(at - 2)
    };
    let all = words.iter().enumerate().filter(|(at, _)| !is_date(*at)).map(|(_, word)| *word);
    all.collect::<Vec<_>>().join(" ")
}

/// The whole numbers in a text, as they are written.
pub fn numbers(text: &str) -> BTreeSet<String> {
    let all = text.split(|letter: char| !letter.is_ascii_digit());
    all.filter(|one| !one.is_empty()).map(String::from).collect()
}

/// What is wrong with a title that somebody wrote, in words that they can act on. `theirs` are the texts that a number
/// in it may come from: the question, its metrics and its conditions.
pub fn wrong_in(title: &str, theirs: &[String]) -> Option<String> {
    let known: BTreeSet<String> = theirs.iter().flat_map(|text| numbers(text)).collect();
    // `last 12 weeks` is a period, and stays true.
    let period = |number: &str| {
        title.split_once(number).is_some_and(|(_, rest)| {
            let units = ["hour", "day", "week", "month", "quarter", "year"];
            units.iter().any(|unit| rest.trim_start().starts_with(unit))
        })
    };
    let bad = |number: &&String| !known.contains(*number) && !period(number);
    if let Some(number) = numbers(title).iter().find(bad) {
        return Some(format!(
            "The title “{title}” has the number {number}, which a filter or new data can make wrong. Leave it out."
        ));
    }
    let long = title.chars().count();
    (long > LONGEST).then(|| {
        format!("The title “{title}” has {long} letters, and {LONGEST} fit. Say it in fewer words.")
    })
}

/// A name for a file, from a title. Made different from those that are taken.
pub fn id(title: &str, taken: &mut BTreeSet<String>) -> String {
    let lower = title.to_lowercase();
    let words = lower.split(|letter: char| !letter.is_ascii_alphanumeric());
    let mut name = words.filter(|word| !word.is_empty()).collect::<Vec<_>>().join("-");
    name.truncate(48);
    let name = name.trim_end_matches('-');
    let name = if is_id(name) { name.to_string() } else { format!("part-{name}") };
    let name = name.trim_end_matches('-').to_string();
    let mut one = name.clone();
    for n in 2.. {
        if taken.insert(one.clone()) {
            break;
        }
        one = format!("{name}-{n}");
    }
    one
}
