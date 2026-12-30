//! Which columns look like they are about people. It goes by names and by what the values look like, so it can miss one
//! and it can be wrong. It only ever points something out.

use canvas_metrics::{ColumnData, RawValues, Values};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Personal {
    Email,
    Phone,
    Address,
    Birthday,
    /// The number of a passport, an account, a card and the like.
    Number,
    /// Somebody's pay, health or belief.
    Private,
    Name,
    /// A number or a code that stands for one person, such as a customer.
    Person,
    /// Long texts, which can say anything about anybody.
    FreeText,
}

impl Personal {
    /// What it looks like, to stand after the name of the column.
    pub fn says(self) -> &'static str {
        match self {
            Personal::Email => "email addresses",
            Personal::Phone => "phone numbers",
            Personal::Address => "addresses",
            Personal::Birthday => "dates of birth",
            Personal::Number => "personal numbers",
            Personal::Private => "private details",
            Personal::Name => "names of people",
            Personal::Person => "codes of people",
            Personal::FreeText => "free text, which can name people",
        }
    }
}

/// How many different texts of a column are looked at.
const LOOKED_AT: usize = 500;

/// `CustomerEmail`, `customer_email` and `Customer email` are the same two words.
fn words(name: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![String::new()];
    let mut was_lower = false;
    for letter in name.chars() {
        if !letter.is_alphanumeric() || (letter.is_uppercase() && was_lower) {
            out.push(String::new());
        }
        if letter.is_alphanumeric() {
            let last = out.len() - 1;
            out[last].extend(letter.to_lowercase());
        }
        was_lower = letter.is_lowercase() || letter.is_numeric();
    }
    out.retain(|word| !word.is_empty());
    out
}

const PEOPLE: [&str; 26] = [
    "customer",
    "client",
    "person",
    "people",
    "patient",
    "employee",
    "staff",
    "member",
    "user",
    "contact",
    "guest",
    "student",
    "applicant",
    "candidate",
    "driver",
    "owner",
    "tenant",
    "buyer",
    "subscriber",
    "visitor",
    "passenger",
    "colleague",
    "manager",
    "assignee",
    "donor",
    "worker",
];
/// Words that make a number out of people: customers per shop are no customer.
const AMOUNTS: [&str; 14] = [
    "count",
    "number of",
    "total",
    "share",
    "rate",
    "average",
    "avg",
    "sum",
    "new",
    "score",
    "segment",
    "type",
    "group",
    "kind",
];

fn is_person(word: &str) -> bool {
    PEOPLE.iter().any(|one| {
        word == *one
            || word.strip_suffix('s') == Some(one)
            || (*one == "person" && word == "persons")
    })
}

fn by_name(table: &str, name: &str, is_text: bool) -> Option<Personal> {
    let own = words(name);
    let all = own.join(" ");
    let has = |list: &[&str]| {
        list.iter().any(|one| {
            if one.contains(' ') { all.contains(one) } else { own.iter().any(|word| word == one) }
        })
    };
    if has(&["email", "emails", "mail", "e mail"]) && is_text {
        return Some(Personal::Email);
    }
    if has(&["phone", "telephone", "mobile", "cellphone", "phone number"]) {
        return Some(Personal::Phone);
    }
    if has(&["birthday", "birthdate", "dob", "born", "birth"]) {
        return Some(Personal::Birthday);
    }
    if has(&["ssn", "passport", "iban", "social security", "national id", "tax id", "card number"])
        || has(&["account number", "license number", "licence number", "driver license"])
    {
        return Some(Personal::Number);
    }
    if has(&["salary", "wage", "diagnosis", "religion", "ethnicity", "gender", "disability"]) {
        return Some(Personal::Private);
    }
    if is_text && has(&["street", "address", "postcode", "zip", "postal code", "ip address"]) {
        return Some(Personal::Address);
    }
    let names = ["first name", "last name", "full name", "surname", "firstname", "lastname"];
    if is_text && has(&names) {
        return Some(Personal::Name);
    }
    let table = words(table);
    let of_people = table.iter().any(|word| is_person(word));
    let person = own.iter().any(|word| is_person(word));
    if is_text && own.iter().any(|word| word == "name") && (person || (of_people && own.len() == 1))
    {
        return Some(Personal::Name);
    }
    let is_id = has(&["id", "no", "nr", "code", "key", "number"]);
    if person && !has(&AMOUNTS) && (is_text || is_id) {
        return Some(Personal::Person);
    }
    if of_people && own.len() == 1 && is_id {
        return Some(Personal::Person);
    }
    None
}

fn is_email(text: &str) -> bool {
    let Some((name, host)) = text.trim().split_once('@') else { return false };
    !name.is_empty()
        && !text.trim().contains(char::is_whitespace)
        && host.split_once('.').is_some_and(|(a, b)| !a.is_empty() && !b.is_empty())
}

/// Enough digits, and nothing but digits and what stands between them in a phone number.
fn is_phone(text: &str) -> bool {
    let text = text.trim();
    let digits = text.chars().filter(char::is_ascii_digit).count();
    let only = text.chars().all(|c| c.is_ascii_digit() || " +-().".contains(c));
    let parted = text.starts_with('+') || text.contains([' ', '-', '(']);
    // 2026-06-30 has eight.
    only && parted && (9..=15).contains(&digits)
}

fn by_values(texts: &[&str]) -> Option<Personal> {
    let filled: Vec<&&str> = texts.iter().filter(|text| !text.trim().is_empty()).collect();
    if filled.is_empty() {
        return None;
    }
    let most = |test: &dyn Fn(&str) -> bool| {
        filled.iter().filter(|text| test(text)).count() * 2 > filled.len()
    };
    if most(&is_email) {
        return Some(Personal::Email);
    }
    if most(&is_phone) {
        return Some(Personal::Phone);
    }
    let long = |text: &str| text.chars().count() > 60 && text.split_whitespace().count() > 8;
    most(&long).then_some(Personal::FreeText)
}

/// What a column looks like, if it looks personal.
pub fn personal(table: &str, column: &ColumnData) -> Option<Personal> {
    let texts: Vec<&str> = match &column.values {
        Values::Raw(raw) => match &raw.values {
            RawValues::Text(_, words) => words.iter().take(LOOKED_AT).map(|word| &**word).collect(),
            _ => Vec::new(),
        },
        Values::Json(all) => {
            all.iter().filter_map(|value| value.as_str()).take(LOOKED_AT).collect()
        }
    };
    let is_text = column.kind == canvas_metrics::Kind::Text;
    let of_values = if is_text { by_values(&texts) } else { None };
    // What the values say is surer than a name.
    of_values.or_else(|| by_name(table, &column.name, is_text))
}

#[cfg(test)]
mod tests {
    use super::*;
    use canvas_metrics::Kind;
    use serde_json::json;

    fn text(table: &str, name: &str, values: &[&str]) -> Option<Personal> {
        let values = Values::Json(values.iter().map(|v| json!(v)).collect());
        personal(table, &ColumnData { name: name.into(), kind: Kind::Text, places: None, values })
    }
    fn number(table: &str, name: &str) -> Option<Personal> {
        let values = Values::Json(vec![json!(1)]);
        personal(table, &ColumnData { name: name.into(), kind: Kind::Number, places: None, values })
    }

    #[test]
    fn what_looks_personal() {
        for (table, name, value, found) in [
            ("Orders", "CustomerEmail", "", Some(Personal::Email)),
            ("Orders", "Reach them at", "dana@shop.example", Some(Personal::Email)),
            ("Orders", "Reach them at", "+1 (555) 010-4477", Some(Personal::Phone)),
            ("Customers", "Name", "Dana Reed", Some(Personal::Name)),
            ("Orders", "customer_name", "Dana Reed", Some(Personal::Name)),
            ("Orders", "Customer", "C-1044", Some(Personal::Person)),
            ("Employees", "ID", "E7", Some(Personal::Person)),
            ("Customers", "Last name", "Reed", Some(Personal::Name)),
            ("Shops", "Name", "Old Mill", None),
            ("Shops", "Shop", "Old Mill", None),
            ("Products", "Product name", "Vase", None),
            ("Customers", "Segment", "Regular", None),
            ("Orders", "Customer type", "Regular", None),
            ("Sales", "Day", "2026-06-30", None),
            ("Sales", "Period", "2026-06-30 2026-07-01", None),
        ] {
            assert_eq!(text(table, name, &[value]), found, "{table}[{name}]");
        }
        let long =
            "They came back on Monday and asked whether the blue vase could be sent to a sister.";
        assert_eq!(text("Orders", "Remarks", &[long]), Some(Personal::FreeText));
    }

    #[test]
    fn numbers_about_people_are_no_people() {
        assert_eq!(number("Sales", "Customers"), None);
        assert_eq!(number("Sales", "Customer count"), None);
        assert_eq!(number("Orders", "Customer ID"), Some(Personal::Person));
        assert_eq!(number("Staff", "Salary"), Some(Personal::Private));
        assert_eq!(number("Shops", "ID"), None);
    }
}
