//! What stands in braces within words, asked of the metrics engine.

mod shops;

use dash_sentence::{braces, said};
use serde_json::{Value as Json, json};
use shops::{engine, names};

fn rows(inner: &str) -> (Json, Vec<String>, Option<usize>) {
    let said = said(inner, &names()).unwrap_or_else(|p| panic!("{inner}: {p}"));
    let answer = engine().ask(&said.question).unwrap_or_else(|p| panic!("{inner}: {p}"));
    let mut rows = serde_json::to_value(answer.rows).unwrap();
    for value in rows.as_array_mut().unwrap().iter_mut().flat_map(|row| row.as_array_mut().unwrap())
    {
        if let Some(name) = value.get("name").cloned() {
            *value = name;
        }
        if let Some(number) = value.as_f64() {
            *value = json!(number as i64);
        }
    }
    (rows, said.texts, said.names)
}

#[test]
fn a_number_is_a_metric_or_a_formula() {
    for inner in ["revenue", "Revenue", " revenue + 0 "] {
        assert_eq!(rows(inner), (json!([[550]]), vec![], None), "{inner}");
    }
}

#[test]
fn a_condition_chooses_the_words() {
    let texts = |all: &[&str]| all.iter().map(|one| one.to_string()).collect::<Vec<_>>();
    assert_eq!(
        rows(r#"IF(revenue > 500, "more", "less")"#),
        (json!([[1]]), texts(&["more", "less"]), None)
    );
    let three = r#"IF(revenue < 500, "a (b, c)", IF(revenue = 550, "", "last"))"#;
    assert_eq!(rows(three), (json!([[2]]), texts(&["a (b, c)", "", "last"]), None));
    // Numbers on both sides are a number, as in any formula.
    assert_eq!(rows("IF(revenue > 500, 7, 8)"), (json!([[7]]), vec![], None));
    let mixed = said(r#"IF(revenue > 500, "more", 8)"#, &names()).unwrap_err();
    assert!(mixed.message.contains("have to be texts"), "{mixed}");
}

#[test]
fn a_name_comes_first() {
    assert_eq!(
        rows("HIGHEST(Shops[Shop], revenue)"),
        (json!([["Old Mill", 300], ["Harbor", 230]]), vec![], Some(1))
    );
    assert_eq!(rows("lowest( Shops[Shop] , ROUND(revenue, 2) )").0[0][0], "Station");
    assert_eq!(rows("LOWEST(Shops[Shop], revenue, 2)").0.as_array().unwrap().len(), 3);
    // What has no number comes last instead of lowest.
    let some = rows("LOWEST(Shops[Shop], IF(revenue > 100, revenue), 2)").0;
    assert_eq!(some, json!([["Harbor", 230], ["Old Mill", 300], ["Station", null]]));
    for wrong in ["HIGHEST(revenue)", "LOWEST(Shops[Shop], )", "LOWEST(Shops[Shop], revenue, 9)"] {
        said(wrong, &names()).unwrap_err();
    }
}

#[test]
fn a_formula_is_written_like_its_metric() {
    let format = |inner: &str| said(inner, &names()).unwrap().format;
    let money = names().metric("gap").unwrap().format;
    assert!(money.is_some());
    for inner in ["ABS(gap)", "gap AT LAST YEAR", "MIN(gap BY Shops[Shop])", "revenue - target"] {
        assert_eq!(format(inner), money, "{inner}");
    }
    assert_eq!(format("revenue / target"), None);
}

#[test]
fn words_have_all_their_braces() {
    assert_eq!(braces("a {b} c {d} {").collect::<Vec<_>>(), ["b", "d"]);
}
