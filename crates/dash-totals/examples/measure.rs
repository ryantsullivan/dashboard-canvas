//! How large the totals of a common page are, and how long they take, for a number of rows:
//!
//!   cargo run --release -p dash-totals --example measure -- 1000000

use std::time::Instant;

use canvas_metrics::{ColumnData, Kind, Raw, RawValues, TableData, Values};
use dash_totals::{Dashboard, keep, offer};
use serde_json::json;

fn main() {
    let rows: usize = std::env::args().nth(1).and_then(|n| n.parse().ok()).unwrap_or(1_000_000);
    let mut state = 7u64;
    let mut next = |below: u64| {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (state >> 33) % below
    };
    let mut codes = |n: u64| (0..rows).map(|_| next(n) as u32).collect::<Vec<_>>();
    let text = |codes: Vec<u32>, name: &str, n: u32| {
        RawValues::Text(codes, (0..n).map(|i| format!("{name} {}", i + 1).into()).collect())
    };
    let column = |name: &str, kind, places, values| ColumnData {
        name: name.into(),
        kind,
        places,
        values: Values::Raw(Raw { values, blank: Vec::new() }),
    };
    let days = codes(730).iter().map(|day| 20_089 + *day as i32).collect();
    let amounts = codes(90_000).iter().map(|cents| i64::from(*cents)).collect();
    let units = codes(9).iter().map(|n| i64::from(*n) + 1).collect();
    let sales = TableData {
        name: "Sales".into(),
        columns: vec![
            column("Date", Kind::Date, None, RawValues::I32(days)),
            column("Shop", Kind::Text, None, text(codes(40), "Shop", 40)),
            column("Kind", Kind::Text, None, text(codes(8), "Kind", 8)),
            column("Customer", Kind::Text, None, text(codes(50_000), "C", 50_000)),
            column("Amount", Kind::Decimal, Some(2), RawValues::I64(amounts)),
            column("Units", Kind::Number, None, RawValues::I64(units)),
        ],
    };
    let shops = TableData {
        name: "Shops".into(),
        columns: vec![
            column("Shop", Kind::Text, None, text((0..40).collect(), "Shop", 40)),
            column("Region", Kind::Text, None, text((0..40).map(|i| i % 5).collect(), "Region", 5)),
        ],
    };
    let metric = |name: &str, is: &str| json!({ "name": name, "is": canvas_metrics::read_formula(is).unwrap() });
    let asker = |id: usize, metrics: &[&str], by: &[&str]| json!({ "id": format!("w{id}"), "question": { "metrics": metrics, "by": by }, "still": by.is_empty() });
    for median in [false, true] {
        let mut askers = vec![
            asker(1, &["revenue"], &[]),
            asker(2, &["orders"], &[]),
            asker(3, &["average_order"], &[]),
            asker(4, &["growth"], &[]),
            asker(5, &["revenue"], &["Calendar[Month]"]),
            asker(6, &["revenue"], &["Shops[Region]"]),
            asker(7, &["revenue"], &["Shops[Shop]"]),
            asker(8, &["orders"], &["Sales[Kind]"]),
            asker(9, &["large"], &["Calendar[Quarter]"]),
            asker(10, &["part"], &["Sales[Kind]"]),
            asker(11, &["revenue", "orders"], &["Shops[Region]", "Sales[Kind]"]),
        ];
        if median {
            askers.push(asker(12, &["middle", "customers"], &["Shops[Region]"]));
        }
        let mut dashboard: Dashboard = serde_json::from_value(json!({
            "model": {
                "metrics": [
                    metric("revenue", "SUM(Sales[Amount])"),
                    metric("orders", "COUNT(Sales)"),
                    metric("average_order", "revenue / orders"),
                    metric("growth", "revenue / (revenue AT LAST YEAR) - 1"),
                    metric("large", "COUNT(Sales WHERE Sales[Amount] > 500)"),
                    metric("part", "revenue SHARE OF TOTAL"),
                    metric("middle", "MEDIAN(Sales[Amount])"),
                    metric("customers", "COUNTUNIQUE(Sales[Customer])"),
                ],
                "links": [{ "from": ["Sales[Shop]"], "to": ["Shops[Shop]"] }],
            },
            "levels": [["Shops[Region]", "Shops[Shop]"]],
            "pages": [{ "id": "page", "askers": askers }],
        }))
        .unwrap();
        dashboard.tables = vec![sales.clone(), shops.clone()];
        let start = Instant::now();
        let kept = keep(&dashboard).unwrap();
        let took = start.elapsed();
        let page = &kept.report.pages[0];
        let start = Instant::now();
        let mut totals = kept.pages[0].open(&[]).unwrap();
        let opened = start.elapsed();
        let start = Instant::now();
        for asker in &dashboard.pages[0].askers {
            totals.ask(&asker.question).unwrap();
        }
        println!(
            "{rows} rows{}: {} totals, {} bytes in the file, kept in {took:.1?}, opened in {opened:.1?}, all widgets asked in {:.1?}",
            if median { " and a median" } else { "" },
            page.tables[0].totals,
            page.bytes,
            start.elapsed()
        );
        for widget in &page.widgets {
            println!(
                "  {} has {} answers, does not follow {:?}",
                widget.id, widget.answers, widget.not
            );
        }
    }
    let start = Instant::now();
    let all = offer(&Dashboard { tables: vec![sales], ..Dashboard::default() }).unwrap();
    println!("All rows would add {} bytes, counted in {:.1?}", all[0].bytes, start.elapsed());
}
