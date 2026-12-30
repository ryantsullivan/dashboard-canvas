//! Reading and writing.

mod shops;

use canvas_metrics::{Kind, Model};
use dash_sentence::{CHARTS, Code, Names, Part, Sentence, problems, read, text, write};
use serde_json::json;
use shops::{again, names, names_of, reads};

/// Every example of the documentation is written as it reads, and has nothing wrong with it.
#[test]
fn the_documentation_is_right() {
    let guide = include_str!("../../../docs/SENTENCE.md").replace('\r', "");
    let blocks: Vec<&str> = guide
        .split("```sentence\n")
        .skip(1)
        .map(|rest| rest.split("```").next().unwrap())
        .collect();
    let lines: Vec<&str> = blocks.iter().flat_map(|block| block.lines()).collect();
    assert!(lines.len() > 20);
    for line in lines {
        let sentence = reads(line);
        assert_eq!(problems(&sentence, &names()), [], "{line}");
        assert_eq!(text(&sentence, &names()).unwrap(), line);
    }
    for chart in CHARTS {
        assert!(guide.contains(&format!("| `{}`", chart.words())), "{} is not listed", chart.name);
    }
}

#[test]
fn the_same_said_otherwise() {
    for (said, written) in [
        ("show   gap by month", "Show Against target by Month"),
        ("Show the revenue by the shop as horizontal bars.", "Show Revenue by Shop as bars"),
        (
            "Show Revenue as a line for Year = 2026 by Month",
            "Show Revenue by Month as lines for Year 2026",
        ),
        ("Show Revenue, Profit by Shop as a table", "Show Revenue and Profit by Shop as a table"),
        ("Show Revenue, Cost, and Profit", "Show Revenue, Cost and Profit"),
        (
            "Show Revenue for Region is North or South",
            "Show Revenue for Region \"North\" or \"South\"",
        ),
        (
            "Show Revenue for shop Old Mill, year is not 2025",
            "Show Revenue for Shop \"Old Mill\" and Year not 2025",
        ),
        (
            "Show Revenue for Opened between 2020-01-01 and 2021-01-01",
            "Show Revenue for Opened from 2020-01-01 to 2021-01-01",
        ),
        ("Show Revenue by Calendar[Month]", "Show Revenue by Month"),
        ("Show Revenue by Sales[Shop]", "Show Revenue by Sales[Shop]"),
        ("Show {revenue} by Month", "Show Revenue by Month"),
        ("Show { revenue-cost } by Month", "Show {revenue - cost} by Month"),
        ("Show Revenue by Shop (top 3 with the rest)", "Show Revenue by Shop (top 3 and the rest)"),
        ("Show Revenue (difference from last year)", "Show Revenue (change from last year)"),
        // One that is a change by its words does not say it again.
        (
            "Show Revenue and Revenue (as the change, growth from last year) as a number",
            "Show Revenue and Revenue (growth from last year) as a big number",
        ),
        ("Show Revenue and Profit (as the change)", "Show Revenue and Profit (as the change)"),
        (
            "Show Revenue (last year, average per the shop)",
            "Show Revenue (average per Shop, last year)",
        ),
        (
            "Show Revenue for shop with orders more than 1",
            "Show Revenue for Shop with Orders over 1",
        ),
        ("Show Revenue for Year 2026 with a total", "Show Revenue for Year 2026, with a total"),
        ("Show Revenue by Shop as a donut", "Show Revenue by Shop as a doughnut"),
        ("Show Revenue for Month 2026-02-01", "Show Revenue for Month 2026-02"),
        ("Show Revenue for Open late yes", "Show Revenue for Open late true"),
    ] {
        assert_eq!(again(said), written);
        assert_eq!(again(written), written);
    }
}

#[test]
fn words_that_cannot_be_read_say_where() {
    for (said, at, words) in [
        ("", 0, "“Show”, “Filter by” or “Set”"),
        ("Revenue by Month", 0, "“Show”, “Filter by” or “Set”"),
        ("Show", 4, "a metric"),
        ("Show Revenue by", 15, "a field"),
        ("Show Revenue by Month by Shop", 22, "“by” is there twice"),
        ("Show Revenue by Shop (top five)", 26, "a number from 1 to 1000"),
        ("Show Revenue (last week of May)", 14, "cannot stand here"),
        ("Show {revenue -} by Month", 15, "should come"),
        ("Show {revenue by Month", 5, "not closed"),
        ("Show Revenue for Region \"North", 24, "not closed"),
        ("Show Revenue for Region", 23, "a value"),
        ("Show Revenue for Region North.", 24, "in quotes"),
        ("Filter Year", 7, "“by” and a field"),
        ("Filter by Year as a menu by Shop", 25, "“as”, “for” or the end"),
    ] {
        let problem = read(said, &names()).unwrap_err();
        assert!(problem.message.contains(words), "{said}: {problem}");
        assert_eq!(problem.at, Some(at), "{said}: {problem}");
    }
    let long = format!("Show {}", "Revenue, ".repeat(1000));
    assert!(read(&long, &names()).is_err());
}

/// What is not there stays in the sentence as it is, so the rest can still be seen and changed.
#[test]
fn what_is_missing_is_kept_and_named() {
    for (said, code, part, choices) in [
        ("Show Revenu by Month", Code::UnknownMetric, Part::Metric(0), vec!["Revenue"]),
        ("Show Revenue per order by Month", Code::UnknownMetric, Part::Metric(0), vec![]),
        ("Show Revenue by Regoin and Month", Code::UnknownField, Part::Group(0), vec!["Region"]),
        ("Show Revenue by Shops[Size]", Code::UnknownField, Part::Group(0), vec![]),
        ("Show Revenue by Orders", Code::UnknownField, Part::Group(0), vec![]),
        (
            "Show Revenue by Month as a wterfall",
            Code::UnknownChart,
            Part::Chart,
            vec!["a waterfall"],
        ),
        ("Show Revenue for Regoin \"North\"", Code::UnknownField, Part::Filter(0), vec!["Region"]),
        ("Show Revenue for all planets", Code::UnknownField, Part::Filter(0), vec![]),
        ("Filter by Year as a knob", Code::UnknownChart, Part::Chart, vec![]),
    ] {
        let sentence = reads(said);
        let found = problems(&sentence, &names());
        assert_eq!(found.len(), 1, "{said}: {found:?}");
        assert_eq!((found[0].code, found[0].part), (code, Some(part)), "{said}");
        assert_eq!(found[0].choices, choices, "{said}");
        let written = text(&sentence, &names()).unwrap();
        assert_eq!(reads(&written), sentence, "{said}");
        assert!(dash_sentence::draw(&sentence, &names()).is_err());
    }
    // With no tables and no metrics at all, too.
    let nothing = Names::new(&Model::default());
    let said =
        "Show Revenue and Cost by Month and Shop as lines for Region \"North\" and Year 2026";
    assert_eq!(text(&read(said, &nothing).unwrap(), &nothing).unwrap(), said);
}

#[test]
fn what_does_not_fit_is_refused() {
    for (said, words) in [
        ("Show Revenue as lines", "Lines take one field more, such as Month."),
        ("Show Revenue and Cost as lines", "Lines take a field to go by, such as Month."),
        (
            "Show Revenue by Shop as a scatter",
            "A scatter takes two metrics, and there is one metric.",
        ),
        ("Show Revenue and Cost by Shop as a pie", "A pie takes only one metric."),
        (
            "Show Revenue and Cost by Month and Shop as lines",
            "Lines take only one field beside several metrics.",
        ),
        ("Show Revenue by Month as stacked columns", "Stacked columns take one field more."),
        ("Show Orders by Shop as a histogram", "goes by a number"),
        ("Show Orders by Shop (in ranges)", "Shop is no number, so it has no ranges."),
        ("Show Orders by Cost (in ranges of 0)", "a number above 0"),
        ("Show Orders by Cost (in ranges from 9 to 9)", "end above where they begin"),
        ("Show Orders by Cost (in ranges, top 5)", "so they have no top"),
        ("Show Revenue by Shop as a calendar", "goes by days"),
        ("Show Revenue and Revenue", "Revenue is there twice."),
        ("Show Revenue by Shop and Shop", "Shop is there twice."),
        ("Show Revenue by Month (top 5)", "Month is a time."),
        ("Show Revenue by Region (week)", "Region is no date"),
        ("Show Revenue by Shop (top 5 by Weight)", "no metric called “Weight”"),
        ("Show Revenue (largest first) and Cost (smallest first)", "only be in one order"),
        ("Show Revenue for Year \"North\"", "\"North\" is no value of Year."),
        ("Show Revenue for Week 2026-02", "2026-02 is no value of Week."),
        ("Show Revenue for Year over blank", "neither more nor less"),
        ("Show Revenue for Year containing \"2\"", "no text to look into"),
        ("Show Revenue for Opened (month) after 2026-01-01", "Give the days"),
        ("Filter by Shop (top 3) as a menu", "all values"),
        ("Show Revenue (average per Weight)", "no field called “Weight”"),
        ("Show Revenue (average per Scenario)", "not taken together"),
        ("Show Revenue for Shop with Weight over 1", "no metric called “Weight”"),
        ("Show Revenue for Shop with Orders over \"many\"", "Orders is a number"),
        ("Show Revenue for Opened (month) with Orders over 1", "cannot be picked by Orders"),
    ] {
        let found = problems(&reads(said), &names());
        assert!(found.iter().any(|p| p.message.contains(words)), "{said}: {found:?}");
    }
}

/// `Shop` is in three tables, and the links say that it is one thing. `Month` of the targets is that of the calendar.
#[test]
fn names_that_are_in_several_tables() {
    let field = |said: &str| match reads(said) {
        Sentence::Show(show) => show.by[0].field.clone(),
        _ => unreachable!(),
    };
    assert_eq!(field("Show Revenue by shop"), "Shops[Shop]");
    assert_eq!(field("Show Revenue by month"), "Calendar[Month]");
    assert_eq!(field("Show Revenue by date"), "Calendar[Date]");

    // Without a link, or with a column of texts, it is not clear.
    let names = names().with("Visits", &[("Shop", Kind::Text), ("Month", Kind::Text)]);
    let problem = read("Show Revenue by Shop", &names).unwrap_err();
    assert_eq!(problem.code, Code::TwoMeanings);
    assert_eq!(problem.choices, ["Shops[Shop]", "Visits[Shop]"]);
    let full = "Show Revenue by Calendar[Month] and Visits[Shop] as lines";
    assert_eq!(text(&read(full, &names).unwrap(), &names).unwrap(), full);
}

/// Labels can hold any words, those of a sentence too.
#[test]
fn labels_with_the_words_of_a_sentence() {
    let model = format!(
        "{}{}",
        shops::MODEL,
        r#"
sold = SUM(Sales[Revenue]) "Revenue by Month"
said = SUM(Sales[Cost]) "Cost, as ""planned"" (for all shops)"
other = COUNT(Sales) "Revenue"
odd = COUNT(Sales) "gap"
"#
    )
    .replace(r#""Revenue" currency good:up"#, "good:up");
    let names = names_of(&model);
    for sentence in [
        json!({ "show": { "metrics": [{ "metric": "sold" }], "by": [] } }),
        json!({ "show": { "metrics": [{ "metric": "sold" }], "by": [{ "field": "Shops[Shop]" }] } }),
        // “Revenue by Month” would be the other metric.
        json!({ "show": { "metrics": [{ "metric": "other" }], "by": [{ "field": "Calendar[Month]" }] } }),
        json!({ "show": { "metrics": [{ "metric": "cost" }, { "metric": "said" }], "by": [] } }),
        json!({ "show": { "metrics": [{ "metric": "revenue" }, { "metric": "gap" }, { "metric": "odd" }], "by": [] } }),
        json!({ "show": { "metrics": [{ "metric": "gone, by now" }], "by": [{ "field": "a (b) and c" }] } }),
        json!({ "show": { "metrics": [{ "metric": "A \"b\" {c}", "is": "\"}\" & \"\"" .replace('&', "=") }], "by": [] } }),
    ] {
        let sentence: Sentence = serde_json::from_value(sentence).unwrap();
        let written = text(&sentence, &names).unwrap_or_else(|p| panic!("{sentence:?}: {p}"));
        assert_eq!(read(&written, &names).unwrap(), sentence, "{written}");
    }
    let problem = read("Show gap", &names).unwrap_err();
    assert_eq!(
        (problem.code, problem.choices),
        (Code::TwoMeanings, vec!["'gap'".into(), "'odd'".into()])
    );
}

/// A metric that gets another label: the old names read, and the new ones write.
#[test]
fn a_new_label_goes_into_the_sentence() {
    let new = names_of(&shops::MODEL.replace("\"Against target\"", "\"Over or under\""));
    let sentence = reads("Show Against target by Month as bars above and below for all shops");
    let written = text(&sentence, &new).unwrap();
    assert_eq!(written, "Show Over or under by Month as bars above and below for all shops");
    assert_eq!(read(&written, &new).unwrap(), sentence);
}

#[test]
fn the_pieces_are_what_a_toolbar_shows() {
    let said =
        "Show Revenue and Cost by Month as lines, one for each Region, for Year 2026, with a total";
    let pieces = write(&reads(said), &names()).unwrap();
    let parts: Vec<_> = pieces.iter().filter_map(|p| Some((p.part?, p.text.as_str()))).collect();
    assert_eq!(
        parts,
        [
            (Part::Metric(0), "Revenue"),
            (Part::Metric(1), "Cost"),
            (Part::Group(0), "Month"),
            (Part::Chart, "lines"),
            (Part::Each, "Region"),
            (Part::Filter(0), "Year 2026"),
            (Part::Total, "with a total"),
        ]
    );
    assert_eq!(pieces.iter().map(|p| p.text.as_str()).collect::<String>(), said);
}

/// Texts in a field of texts stay texts, whatever they look like.
#[test]
fn values_have_the_kind_of_their_field() {
    let names = names().with("Codes", &[("Code", Kind::Text), ("Size", Kind::Number)]);
    let said = |said: &str| text(&read(said, &names).unwrap(), &names).unwrap();
    assert_eq!(
        said("Show Revenue for Code 007 or 2026-06"),
        "Show Revenue for Code \"007\" or \"2026-06\""
    );
    assert_eq!(
        said("Show Revenue for Code \"blank\" or blank"),
        "Show Revenue for Code \"blank\" or blank"
    );
    assert_eq!(said("Show Revenue for Size -2.50"), "Show Revenue for Size -2.5");
    let sentence = read("Show Revenue for Code \"2026-06\"", &names).unwrap();
    let json = serde_json::to_value(&sentence).unwrap();
    assert_eq!(
        json["show"]["where"],
        json!([{ "field": "Codes[Code]", "is": [{ "text": "2026-06" }] }])
    );
    assert_eq!(serde_json::from_value::<Sentence>(json).unwrap(), sentence);
}

#[test]
fn a_filter_with_a_slip_is_no_filter() {
    for wrong in [
        json!({ "field": "Shops[Shop]", "iss": ["Harbor"] }),
        json!({ "field": "Shops[Shop]" }),
        json!({ "field": "Shops[Shop]", "is": ["Harbor"], "not": ["Harbor"] }),
        json!({ "all": "shops", "is": ["Harbor"] }),
        json!({ "field": "Shops[Shop]", "is": [{ "rest": 3 }] }),
    ] {
        assert!(serde_json::from_value::<dash_sentence::Filter>(wrong.clone()).is_err(), "{wrong}");
    }
}

/// Any sentence that can be put together is written, and reads back as itself.
#[test]
fn whatever_is_written_reads_back() {
    let names = names();
    let mut dice = Dice(20_261_230);
    let (mut with_problems, mut without) = (0, 0);
    for _ in 0..4_000 {
        let sentence = any_sentence(&mut dice);
        let sentence: Sentence = serde_json::from_value(sentence).unwrap();
        let written = text(&sentence, &names).unwrap_or_else(|p| panic!("{sentence:?}: {p}"));
        let read = read(&written, &names).unwrap_or_else(|p| panic!("{written}: {p}"));
        assert_eq!(text(&read, &names).unwrap(), written);
        let json = serde_json::to_value(&read).unwrap();
        assert_eq!(serde_json::from_value::<Sentence>(json).unwrap(), read, "{written}");
        match problems(&read, &names).is_empty() {
            true => without += 1,
            false => with_problems += 1,
        }
    }
    assert!(without > 200 && with_problems > 1000, "{without} and {with_problems}");
}

/// Half a sentence, or one with a letter too many, never stops the page.
#[test]
fn no_text_stops_the_reader() {
    let names = names();
    let whole = "Show {revenue - \"}\"} called \"a \"\" b\" (last 28 days, largest first) and 'x' by Shop (top 5 by Cost \
                 and the rest) as a table, one for each 'Our \u{1F6A2}'[Ship]], for Region not \"North\" or blank and \
                 Opened (month) 2026-01 and all shops, with a total";
    let letters: Vec<char> = whole.chars().collect();
    for i in 0..letters.len() {
        let _ = read(&letters[..i].iter().collect::<String>(), &names);
        let _ = read(&letters[i..].iter().collect::<String>(), &names);
        for more in ['"', '\'', '{', ']', '(', ',', ' ', '\u{130}'] {
            let mut own = letters.clone();
            own.insert(i, more);
            if let Ok(sentence) = read(&own.iter().collect::<String>(), &names)
                && let Ok(written) = text(&sentence, &names)
            {
                assert_eq!(read(&written, &names).unwrap(), sentence);
            }
        }
    }
}

struct Dice(u64);

impl Dice {
    fn below(&mut self, n: u64) -> u64 {
        self.0 =
            self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % n
    }
    fn one<'a, T>(&mut self, all: &'a [T]) -> &'a T {
        &all[self.below(all.len() as u64) as usize]
    }
}

fn any_sentence(dice: &mut Dice) -> serde_json::Value {
    let fields = [
        "Shops[Shop]",
        "Shops[Region]",
        "Shops[Opened]",
        "Calendar[Month]",
        "Calendar[Year]",
        "Sales[Shop]",
        "Shops[Open late]",
        "Calendar[Weekday]",
        "Gone[by now]",
        "lost and found",
    ];
    let metrics = ["revenue", "gap", "orders", "lost", "Lost by us"];
    let values = [
        json!("North"),
        json!("a \"b\""),
        json!(null),
        json!(-2.5),
        json!(2026),
        json!("2026-02"),
        json!("2026-02-14"),
        json!(true),
        json!("for all, or blank"),
        json!(""),
    ];
    let hows = [
        json!("share"),
        json!({ "at": "previous" }),
        json!({ "change": { "ago": { "n": 1, "unit": "year" } } }),
        json!({ "over": { "last": { "n": 28, "unit": "day" } } }),
        json!({ "over": "all_to_date" }),
    ];
    let units = ["week", "month", "quarter", "year"];
    let group = |dice: &mut Dice| {
        let mut group = json!({ "field": dice.one(&fields) });
        match dice.below(6) {
            0 => group["each"] = json!(dice.one(&units)),
            1 => group["last_first"] = json!(true),
            2 => {
                group["top"] = json!({ "count": 1 + dice.below(9), "rest": dice.below(2) == 0, "lowest": dice.below(2) == 0 });
                if dice.below(2) == 0 {
                    group["top"]["by"] = json!(dice.one(&metrics));
                }
            }
            _ => {}
        }
        group
    };
    let filter = |dice: &mut Dice| {
        let field = *dice.one(&fields);
        let mut list =
            || -> Vec<_> { (0..=dice.below(3)).map(|_| dice.one(&values).clone()).collect() };
        let (some, two) = (list(), list());
        // Nothing is more or less than a blank, and JSON has no way to ask it.
        let end =
            |all: &[serde_json::Value]| if all[0].is_null() { json!(7) } else { all[0].clone() };
        match dice.below(10) {
            8 => json!({ "field": field, "with": dice.one(&metrics), "over": 1 }),
            9 => json!({ "field": field, "with": dice.one(&metrics), "is": [2, null] }),
            0 => json!({ "all": "shops" }),
            1 => json!({ "formula": "Sales[Revenue] > Sales[Cost] AND NOT Shops[Shop] = \"}\"" }),
            2 => json!({ "field": field, "not": some }),
            3 => json!({ "field": field, "between": [end(&some), end(&two)] }),
            4 => json!({ "field": field, "over": end(&some) }),
            5 => json!({ "field": field, "at_most": end(&some) }),
            6 => json!({ "field": field, "contains": "and \"so\" on" }),
            _ => json!({ "field": field, "is": some }),
        }
    };
    let filters: Vec<_> = (0..dice.below(3)).map(|_| filter(dice)).collect();
    if dice.below(10) == 0 {
        return json!({ "filter": { "by": group(dice), "as": dice.one(&["menu", "date range", "knob"]), "where": filters } });
    }
    let shown: Vec<_> = (0..=dice.below(3))
        .map(|_| {
            let mut metric = json!({ "metric": dice.one(&metrics) });
            match dice.below(5) {
                0 => metric = json!({ "metric": "Margin, \"new\"", "is": "revenue - cost" }),
                1 => metric["how"] = dice.one(&hows).clone(),
                2 => metric["order"] = json!("largest_first"),
                3 => metric["change"] = json!(true),
                _ => {}
            }
            if dice.below(4) == 0 {
                let take = dice.one(&["average", "median", "largest", "smallest"]);
                metric["per"] = json!({ "take": take, "field": dice.one(&fields) });
            }
            metric
        })
        .collect();
    let by: Vec<_> = (0..dice.below(4)).map(|_| group(dice)).collect();
    let mut show =
        json!({ "metrics": shown, "by": by, "where": filters, "total": dice.below(4) == 0 });
    if dice.below(4) > 0 {
        show["chart"] = json!(dice.one(CHARTS).name);
    }
    if dice.below(5) == 0 {
        show["each"] = group(dice);
    }
    json!({ "show": show })
}
