//! What makes numbers from a file wrong without a word: rows that are there twice, totals between the rows, one name in
//! two spellings, a day on which everything is 0, and a number far beyond all others. `read_data` says them, since
//! somebody who sees only a few values of each column does not find them. None of it is certain, so each is a sentence to
//! look into, and the rows stay as they are.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};

use canvas_model::canvas_metrics::{ColumnData, Kind, RawValues, TableData, Values, write_day};

/// How many examples stand in one sentence.
const SOME: usize = 4;
/// A column with more different texts than this holds names of single things, or notes.
const TEXTS: usize = 5000;
/// A number this many times the next one is worth a look.
const FAR: f64 = 3.0;

/// Words that a line with a total begins with.
const TOTALS: &[&str] =
    &["total", "subtotal", "sub-total", "sum", "average", "mean", "out of", "maximum"];

struct Column<'a> {
    name: &'a str,
    kind: Kind,
    values: &'a RawValues,
    blank: &'a [bool],
}

impl Column<'_> {
    fn filled(&self, row: usize) -> bool {
        !self.blank.get(row).copied().unwrap_or(false)
    }

    fn number(&self, row: usize) -> Option<f64> {
        match self.values {
            RawValues::F64(all) => {
                all.get(row).copied().filter(|n| self.filled(row) && !n.is_nan())
            }
            _ => None,
        }
    }

    fn text(&self, row: usize) -> Option<&str> {
        match self.values {
            RawValues::Text(codes, words) => words
                .get(*codes.get(row)? as usize)
                .map(|word| &**word)
                .filter(|_| self.filled(row)),
            _ => None,
        }
    }

    fn hash(&self, row: usize, into: &mut DefaultHasher) {
        self.filled(row).hash(into);
        if !self.filled(row) {
            return;
        }
        match self.values {
            RawValues::F64(all) => all[row].to_bits().hash(into),
            RawValues::I64(all) => all[row].hash(into),
            RawValues::I32(all) => all[row].hash(into),
            RawValues::Bool(all) => all[row].hash(into),
            RawValues::Text(..) => self.text(row).hash(into),
        }
    }
}

/// Every trap of a table, each as one sentence.
pub fn of(table: &TableData) -> Vec<String> {
    let read = |column: &ColumnData| -> usize {
        match &column.values {
            Values::Json(all) => all.len(),
            Values::Raw(raw) => crate::data::length_of(&raw.values),
        }
    };
    let rows = table.columns.first().map_or(0, read);
    let columns: Vec<Column> = table
        .columns
        .iter()
        .filter_map(|column| match &column.values {
            Values::Raw(raw) => Some(Column {
                name: &column.name,
                kind: column.kind,
                values: &raw.values,
                blank: &raw.blank,
            }),
            Values::Json(_) => None,
        })
        .collect();
    let mut out = Vec::new();
    // With an errored column left out, two rows could only seem the same.
    if columns.len() == table.columns.len() {
        out.extend(twice(&columns, rows));
    }
    let totals = totals(&columns, rows, &mut out);
    for column in &columns {
        out.extend(spellings(column));
        out.extend(short_codes(column));
        out.extend(marks(column));
    }
    out.extend(once(&columns, times));
    out.extend(once(&columns, |column| units(column, rows, &totals)));
    for column in columns.iter().filter(|column| units(column, rows, &totals).is_none()) {
        out.extend(far(column, rows, &totals));
    }
    let all: Vec<usize> = (0..rows).collect();
    let days = nothing(&columns, &all, "");
    // One of two meters can stand still while the other goes on.
    if days.is_empty() {
        out.extend(
            kinds(&columns).into_iter().flat_map(|(name, rows)| nothing(&columns, &rows, &name)),
        );
    }
    out.extend(days);
    out.extend(columns.iter().filter_map(gap));
    out
}

fn list(all: &[String]) -> String {
    let more = all.len().saturating_sub(SOME);
    let some = all[..all.len().min(SOME)].join(", ");
    if more == 0 { some } else { format!("{some} and {more} more") }
}

/// The lines of the file are not known here, so the rows are counted below the header, from 1.
fn twice(columns: &[Column], rows: usize) -> Option<String> {
    // Rows of one or two columns are often the same with good reason, such as a sale of one coffee.
    if columns.len() < 3 {
        return None;
    }
    let mut seen = HashSet::with_capacity(rows);
    let mut again = Vec::new();
    for row in 0..rows {
        let mut hash = DefaultHasher::new();
        columns.iter().for_each(|column| column.hash(row, &mut hash));
        if !seen.insert(hash.finish()) && columns.iter().any(|column| column.filled(row)) {
            again.push(format!("row {}", row + 1));
        }
    }
    // Where many are the same, that is how the file is.
    if again.is_empty() || again.len() * 10 > rows {
        return None;
    }
    Some(format!(
        "{} the same as an earlier row in every column: {}. Leave them out if they were put in twice.",
        if again.len() == 1 { "One row is".into() } else { format!("{} rows are", again.len()) },
        list(&again)
    ))
}

/// Which rows look like totals, and a sentence for each column that names them.
fn totals(columns: &[Column], rows: usize, out: &mut Vec<String>) -> HashSet<usize> {
    let mut all = HashSet::new();
    for column in columns {
        let RawValues::Text(_, words) = column.values else { continue };
        let is_total = |text: &str| {
            let text = text.trim().to_lowercase();
            let starts = |word: &&str| {
                text.strip_prefix(*word)
                    .is_some_and(|rest| !rest.starts_with(|one: char| one.is_alphanumeric()))
            };
            TOTALS.iter().any(starts) || text.ends_with(" total") || text.ends_with(" average")
        };
        if !words.iter().any(|word| is_total(word)) {
            continue;
        }
        let found: Vec<usize> =
            (0..rows).filter(|&row| column.text(row).is_some_and(is_total)).collect();
        // A column of such words, such as the kind of a figure, is no trap.
        if found.is_empty() || found.len() * 4 > rows {
            continue;
        }
        let mut names: Vec<String> = Vec::new();
        for name in found.iter().filter_map(|&row| column.text(row)) {
            let name = format!("“{}”", name.trim());
            if !names.contains(&name) {
                names.push(name);
            }
        }
        out.push(format!(
            "{} in {} look{} like totals between the rows, and would be counted as well: {}.",
            if found.len() == 1 { "One row".into() } else { format!("{} rows", found.len()) },
            column.name,
            if found.len() == 1 { "s" } else { "" },
            list(&names)
        ));
        all.extend(found);
    }
    all
}

/// Names that differ only by capitals, spaces and signs.
fn spellings(column: &Column) -> Option<String> {
    let RawValues::Text(codes, words) = column.values else { return None };
    let used: HashSet<u32> = codes
        .iter()
        .enumerate()
        .filter(|(row, _)| column.filled(*row))
        .map(|(_, code)| *code)
        .collect();
    if used.len() > TEXTS {
        return None;
    }
    let mut same: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for word in used.iter().filter_map(|code| words.get(*code as usize)) {
        let plain: String =
            word.chars().filter(|one| one.is_alphanumeric()).flat_map(char::to_lowercase).collect();
        // `1.5` and `15` are not one name.
        if plain.chars().any(char::is_alphabetic) {
            same.entry(plain).or_default().push(format!("“{}”", &**word));
        }
    }
    let groups: Vec<String> = same
        .into_values()
        .filter(|all| all.len() > 1)
        .map(|mut all| {
            all.sort();
            all.join(" and ")
        })
        .collect();
    (!groups.is_empty()).then(|| {
        format!(
            "{} has names in more than one spelling, which count apart: {}. Short forms are \
             not found here.",
            column.name,
            list(&groups)
        )
    })
}

/// One number far beyond all others, such as 33 of 4 marks, or 99.9999 where nothing was measured. Totals that were found are no surprise.
fn far(column: &Column, rows: usize, totals: &HashSet<usize>) -> Option<String> {
    let numbers = || {
        (0..rows)
            .filter(|row| !totals.contains(row))
            .filter_map(|row| Some((row, column.number(row)?)))
    };
    if numbers().count() < 20 {
        return None;
    }
    let (row, most) = numbers().max_by(|one, two| one.1.total_cmp(&two.1))?;
    let next = numbers().filter(|(_, n)| *n < most).map(|(_, n)| n).max_by(f64::total_cmp)?;
    let times = numbers().filter(|(_, n)| *n == most).count();
    // Many of them are no slip, but how the numbers are.
    (next > 0.0 && times * 20 <= numbers().count() && most >= FAR * next).then(|| {
        let place = if times == 1 { format!("row {}", row + 1) } else { format!("{times} rows") };
        format!(
            "{} has {most} in {place}, and the next largest is {next}. Find out if it is right, or a code for no value, \
             before it goes into a sum.",
            column.name
        )
    })
}

/// What is wrong with a column, and with which others too: a file with a column for each week has it in all of them.
fn once(columns: &[Column], trap: impl Fn(&Column) -> Option<String>) -> Option<String> {
    let mut found = columns.iter().filter_map(|column| Some((column.name, trap(column)?)));
    let (_, mut says) = found.next()?;
    let others: Vec<String> = found.map(|(name, _)| name.into()).collect();
    if !others.is_empty() {
        says += &format!(" The same goes for {}.", list(&others));
    }
    Some(says)
}

/// Codes that lost the zeros in front, as a sheet does to them: `296` among `0254` and `0303`.
fn short_codes(column: &Column) -> Option<String> {
    let RawValues::Text(codes, words) = column.values else { return None };
    let used: BTreeSet<u32> = codes
        .iter()
        .enumerate()
        .filter(|(row, _)| column.filled(*row))
        .map(|(_, one)| *one)
        .collect();
    let all: Vec<&str> =
        used.iter().filter_map(|one| Some(words.get(*one as usize)?.trim())).collect();
    let digits = |word: &&str| !word.is_empty() && word.bytes().all(|one| one.is_ascii_digit());
    let own: Vec<&str> = all.iter().copied().filter(digits).collect();
    let long = own.iter().map(|word| word.len()).max()?;
    let whole = own.iter().filter(|word| word.len() == long).count();
    let short: Vec<String> =
        own.iter().filter(|word| word.len() < long).map(|word| format!("“{word}”")).collect();
    let has_zeros = own.iter().any(|word| word.len() == long && word.starts_with('0'));
    // Some of the long ones begin with a zero. Then most are long, or many of the short ones are there with their zeros too.
    let there: HashSet<&str> = own.iter().copied().collect();
    let both =
        own.iter().filter(|word| word.len() < long && there.contains(&*format!("{word:0>long$}")));
    let both = both.count();
    let is_code = own.len() >= 10
        && own.len() * 10 >= all.len() * 9
        && (whole * 5 >= own.len() * 4 || both * 4 >= short.len());
    (is_code && has_zeros && !short.is_empty()).then(|| {
        format!(
            "{} has codes of {long} digits, and {} shorter: {}. They may have lost the zeros in front, and then count \
             apart and match nothing in another table.",
            column.name,
            if short.len() == 1 { "one is".into() } else { format!("{} are", short.len()) },
            list(&short)
        )
    })
}

/// Marks such as `4/10`, which are text and cannot be added up.
fn marks(column: &Column) -> Option<String> {
    let RawValues::Text(codes, words) = column.values else { return None };
    let used: BTreeSet<u32> = codes
        .iter()
        .enumerate()
        .filter(|(row, _)| column.filled(*row))
        .map(|(_, one)| *one)
        .collect();
    let read = |one: &u32| {
        let (mark, of) = words.get(*one as usize)?.split_once('/')?;
        mark.trim().parse::<f64>().ok()?;
        of.trim().parse::<u32>().ok()
    };
    let most: Vec<Option<u32>> = used.iter().map(read).collect();
    let of = (*most.first()?)?;
    (most.len() > 1 && of > 1 && most.iter().all(|one| *one == Some(of))).then(|| {
        format!(
            "{0} holds marks out of {of} as text. A field of the model makes numbers of them: \
             `Table[Mark] = IF(Table[{0}] = \"{1}\", …, …)` with one `IF` inside the other for each mark.",
            column.name,
            words[*used.iter().next().expect("there is one") as usize].trim()
        )
    })
}

/// Clock times in two forms: `1901` among `19:01`. The metrics engine reads only the one with a colon.
fn times(column: &Column) -> Option<String> {
    let RawValues::Text(codes, words) = column.values else { return None };
    let is_clock = |text: &str| {
        text.split_once(':').is_some_and(|(hour, rest)| {
            hour.parse::<u8>().is_ok_and(|hour| hour < 24)
                && rest.get(..2).is_some_and(|two| two.parse::<u8>().is_ok_and(|n| n < 60))
        })
    };
    let is_plain = |text: &str| {
        text.len() == 4
            && text.bytes().all(|one| one.is_ascii_digit())
            && &text[..2] < "24"
            && &text[2..] < "60"
    };
    let (mut clocks, mut plain, mut examples) = (0, 0, Vec::new());
    for (row, code) in codes.iter().enumerate().filter(|(row, _)| column.filled(*row)) {
        let Some(text) = words.get(*code as usize).map(|word| word.trim()) else { continue };
        if is_clock(text) {
            clocks += 1;
        } else if is_plain(text) {
            plain += 1;
            let text = format!("“{text}” in row {}", row + 1);
            examples.push(text);
        }
    }
    (plain > 0 && clocks > plain).then(|| {
        format!(
            "{} has {} without the colon that the others have: {}. `HOUR` and `SECONDS` do not read those, so make a tidy \
             copy with one form.",
            column.name,
            if plain == 1 { "one time".into() } else { format!("{plain} times") },
            list(&examples)
        )
    })
}

/// Numbers in two heaps with nothing between them, one about 1,000 times the other: grams among kilos.
fn units(column: &Column, rows: usize, totals: &HashSet<usize>) -> Option<String> {
    let mut all: Vec<f64> = (0..rows)
        .filter(|row| !totals.contains(row))
        .filter_map(|row| column.number(row).filter(|n| *n > 0.0))
        .collect();
    if all.len() < 20 {
        return None;
    }
    all.sort_by(f64::total_cmp);
    let cut = (1..all.len()).max_by(|a, b| {
        let jump = |at: usize| all[at] / all[at - 1];
        jump(*a).total_cmp(&jump(*b))
    })?;
    let (low, high) = all.split_at(cut);
    let middle = |heap: &[f64]| heap[heap.len() / 2];
    let jump = high[0] / low[low.len() - 1];
    let close = |heap: &[f64]| heap[heap.len() - 1] / heap[0] < jump;
    // Amounts of all sizes, such as payments, have no such hole.
    let factor = middle(high) / middle(low);
    let known = [1000.0, 100.0].iter().any(|one| (one / 2.0..=one * 2.0).contains(&factor));
    (high.len() > 1 && low.len() > 1 && jump >= 20.0 && known && close(low) && close(high)).then(|| {
        let plain = |n: f64| dash_model::plain(n.into());
        format!(
            "{} has {} numbers from {} to {} and {} from {} to {}, with none between. They may be in two units, such as \
             kilos and grams.",
            column.name,
            low.len(),
            plain(low[0]),
            plain(low[low.len() - 1]),
            high.len(),
            plain(high[0]),
            plain(high[high.len() - 1])
        )
    })
}

/// The rows of each value of a column with few of them, such as the two meters of a file.
fn kinds(columns: &[Column]) -> Vec<(String, Vec<usize>)> {
    for column in columns {
        let RawValues::Text(codes, words) = column.values else { continue };
        let mut rows: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
        for (row, code) in codes.iter().enumerate().filter(|(row, _)| column.filled(*row)) {
            rows.entry(*code).or_default().push(row);
            if rows.len() > 12 {
                break;
            }
        }
        if (2..=12).contains(&rows.len()) {
            let name = |code: u32| words.get(code as usize).map_or("", |word| word.trim());
            let all = rows.into_iter();
            return all.map(|(code, own)| (format!(" {} on", name(code)), own)).collect();
        }
    }
    Vec::new()
}

/// Days in order, with those that follow each other as one: `2026-08-03 to 2026-08-21`.
fn spans(days: &[i32]) -> Vec<String> {
    let mut all: Vec<(i32, i32)> = Vec::new();
    for day in days {
        match all.last_mut() {
            Some((_, last)) if *last + 1 == *day => *last = *day,
            _ => all.push((*day, *day)),
        }
    }
    let said = all.into_iter().map(|(from, to)| {
        if from == to {
            write_day(from)
        } else {
            format!("{} to {}", write_day(from), write_day(to))
        }
    });
    said.collect()
}

/// A stretch without any row that is far longer than all others: a diary that nobody kept for two months.
fn gap(column: &Column) -> Option<String> {
    let RawValues::I32(all) = column.values else { return None };
    let days: BTreeSet<i32> = all
        .iter()
        .enumerate()
        .filter(|(row, _)| column.filled(*row))
        .map(|(_, day)| *day)
        .collect();
    if days.len() < 20 {
        return None;
    }
    let mut gaps: Vec<(i32, i32)> =
        days.iter().zip(days.iter().skip(1)).map(|(one, next)| (next - one, *one)).collect();
    gaps.sort_unstable_by(|one, two| two.cmp(one));
    let [(most, from), (next, _), ..] = gaps[..] else { return None };
    (most >= 14 && most >= 2 * next).then(|| {
        format!(
            "{} has no row from {} to {}. The next longest stretch without one is {} days. Find out if nothing happened \
             then, or nobody wrote it down.",
            column.name,
            write_day(from + 1),
            write_day(from + most - 1),
            next - 1
        )
    })
}

/// Days on which a number is 0 in every row, although it hardly ever is on others: a hole in the file, and not a day
/// without sales.
fn nothing(columns: &[Column], rows: &[usize], of: &str) -> Vec<String> {
    let mut out = Vec::new();
    let date = columns.iter().find_map(|column| match column.values {
        RawValues::I32(all) => Some((column, all.to_vec())),
        // A time with its date, in seconds.
        RawValues::I64(all) if column.kind == Kind::DateTime => {
            Some((column, all.iter().map(|one| one.div_euclid(86_400) as i32).collect()))
        }
        _ => None,
    });
    let Some((date, days)) = date else { return out };
    let mut on: HashMap<i32, Vec<usize>> = HashMap::new();
    for row in rows.iter().copied().filter(|row| date.filled(*row)) {
        on.entry(days[row]).or_default().push(row);
    }
    let mut same: Vec<(Vec<i32>, Vec<&str>)> = Vec::new();
    for column in columns.iter().filter(|column| matches!(column.values, RawValues::F64(_))) {
        let zeros = |rows: &Vec<usize>| rows.iter().all(|&row| column.number(row) == Some(0.0));
        let mut empty: Vec<i32> = on
            .iter()
            .filter(|(_, rows)| rows.len() > 1 && zeros(rows))
            .map(|(day, _)| *day)
            .collect();
        let several = on.values().filter(|rows| rows.len() > 1).count();
        // One day on which one of many things is 0 is no surprise.
        let few = if of.is_empty() { 1 } else { 3 };
        if empty.len() < few || several < 5 || empty.len() * 5 > several {
            continue;
        }
        empty.sort_unstable();
        // Columns with the same days are said together.
        match same.iter_mut().find(|(days, _)| *days == empty) {
            Some((_, names)) => names.push(column.name),
            None => same.push((empty, vec![column.name])),
        }
    }
    for (days, names) in same {
        let named = spans(&days);
        out.push(format!(
            "{} {} 0 in every row of{of} {}. Perhaps nobody counted then, and it is no real 0.",
            names.join(", "),
            if names.len() == 1 { "is" } else { "are" },
            list(&named)
        ));
    }
    out
}
