use dash_draft::Draft;
use dash_model::{Place, is_id};
use std::collections::BTreeSet;

/// What holds for every draft, whatever was asked.
pub fn is_tidy(draft: &Draft) {
    let mut ids = BTreeSet::new();
    for widget in &draft.widgets {
        assert!(is_id(&widget.id), "{} is no id", widget.id);
        assert!(ids.insert(&widget.id), "{} is there twice", widget.id);
        assert!(draft.pages.iter().any(|page| page.id == widget.page));
    }
    for page in &draft.pages {
        let widgets = draft.widgets.iter().filter(|widget| widget.page == page.id);
        let all: Vec<(&str, &str, Place)> = widgets
            .map(|one| (one.id.as_str(), one.kind, Place::read(Some(&one.place)).unwrap()))
            .collect();
        let apart = |a: &Place, b: &Place| {
            a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
        };
        for (n, (id, _, one)) in all.iter().enumerate() {
            for (other, _, two) in &all[n + 1..] {
                assert!(apart(one, two), "{id} lies on {other}");
                assert!((one.y, one.x) < (two.y, two.x), "{id} is read after {other}");
            }
        }
        // What is on the page covers it without holes. Only the filters may end before the edge.
        let area = |of: &dyn Fn(&str) -> bool| -> f64 {
            all.iter().filter(|(_, kind, _)| of(kind)).map(|(_, _, one)| one.w * one.h).sum()
        };
        let (from, to) = all
            .iter()
            .filter(|(_, kind, _)| *kind == "data")
            .fold((f64::MAX, 0.0), |(from, to), (_, _, one)| {
                (one.y.min(from), (one.y + one.h).max(to))
            });
        if to > 0.0 {
            assert_eq!(area(&|kind| kind == "data"), (to - from) * Place::COLUMNS, "{}", page.id);
        }
    }
}
