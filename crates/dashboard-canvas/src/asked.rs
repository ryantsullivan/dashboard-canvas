//! What a call of a tool asks for, worked out on a copy of the dashboard. Whether it lands at once or as a
//! suggestion is not decided here: see `desk`.

use std::collections::BTreeSet;
use std::hash::{BuildHasher, Hasher, RandomState};

use canvas_engine::ToolError;
use dash_model::{Fields, MAIN, Part, Parts, Place, is_id, plain, split};
use serde_json::{Value, json};

use crate::text;

/// The fields of a widget that are text, and that a call can set or take away.
/// The title as the AI wrote it. While the widget still has that title, the page may drop it when it no longer fits.
pub const AI_TITLE: &str = "aiTitle";
const TEXTS: [&str; 5] = ["title", "sentence", "words", "look", "group"];

/// The dashboard as the call wants it.
#[derive(Debug)]
pub struct Asked {
    pub then: Parts,
    /// The widgets that it names or makes, in the order of the call. Those it removes are not in it.
    pub widgets: Vec<String>,
    /// The page that it is about, where it is about one.
    pub page: Option<String>,
}

type Done<T> = Result<T, ToolError>;

pub fn no(why: impl std::fmt::Display) -> ToolError {
    ToolError::new(format!("Nothing was changed: {why}"))
}

/// Whether a name is in use where the parts do not show it, such as in a file that cannot be read.
pub type Taken<'a> = &'a dyn Fn(&str) -> bool;

fn list<'a>(args: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    args[key].as_array().into_iter().flatten()
}

/// The widgets of a page, by their ids.
pub fn widgets_on<'a>(
    parts: &'a Parts,
    page: &'a str,
) -> impl Iterator<Item = (&'a str, &'a Part)> {
    parts.iter().filter_map(move |(name, part)| {
        let id = name.strip_prefix("widgets/")?;
        (text(part, "page") == page).then_some((id, part))
    })
}

/// The ids of the pages, in the order in which people see them.
pub fn pages(parts: &Parts) -> Vec<&str> {
    let mut all: Vec<(f64, &str)> = parts
        .iter()
        .filter_map(|(name, part)| Some((order(part), name.strip_prefix("pages/")?)))
        .collect();
    all.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.cmp(b.1)));
    all.into_iter().map(|(_, id)| id).collect()
}

fn order(page: &Part) -> f64 {
    page.get("order").and_then(Value::as_f64).unwrap_or(f64::INFINITY)
}

/// What people call a page.
pub fn page_title<'a>(parts: &'a Parts, id: &'a str) -> &'a str {
    let title = parts.get(&format!("pages/{id}")).map(|page| text(page, "title"));
    title.filter(|title| !title.is_empty()).unwrap_or(id)
}

/// The field that a page is about, if it is about one thing at a time.
pub fn page_about<'a>(parts: &'a Parts, id: &str) -> Option<&'a str> {
    let about = text(parts.get(&format!("pages/{id}"))?, "about").trim();
    (!about.is_empty()).then_some(about)
}

/// Sets what a page is about, as a field with its table, or takes it away with null.
fn set_about(page: &mut Part, about: Option<&Value>) -> Done<()> {
    match about {
        None => {}
        Some(Value::Null) => drop(page.remove("about")),
        Some(about) => {
            let field = about.as_str().unwrap_or_default().trim();
            canvas_model::canvas_metrics::read_field(field).map_err(|_| {
                no("`about` is one field with its table, such as `Shops[Shop]`, or null.")
            })?;
            page.insert("about".into(), field.into());
        }
    }
    Ok(())
}

/// What people call a widget, as the page says it too.
pub fn widget_name<'a>(id: &'a str, part: &'a Part) -> &'a str {
    let said = ["title", "sentence", "words"].into_iter().map(|key| text(part, key));
    said.into_iter().find(|said| !said.is_empty()).unwrap_or(id)
}

fn page_of(parts: &Parts, id: &str) -> Done<String> {
    if parts.contains_key(&format!("pages/{id}")) {
        return Ok(id.to_string());
    }
    Err(no(format_args!("there is no page `{id}`. {}", pages_there(parts))))
}

fn pages_there(parts: &Parts) -> String {
    let all: Vec<String> =
        pages(parts).iter().map(|id| format!("`{id}` ({})", page_title(parts, id))).collect();
    match all.is_empty() {
        true => "The dashboard has no page yet: give `newPage`.".into(),
        false => format!("There is {}.", all.join(", ")),
    }
}

/// A new id that says what it is, with a random end, so that two people never make the same one.
fn new_id(parts: &Parts, kind: &str, words: &str, taken: Taken) -> String {
    let lower = words.to_lowercase();
    let words = lower.split(|c: char| !c.is_ascii_alphanumeric()).filter(|word| !word.is_empty());
    let mut slug = String::new();
    for word in words {
        if slug.len() + word.len() > 40 {
            break;
        }
        slug.extend(["-", word].into_iter().skip(usize::from(slug.is_empty())));
    }
    if slug.is_empty() {
        slug = kind.trim_end_matches('s').into();
    }
    loop {
        let id = format!("{slug}-{}", random());
        let name = format!("{kind}/{id}");
        if !parts.contains_key(&name) && !taken(&name) {
            return id;
        }
    }
}

/// Four letters and digits that nobody can foresee.
pub fn random() -> String {
    let mut left = RandomState::new().build_hasher().finish();
    let mut next = || {
        let digit = (left % 36) as u32;
        left /= 36;
        char::from_digit(digit, 36).unwrap_or('0')
    };
    [next(), next(), next(), next()].into_iter().collect()
}

/// The order that puts a page right after another, or first. The others get new ones only where they must.
fn put_after(parts: &mut Parts, page: &str, after: Option<&str>) {
    let others: Vec<(String, f64)> = pages(parts)
        .into_iter()
        .filter(|id| *id != page)
        .map(|id| (id.to_string(), order(&parts[&format!("pages/{id}")])))
        .collect();
    let at =
        after.and_then(|after| others.iter().position(|(id, _)| id == after)).map_or(0, |i| i + 1);
    let low = at.checked_sub(1).map(|low| others[low].1);
    let high = others.get(at).map(|(_, high)| *high);
    let order = match (low, high) {
        (None, None) => Some(1.0),
        (None, Some(high)) if high.is_finite() => Some(high - 1.0),
        (Some(low), Some(high)) if high.is_finite() => {
            Some((low + high) / 2.0).filter(|between| low < *between && *between < high)
        }
        // Those without an order come last anyway.
        (Some(low), _) if low.is_finite() => Some(low + 1.0),
        _ => None,
    };
    let mut set = |id: &str, order: f64| {
        let part = parts.entry(format!("pages/{id}")).or_default();
        part.insert("order".into(), plain(order.into()));
    };
    if let Some(order) = order {
        return set(page, order);
    }
    for (i, (id, _)) in others.iter().enumerate() {
        set(id, (if i < at { i + 1 } else { i + 2 }) as f64);
    }
    set(page, (at + 1) as f64);
}

/// Where a widget is, when its file says so in a way that can be read.
fn place_of(part: &Part) -> Option<Place> {
    Place::read(part.get("place")).ok()
}

/// The first row under everything on the grid of a page.
fn below(parts: &Parts, page: &str, but: &BTreeSet<String>) -> f64 {
    widgets_on(parts, page)
        .filter(|(id, _)| !but.contains(*id))
        .filter_map(|(_, part)| place_of(part))
        .filter(|place| !place.free)
        .fold(0.0, |low, place| f64::max(low, place.y + place.h))
}

/// Whether a widget moves an input of the model: `Set Price rise as a slider`.
fn is_set(part: &Part) -> bool {
    let first = text(part, "sentence").split_whitespace().next();
    text(part, "type") == "filter" && first.is_some_and(|word| word.eq_ignore_ascii_case("set"))
}

/// The size of a widget whose call gives none, in columns and rows.
fn size_of(part: &Part) -> (f64, f64) {
    match text(part, "type") {
        "words" => (48.0, 4.0),
        _ if is_set(part) => (16.0, 6.0),
        "filter" => (12.0, 4.0),
        _ => (24.0, 16.0),
    }
}

/// The place that a call gives, over the one that was there. What this version does not know of it stays.
fn placed(id: &str, was: Option<&Value>, given: &Value) -> Done<Value> {
    let mut place = was.and_then(Value::as_object).cloned().unwrap_or_default();
    for (key, value) in given.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()) {
        let two = |n: f64| plain(((n * 100.0).round() / 100.0).into());
        place.insert(key.clone(), value.as_f64().map_or_else(|| value.clone(), two));
    }
    if place.get("free").is_some_and(|free| *free != true) {
        place.shift_remove("free");
        place.shift_remove("layer");
    }
    let place = Value::Object(place);
    match Place::read(Some(&place)) {
        Ok(_) => Ok(place),
        Err(why) => Err(no(format_args!(
            "`{id}` {why}. A page has 48 columns, and rows without end. On the grid all numbers are whole."
        ))),
    }
}

/// Puts widgets without a place of their own in rows under everything else, from left to right.
fn arrange(parts: &mut Parts, page: &str, ids: &[String]) {
    let new: BTreeSet<String> = ids.iter().cloned().collect();
    let (mut x, mut y) = (0.0, below(parts, page, &new));
    let mut next = y;
    for id in ids {
        let Some(part) = parts.get_mut(&format!("widgets/{id}")) else { continue };
        let mut place = part.get("place").and_then(Value::as_object).cloned().unwrap_or_default();
        let (width, height) = size_of(part);
        let side = |key: &str, or: f64| place.get(key).and_then(Value::as_f64).unwrap_or(or);
        let w = side("w", width).round().clamp(Place::LEAST, Place::COLUMNS);
        let h = side("h", height).round().max(Place::LEAST);
        if x + w > Place::COLUMNS {
            (x, y) = (0.0, next);
        }
        for (key, n) in [("x", x), ("y", y), ("w", w), ("h", h)] {
            place.insert(key.into(), plain(n.into()));
        }
        place.shift_remove("free");
        place.shift_remove("layer");
        part.insert("place".into(), place.into());
        x += w;
        next = f64::max(next, y + h);
    }
}

/// Refuses widgets of the call that would now lie over another one on the grid.
fn no_overlaps(was: &Parts, then: &Parts, ids: &[String]) -> Done<()> {
    let spot = |parts: &Parts, id: &str| {
        let part = parts.get(&format!("widgets/{id}"))?;
        let place = place_of(part).filter(|place| !place.free)?;
        Some((text(part, "page").to_string(), place))
    };
    let over = |parts: &Parts, a: &str, b: &str| match (spot(parts, a), spot(parts, b)) {
        (Some((page, a)), Some((other, b))) => {
            page == other
                && a.x < b.x + b.w
                && b.x < a.x + a.w
                && a.y < b.y + b.h
                && b.y < a.y + a.h
        }
        _ => false,
    };
    for id in ids {
        let Some((page, _)) = spot(then, id) else { continue };
        let mut others =
            widgets_on(then, &page).map(|(other, _)| other).filter(|other| other != id);
        let Some(other) = others.find(|other| over(then, id, other) && !over(was, id, other))
        else {
            continue;
        };
        let Some((_, Place { x, y, w, h, .. })) = spot(then, other) else { continue };
        let free = below(then, &page, &BTreeSet::from([id.clone()]));
        return Err(no(format_args!(
            "`{id}` would lie over `{other}`, which is at x {x}, y {y}, w {w}, h {h}. Move both in one \
             call, or put it at y {free}, where the page is free."
        )));
    }
    Ok(())
}

/// Sets the fields of a widget that a call gives. The place is not one of them.
fn fill(id: &str, part: &mut Part, given: &Value) -> Done<()> {
    for key in TEXTS.into_iter().chain(["type", "locked"]) {
        match given.get(key) {
            None => {}
            Some(Value::Null) if key == "type" => {}
            Some(Value::Null | Value::Bool(false)) => drop(part.remove(key)),
            Some(value) => drop(part.insert(key.into(), value.clone())),
        }
    }
    match given.get("start") {
        None => {}
        Some(Value::Null) => drop(part.remove("start")),
        Some(_) if text(part, "type") != "filter" => {
            return Err(no(format_args!("only a filter has a `start`, and `{id}` is none.")));
        }
        Some(_) if is_set(part) => {
            return Err(no(format_args!(
                "`{id}` moves an input, and an input starts where its line in the model says. Change that with change_metrics."
            )));
        }
        Some(start) => drop(part.insert("start".into(), start.clone())),
    }
    match given.get("ignores") {
        None => {}
        Some(Value::Null) => drop(part.remove("ignores")),
        Some(_) if text(part, "type") == "filter" => {
            return Err(no(format_args!("a filter has nothing to ignore, and `{id}` is one.")));
        }
        Some(ignores) => {
            let all = ignores.as_array().map(Vec::as_slice).unwrap_or_default();
            let is_field = |one: &str| one == "clicks" || one.contains('[') && one.ends_with(']');
            if let Some(odd) = all.iter().find(|one| !one.as_str().is_some_and(is_field)) {
                return Err(no(format_args!(
                    "`{id}` cannot ignore {odd}. Name a field with its table, such as `Shops[Region]`, or `clicks`."
                )));
            }
            match all.is_empty() {
                true => drop(part.remove("ignores")),
                false => drop(part.insert("ignores".into(), ignores.clone())),
            }
        }
    }
    if let Some(chart) = given.get("chart") {
        set_chart(id, part, chart)?;
    }
    if part.get("group").is_some_and(|group| !group.as_str().is_some_and(is_id)) {
        return Err(no("a `group` is an id: lowercase letters, digits and hyphens."));
    }
    let (kind, has) = (text(part, "type"), |key: &str| !text(part, key).trim().is_empty());
    let (needs, without) =
        if kind == "words" { ("words", "sentence") } else { ("sentence", "words") };
    if !has(needs) {
        return Err(no(format_args!("`{id}` is of the type `{kind}`, which needs `{needs}`.")));
    }
    // The words of a chart stand under its title.
    if has(without) && !(kind == "data" && without == "words") {
        return Err(no(format_args!("`{id}` is of the type `{kind}`, which has no `{without}`.")));
    }
    if has("look") && (kind, text(part, "look")) != ("words", "answer") {
        return Err(no("a `look` is `answer`, and only for a widget of the type `words`."));
    }
    Ok(())
}

/// Notes that the title of a widget is the AI's.
pub fn own_title(part: &mut Part) {
    match part.get("title").cloned().filter(|_| text(part, "type") == "data") {
        Some(title) => drop(part.insert(AI_TITLE.into(), title)),
        None => drop(part.remove(AI_TITLE)),
    }
}

/// Changes only the settings that a call names. `null` takes one away, or a whole part of the chart, or all of it.
fn set_chart(id: &str, part: &mut Part, given: &Value) -> Done<()> {
    let clear = |part: &mut Part, key: &str| {
        let inside = format!("{key}.");
        part.retain(|name, _| name != key && !name.starts_with(&inside));
    };
    if given.is_null() {
        clear(part, "chart");
        return Ok(());
    }
    let named = Fields::from_iter([("chart".to_string(), given.clone())]);
    for (key, value) in dash_model::flatten("widgets", &named) {
        let setting = key.strip_prefix("chart.").unwrap_or_default();
        if setting.is_empty() {
            // Nothing is named in it.
            continue;
        }
        if value.is_null() {
            clear(part, &key);
            continue;
        }
        let (mut alone, base) =
            (canvas_chart_file::Fields::new(), canvas_chart_file::Fields::new());
        canvas_chart_file::set(&mut alone, &base, setting, value.clone())
            .map_err(|why| no(format_args!("the chart of `{id}`: {why}")))?;
        if setting == "shade.rules" {
            for line in value.as_array().into_iter().flatten().filter_map(Value::as_str) {
                crate::rules::check(line)
                    .map_err(|why| no(format_args!("the chart of `{id}`: {why}")))?;
            }
        }
        clear(part, &key);
        // Its whole part may be there as one value, which would hide it.
        if let Some((whole, _)) = key.rsplit_once('.').filter(|(whole, _)| *whole != "chart") {
            part.remove(whole);
        }
        part.insert(key, value);
    }
    Ok(())
}

/// New widgets, on a page that is there or on a new one.
pub fn add(parts: &Parts, args: &Value, taken: Taken) -> Done<Asked> {
    let mut then = parts.clone();
    let page = match (args["page"].as_str(), args.get("newPage").filter(|new| !new.is_null())) {
        (Some(_), Some(_)) => return Err(no("give `page` or `newPage`, not both.")),
        (Some(id), None) => page_of(parts, id)?,
        (None, Some(new)) => {
            let title = new["title"].as_str().unwrap_or_default().trim();
            if title.is_empty() {
                return Err(no("the new page needs a `title`."));
            }
            let after = match new["after"].as_str() {
                Some(after) => Some(page_of(parts, after)?),
                None => pages(parts).last().map(|last| last.to_string()),
            };
            let id = new_id(parts, "pages", title, taken);
            let mut page = Part::from([("title".into(), title.into())]);
            set_about(&mut page, new.get("about"))?;
            then.insert(format!("pages/{id}"), page);
            put_after(&mut then, &id, after.as_deref());
            id
        }
        (None, None) => match pages(parts)[..] {
            [only] => only.to_string(),
            _ => return Err(no(format_args!("say on which `page`. {}", pages_there(parts)))),
        },
    };
    let (mut ids, mut loose) = (Vec::new(), Vec::new());
    for given in list(args, "widgets") {
        let kind = given["type"].as_str().unwrap_or(match given["words"].is_string() {
            true => "words",
            false => "data",
        });
        let mut part =
            Part::from([("page".into(), page.as_str().into()), ("type".into(), kind.into())]);
        let words = TEXTS[..3].iter().find_map(|key| given[*key].as_str()).unwrap_or_default();
        let id = match given["id"].as_str() {
            Some(id) if !is_id(id) => {
                return Err(no(format_args!(
                    "`{id}` is no id: use lowercase letters, digits and hyphens, or leave it out."
                )));
            }
            Some(id)
                if then.contains_key(&format!("widgets/{id}"))
                    || taken(&format!("widgets/{id}")) =>
            {
                return Err(no(format_args!(
                    "there is a widget `{id}` already. Change it with change_widgets, or leave `id` out."
                )));
            }
            Some(id) => id.to_string(),
            None => new_id(&then, "widgets", words, taken),
        };
        fill(&id, &mut part, given)?;
        own_title(&mut part);
        let place = &given["place"];
        if place["x"].is_number() && place["y"].is_number() {
            let (w, h) = size_of(&part);
            part.insert("place".into(), placed(&id, Some(&json!({ "w": w, "h": h })), place)?);
        } else {
            if place["x"].is_number() || place["y"].is_number() || place["free"] == true {
                return Err(no(format_args!(
                    "the place of `{id}` needs both `x` and `y`, or neither."
                )));
            }
            if place.is_object() {
                part.insert("place".into(), place.clone());
            }
            loose.push(id.clone());
        }
        then.insert(format!("widgets/{id}"), part);
        ids.push(id);
    }
    arrange(&mut then, &page, &loose);
    no_overlaps(parts, &then, &ids)?;
    Ok(Asked { then, widgets: ids, page: Some(page) })
}

/// Other fields, places and pages for widgets that are there, and widgets that go.
pub fn change(parts: &Parts, args: &Value) -> Done<Asked> {
    let mut then = parts.clone();
    let mut ids: Vec<String> = Vec::new();
    let there = |id: &str| match parts.contains_key(&format!("widgets/{id}")) {
        true => Ok(format!("widgets/{id}")),
        false => {
            Err(no(format_args!("there is no widget `{id}`. read_dashboard gives their ids.")))
        }
    };
    for id in list(args, "remove").filter_map(Value::as_str) {
        then.remove(&there(id)?);
    }
    for given in list(args, "widgets") {
        let id = given["id"].as_str().ok_or_else(|| no("each widget needs its `id`."))?;
        let name = there(id)?;
        if ids.iter().any(|known| known == id) || !then.contains_key(&name) {
            return Err(no(format_args!("`{id}` is in the call twice.")));
        }
        ids.push(id.to_string());
        let mut part = then[&name].clone();
        let was = part.clone();
        if given.as_object().is_some_and(|given| {
            given.keys().any(|key| !["id", "place", "page"].contains(&key.as_str()))
        }) {
            fill(id, &mut part, given)?;
        }
        let to = given["page"].as_str().map(|page| page_of(parts, page)).transpose()?;
        let moves = to.filter(|to| to != text(&was, "page"));
        let place = given.get("place").filter(|place| place.is_object());
        if let Some(place) = place {
            part.insert("place".into(), placed(id, was.get("place"), place)?);
        }
        if was.get("locked") == Some(&true.into())
            && (moves.is_some() || part.get("place") != was.get("place"))
        {
            return Err(no(format_args!(
                "`{id}` is locked, so it is not to be moved or resized. Ask the person first, and unlock it \
                 with `locked: false` in a call of its own."
            )));
        }
        if let Some(to) = &moves {
            part.insert("page".into(), to.as_str().into());
        }
        then.insert(name, part);
        if let (Some(to), None) = (&moves, place) {
            arrange(&mut then, to, &[id.to_string()]);
        }
    }
    no_overlaps(parts, &then, &ids)?;
    let mut on: Vec<&str> =
        ids.iter().map(|id| text(&then[&format!("widgets/{id}")], "page")).collect();
    on.extend(
        list(args, "remove")
            .filter_map(|id| Some(text(parts.get(&format!("widgets/{}", id.as_str()?))?, "page"))),
    );
    let page = on
        .first()
        .filter(|first| on.iter().all(|page| page == *first))
        .map(|page| page.to_string());
    Ok(Asked { page, widgets: ids, then })
}

/// The title of the dashboard, and the titles, the order and the end of its pages.
pub fn change_pages(parts: &Parts, args: &Value) -> Done<Asked> {
    let mut then = parts.clone();
    if let Some(title) = args["title"].as_str() {
        if title.trim().is_empty() {
            return Err(no("a dashboard needs a title."));
        }
        then.entry(MAIN.into()).or_default().insert("title".into(), title.trim().into());
    }
    let mut on = Vec::new();
    for given in list(args, "pages") {
        let id =
            page_of(parts, given["id"].as_str().ok_or_else(|| no("each page needs its `id`."))?)?;
        if let Some(title) = given["title"].as_str() {
            if title.trim().is_empty() {
                return Err(no(format_args!("the page `{id}` needs a title.")));
            }
            then.entry(format!("pages/{id}"))
                .or_default()
                .insert("title".into(), title.trim().into());
        }
        set_about(then.entry(format!("pages/{id}")).or_default(), given.get("about"))?;
        match given.get("after") {
            None => {}
            Some(Value::String(after)) if *after == id => {
                return Err(no(format_args!("`{id}` cannot come after itself.")));
            }
            Some(after) => {
                let after = after.as_str().map(|after| page_of(parts, after)).transpose()?;
                put_after(&mut then, &id, after.as_deref());
            }
        }
        on.push(id);
    }
    for id in list(args, "remove").filter_map(Value::as_str) {
        let id = page_of(parts, id)?;
        then.remove(&format!("pages/{id}"));
        then.retain(|name, part| split(name).0 != "widgets" || text(part, "page") != id);
        on.retain(|page| *page != id);
    }
    if pages(&then).is_empty() {
        return Err(no("a dashboard keeps at least one page."));
    }
    let page = if on.len() == 1 { on.pop() } else { None };
    Ok(Asked { then, widgets: Vec::new(), page })
}

/// A widget as a tool gives it, with its id first.
pub fn widget_json(id: &str, part: &Part) -> Value {
    let mut out = Fields::from_iter([("id".to_string(), id.into())]);
    let mut file = dash_model::unflatten("widgets", part);
    file.shift_remove("page");
    file.shift_remove(AI_TITLE);
    for key in ["type", "title", "sentence", "words", "place"] {
        out.extend(file.shift_remove_entry(key));
    }
    out.extend(file);
    out.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parts() -> Parts {
        let part = |v: Value| -> Part { v.as_object().unwrap().clone().into_iter().collect() };
        let widget = |page: &str, x: i32, y: i32, w: i32| {
            part(json!({ "page": page, "type": "data", "sentence": "Show x",
                "place": { "x": x, "y": y, "w": w, "h": 8 } }))
        };
        Parts::from([
            (MAIN.into(), part(json!({ "title": "Shops" }))),
            ("pages/a".into(), part(json!({ "title": "A", "order": 1 }))),
            ("pages/b".into(), part(json!({ "title": "B" }))),
            ("pages/c".into(), part(json!({ "title": "C" }))),
            ("widgets/one".into(), widget("a", 0, 0, 24)),
            ("widgets/two".into(), widget("a", 24, 0, 24)),
        ])
    }

    fn free(_: &str) -> bool {
        false
    }

    fn place(asked: &Asked, id: &str) -> Value {
        asked.then[&format!("widgets/{id}")]["place"].clone()
    }

    #[test]
    fn widgets_without_a_place_go_in_rows_under_the_others() {
        let args = json!({ "page": "a", "widgets": [
            { "id": "w1", "words": "Hello" },
            { "id": "w2", "sentence": "Show x", "place": { "w": 30 } },
            { "id": "w3", "sentence": "Show y", "place": { "w": 18, "h": 10 } },
            { "id": "w4", "type": "filter", "sentence": "Filter by x" },
        ] });
        let asked = add(&parts(), &args, &free).unwrap();
        assert_eq!(place(&asked, "w1"), json!({ "x": 0, "y": 8, "w": 48, "h": 4 }));
        assert_eq!(place(&asked, "w2"), json!({ "w": 30, "x": 0, "y": 12, "h": 16 }));
        assert_eq!(place(&asked, "w3"), json!({ "w": 18, "h": 10, "x": 30, "y": 12 }));
        assert_eq!(place(&asked, "w4"), json!({ "x": 0, "y": 28, "w": 12, "h": 4 }));
        assert_eq!(dash_model::problems(&asked.then), [""; 0]);
    }

    #[test]
    fn a_new_page_comes_where_it_was_asked_and_others_keep_their_order() {
        for (after, expected) in [("a", ["A", "New", "B", "C"]), ("b", ["A", "B", "New", "C"])] {
            let args = json!({ "newPage": { "title": "New", "after": after }, "widgets": [] });
            let asked = add(&parts(), &args, &free).unwrap();
            let titles: Vec<_> =
                pages(&asked.then).into_iter().map(|id| page_title(&asked.then, id)).collect();
            assert_eq!(titles, expected);
        }
        let first =
            change_pages(&parts(), &json!({ "pages": [{ "id": "c", "after": null }] })).unwrap();
        assert_eq!(pages(&first.then), ["c", "a", "b"]);
    }

    #[test]
    fn a_page_says_what_it_is_about() {
        let new =
            json!({ "newPage": { "title": "One shop", "about": "Shops[Shop]" }, "widgets": [] });
        let asked = add(&parts(), &new, &free).unwrap();
        assert_eq!(page_about(&asked.then, &asked.page.unwrap()), Some("Shops[Shop]"));
        let set = |about: Value| {
            change_pages(&asked.then, &json!({ "pages": [{ "id": "a", "about": about }] }))
        };
        let then = set(json!("Shops[Region]")).unwrap().then;
        assert_eq!(page_about(&then, "a"), Some("Shops[Region]"));
        let without = json!({ "pages": [{ "id": "a", "about": null }] });
        assert!(!change_pages(&then, &without).unwrap().then["pages/a"].contains_key("about"));
        for wrong in [json!("Shops"), json!(7), json!("")] {
            assert!(set(wrong).unwrap_err().0.contains("`about` is one field"));
        }
    }

    #[test]
    fn what_cannot_be_done_is_said() {
        let says = |asked: Done<Asked>| asked.unwrap_err().0;
        let over = json!({ "page": "a", "widgets": [
            { "id": "w", "words": "x", "place": { "x": 20, "y": 4 , "w": 10 } }] });
        let why = says(add(&parts(), &over, &free));
        assert!(why.contains("`w` would lie over `one`") && why.contains("y 8,"), "{why}");
        let none = json!({ "widgets": [{ "words": "x" }] });
        assert!(says(add(&parts(), &none, &free)).contains("`a` (A), `b` (B), `c` (C)"));
        for (widget, words) in [
            (json!({ "type": "data", "words": "x" }), "needs `sentence`"),
            (json!({ "words": "x", "sentence": "y" }), "has no `sentence`"),
            (json!({ "id": "one", "words": "x" }), "already"),
            (json!({ "id": "../x", "words": "x" }), "is no id"),
            (json!({ "words": "x", "place": { "x": 1 } }), "both `x` and `y`"),
            (json!({ "words": "x", "place": { "x": 40, "y": 0 } }), "outside its page"),
        ] {
            let why = says(add(&parts(), &json!({ "page": "a", "widgets": [widget] }), &free));
            assert!(why.contains(words), "{why}");
        }
        assert!(
            says(change(&parts(), &json!({ "remove": ["nine"] }))).contains("no widget `nine`")
        );
        assert!(
            says(change_pages(&parts(), &json!({ "remove": ["a", "b", "c"] })))
                .contains("at least one")
        );
    }

    #[test]
    fn a_widget_changes_only_where_the_call_says() {
        let swap = json!({ "widgets": [
            { "id": "one", "place": { "x": 24 }, "title": "New" }, { "id": "two", "place": { "x": 0 } }] });
        let asked = change(&parts(), &swap).unwrap();
        assert_eq!(place(&asked, "one"), json!({ "x": 24, "y": 0, "w": 24, "h": 8 }));
        assert_eq!(asked.then["widgets/one"]["sentence"], "Show x");
        let back =
            change(&asked.then, &json!({ "widgets": [{ "id": "one", "title": null }] })).unwrap();
        assert!(!back.then["widgets/one"].contains_key("title"));
        let moved =
            change(&parts(), &json!({ "widgets": [{ "id": "two", "page": "b" }] })).unwrap();
        assert_eq!(place(&moved, "two"), json!({ "x": 0, "y": 0, "w": 24, "h": 8 }));

        let lock =
            change(&parts(), &json!({ "widgets": [{ "id": "one", "locked": true }] })).unwrap();
        for given in [
            json!({ "id": "one", "place": { "y": 20 } }),
            json!({ "id": "one", "page": "b", "locked": false }),
        ] {
            let why = change(&lock.then, &json!({ "widgets": [given] })).unwrap_err().0;
            assert!(why.contains("is locked"), "{why}");
        }
        assert!(change(&lock.then, &json!({ "widgets": [{ "id": "one", "title": "x" }] })).is_ok());
    }

    #[test]
    fn a_page_takes_its_widgets_with_it() {
        let asked = change_pages(&parts(), &json!({ "remove": ["a"], "title": " All " })).unwrap();
        assert_eq!(asked.then.keys().collect::<Vec<_>>(), [MAIN, "pages/b", "pages/c"]);
        assert_eq!(asked.then[MAIN]["title"], "All");
    }
}
