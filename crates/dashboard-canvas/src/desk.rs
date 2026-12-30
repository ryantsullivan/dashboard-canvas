//! What this Claude session knows and did of one dashboard: what it has read, whether a change of its own lands at
//! once or as a suggestion, and what it can take back. All of it is by value, so it does not matter who
//! changed the dashboard meanwhile, or how.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Instant;

use canvas_engine::ToolError;
use dash_model::{
    Edit, Fields, MAIN, Part, Parts, apply, changes, content, diff, flatten, settle, split,
    unflatten,
};
use serde_json::{Value, json};

use crate::asked::{no, own_title, page_title, random, widgets_on};
use crate::drafting::Lines;
use crate::model::Step;
use crate::text;
use crate::tools::AI_NAME;

/// The most changes of its own that Claude can take back.
const MOST: usize = 100;
/// Why nothing was taken back, as the end of a sentence.
pub const ALL_CHANGED: &str = "somebody changed all of it since, so it stays as it is.";
/// How many changes of others an answer says in full.
const SAID: usize = 20;

#[derive(Default)]
pub struct Desk {
    /// The parts that Claude has read, as they were then.
    seen: Parts,
    /// What Claude changed itself and nobody took back yet, the last one at the end.
    made: Vec<Made>,
    /// The pages that Claude builds, as it left them. Once somebody else changed one, it is no longer Claude's.
    building: BTreeMap<String, Parts>,
    count: usize,
    /// What its drafts put into the model.
    pub lines: Lines,
    /// What came into a model with suggestions that are still open, by the ids of these.
    beside: BTreeMap<String, Vec<Step>>,
    /// The requests in comments that Claude has read, by the keys of `canvas_talk::Request`.
    pub told: BTreeSet<String>,
    /// What Claude is at, for the page, and since when.
    pub at: Option<(Value, Instant)>,
}

/// A change of Claude's: the parts that it touched, before and after.
struct Made {
    id: String,
    /// The request it belongs to. All changes of one request in a row are one here.
    batch: Option<String>,
    before: Parts,
    after: Parts,
    /// What it did to the model, the last one at the end.
    model: Vec<Step>,
}

/// How a change lands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Way {
    Direct,
    Suggest,
}

/// What the call says about how it is to land.
#[derive(Clone, Copy, Debug, Default)]
pub struct Wish<'a> {
    pub mode: Option<&'a str>,
    pub reason: &'a str,
    pub batch: Option<&'a str>,
}

/// What came of a change.
#[derive(Debug, PartialEq)]
pub struct Landed {
    pub way: Way,
    /// The change, for taking it back, or the suggestions that hold it now.
    pub ids: Vec<String>,
    /// What to write into the document.
    pub edits: Vec<Edit>,
}

/// What came of taking a change back.
#[derive(Debug)]
pub struct Back {
    pub id: String,
    pub edits: Vec<Edit>,
    /// Some of it stays, since somebody else changed it since.
    pub kept: bool,
    /// What is to be taken back in the model, once the edits are done.
    pub model: Vec<Step>,
}

fn is_claudes(suggestion: &Part) -> bool {
    suggestion.get("author").is_some_and(|author| author["kind"] == "claude")
}

fn field_of(edit: &Edit) -> Option<&str> {
    match edit {
        Edit::Set { field, .. } | Edit::Unset { field, .. } => Some(field),
        _ => None,
    }
}

/// A page without its order, with all that is on it.
fn snapshot(parts: &Parts, page: &str) -> Parts {
    let name = format!("pages/{page}");
    let mut own = parts.get(&name).cloned().unwrap_or_default();
    own.remove("order");
    let on = widgets_on(parts, page).map(|(id, part)| (format!("widgets/{id}"), part.clone()));
    on.chain([(name, own)]).collect()
}

/// Only these parts.
fn of(parts: &Parts, names: &BTreeSet<&str>) -> Parts {
    parts
        .iter()
        .filter(|(name, _)| names.contains(name.as_str()))
        .map(|(n, p)| (n.clone(), p.clone()))
        .collect()
}

/// The dashboard with all of Claude's open suggestions accepted.
pub fn proposed(parts: &Parts) -> Parts {
    let mut own: Vec<(&str, &str)> = parts
        .iter()
        .filter(|(_, part)| is_claudes(part))
        .filter_map(|(name, part)| {
            Some((text(part, "createdAt"), name.strip_prefix("suggestions/")?))
        })
        .collect();
    own.sort_unstable();
    let mut then = parts.clone();
    for (_, id) in own {
        if let Some(settled) = settle(&then, id, true, None) {
            apply(&mut then, &settled.edits);
        }
    }
    // The suggestions themselves are as they are.
    then.retain(|name, _| split(name).0 != "suggestions");
    then.extend(
        parts
            .iter()
            .filter(|(name, _)| split(name).0 == "suggestions")
            .map(|(n, p)| (n.clone(), p.clone())),
    );
    then
}

/// Refuses to change a dashboard that is approved.
pub fn not_approved(parts: &Parts) -> Result<(), ToolError> {
    match parts.get(MAIN).map(|main| text(main, "state")) {
        Some("approved") => Err(no(
            "this dashboard is approved. Ask the person whether to reopen it, which they do under Review.",
        )),
        _ => Ok(()),
    }
}

impl Desk {
    pub fn undoes(&self) -> usize {
        self.made.len()
    }

    /// Claude reads these parts now.
    pub fn read<'a>(&mut self, parts: &Parts, names: impl IntoIterator<Item = &'a str>) {
        for name in names {
            match parts.get(name) {
                Some(part) => drop(self.seen.insert(name.into(), part.clone())),
                None => drop(self.seen.remove(name)),
            }
        }
    }

    /// What others changed since Claude read it, which it has read with this.
    pub fn changed_by_others(&mut self, parts: &Parts) -> Vec<Value> {
        let now = of(parts, &self.seen.keys().map(String::as_str).collect());
        let mut out = Vec::new();
        for edit in diff(&self.seen, &now) {
            let mut one = json!({ "part": edit.part() });
            match edit {
                Edit::Set { field, value, .. } => {
                    one["field"] = field.into();
                    one["now"] = value;
                }
                Edit::Unset { field, .. } => {
                    one["field"] = field.into();
                    one["now"] = Value::Null;
                }
                _ => one["gone"] = true.into(),
            }
            out.push(one);
        }
        for one in out.iter_mut().skip(SAID) {
            if let Some(one) = one.as_object_mut() {
                one.shift_remove("now");
            }
        }
        self.seen = now;
        out
    }

    /// Refuses to write over what somebody changed since Claude read it, and over what it never read.
    fn not_unread(&mut self, parts: &Parts, edits: &[Edit]) -> Result<(), ToolError> {
        let mut unread = BTreeSet::new();
        for edit in edits {
            let name = edit.part();
            let Some(now) = parts.get(name) else { continue };
            let changed = match (self.seen.get(name), field_of(edit)) {
                (_, Some("order")) => false,
                (None, field) => field.is_some(),
                (Some(seen), Some(field)) => seen.get(field) != now.get(field),
                (Some(seen), None) => seen != now,
            };
            if changed {
                unread.insert(name);
            }
        }
        if unread.is_empty() {
            return Ok(());
        }
        let now: Fields = unread
            .iter()
            .map(|name| (name.to_string(), unflatten(split(name).0, &parts[*name]).into()))
            .collect();
        self.read(parts, unread);
        Err(no(format_args!(
            "you have not read this as it is now, or somebody changed it since. Look at it, keep what the \
             person did, and call again if your change still fits. {}",
            Value::Object(now)
        )))
    }

    /// Whether only Claude has touched the page since it began to build it.
    fn is_own(&self, parts: &Parts, page: &str) -> bool {
        self.building.get(page).is_some_and(|left| *left == snapshot(parts, page))
    }

    /// Whether the page still takes shape: it is not there, nothing is on it, or it is Claude's own.
    fn is_open(&self, parts: &Parts, page: &str) -> bool {
        widgets_on(parts, page).next().is_none() || self.is_own(parts, page)
    }

    /// Whether all that these edits touch still takes shape. `adds` says that the call only adds, so another
    /// order of the other pages is no change that anybody sees.
    fn only_new(&self, parts: &Parts, edits: &[Edit], adds: bool) -> bool {
        let pages = || parts.keys().filter_map(|name| name.strip_prefix("pages/"));
        if pages().all(|page| self.is_open(parts, page)) {
            return true;
        }
        edits.iter().all(|edit| match split(edit.part()) {
            ("pages", id) => {
                !parts.contains_key(edit.part())
                    || self.is_own(parts, id)
                    || adds && field_of(edit) == Some("order")
            }
            ("widgets", _) => {
                let was = parts.get(edit.part()).map(|part| text(part, "page"));
                let to = match edit {
                    Edit::Make { fields, .. } => Some(text(fields, "page")),
                    Edit::Set { field, value, .. } if field == "page" => value.as_str(),
                    _ => None,
                };
                was.into_iter().chain(to).all(|page| self.is_open(parts, page))
            }
            _ => false,
        })
    }

    /// Whether a whole draft may take the place of what is there: nothing is, or only what Claude left.
    pub fn may_replace(&self, parts: &Parts) -> bool {
        parts
            .keys()
            .filter_map(|name| name.strip_prefix("pages/"))
            .all(|page| self.is_open(parts, page))
    }

    fn way(&self, parts: &Parts, edits: &[Edit], wish: Wish, adds: bool) -> Result<Way, ToolError> {
        let field = |key: &str| parts.get(MAIN).map(|main| text(main, key)).unwrap_or_default();
        let (mode, review) = (field("mode"), field("state") == "review");
        match wish.mode {
            Some("suggest") => return Ok(Way::Suggest),
            Some(_) if mode == "suggest" => {
                return Err(no(
                    "this dashboard takes suggestions only. Leave `mode` out, or ask the person to switch it.",
                ));
            }
            Some(_) if review && mode != "direct" => {
                return Err(no(
                    "this dashboard is in review, so changes are suggestions. Leave `mode` out, or ask the \
                     person whether you may change it directly.",
                ));
            }
            Some(_) => return Ok(Way::Direct),
            None => {}
        }
        let direct =
            mode == "direct" || mode != "suggest" && !review && self.only_new(parts, edits, adds);
        Ok(if direct { Way::Direct } else { Way::Suggest })
    }

    /// Lands what `ask` makes of the dashboard, at once or as a suggestion. `ask` is given the dashboard as it is,
    /// and once more with Claude's suggestions in it, when the change goes on in those.
    pub fn land<T>(
        &mut self,
        parts: &Parts,
        wish: Wish,
        adds: bool,
        ask: impl Fn(&Parts) -> Result<(Parts, T), ToolError>,
    ) -> Result<(Landed, T), ToolError> {
        not_approved(parts)?;
        let suggested = proposed(parts);
        let first = match ask(parts) {
            Ok((mut then, out)) => {
                let edits = diff(parts, &then);
                match self.way(parts, &edits, wish, adds)? {
                    // As the dashboard is, which may still be other than what a suggestion says.
                    _ if edits.is_empty() => Some(no("the dashboard has all of this already.")),
                    Way::Direct => {
                        self.not_unread(parts, &edits)?;
                        // A title that a person accepts is theirs, and one that lands by itself is not.
                        for edit in &edits {
                            if let Edit::Set { part, field, .. } | Edit::Unset { part, field } =
                                edit
                                && field == "title"
                                && split(part).0 == "widgets"
                                && let Some(part) = then.get_mut(part)
                            {
                                own_title(part);
                            }
                        }
                        let edits = diff(parts, &then);
                        let id = self.note(parts, &then, &edits, wish.batch);
                        return Ok((Landed { way: Way::Direct, ids: vec![id], edits }, out));
                    }
                    Way::Suggest => None,
                }
            }
            // What it names may only be suggested so far.
            Err(why) => Some(why),
        };
        if let Some(why) = first
            && (wish.mode == Some("direct") || content(&suggested) == content(parts))
        {
            return Err(why);
        }
        let (then, out) = ask(&suggested)?;
        let edits = diff(&suggested, &then);
        if edits.is_empty() {
            return Err(no("this is there already, or in a suggestion of yours."));
        }
        self.not_unread(parts, &edits)?;
        let (ids, edits) = suggest(parts, edits, wish)?;
        Ok((Landed { way: Way::Suggest, ids, edits }, out))
    }

    /// Remembers a change that Claude makes itself, and gives it an id. One that goes on with the request of the
    /// last one joins that, so the person takes back a request, not a call.
    pub fn note(
        &mut self,
        parts: &Parts,
        then: &Parts,
        edits: &[Edit],
        batch: Option<&str>,
    ) -> String {
        let names: BTreeSet<&str> = edits.iter().map(Edit::part).collect();
        let batch = batch.map(str::trim).filter(|batch| !batch.is_empty());
        // What somebody else changed in between would be lost with it.
        let goes_on = self.made.last_mut().filter(|last| {
            batch.is_some()
                && last.batch.as_deref() == batch
                && names.iter().all(|name| {
                    let known = last.before.contains_key(*name) || last.after.contains_key(*name);
                    !known || last.after.get(*name) == parts.get(*name)
                })
        });
        let id = if let Some(last) = goes_on {
            for name in &names {
                let known = last.before.contains_key(*name) || last.after.contains_key(*name);
                if let Some(part) = parts.get(*name).filter(|_| !known) {
                    last.before.insert(name.to_string(), part.clone());
                }
                match then.get(*name) {
                    Some(part) => last.after.insert(name.to_string(), part.clone()),
                    None => last.after.remove(*name),
                };
            }
            last.id.clone()
        } else {
            self.count += 1;
            let id = format!("c{}", self.count);
            self.made.push(Made {
                id: id.clone(),
                batch: batch.map(String::from),
                before: of(parts, &names),
                after: of(then, &names),
                model: Vec::new(),
            });
            if self.made.len() > MOST {
                self.made.remove(0);
            }
            id
        };
        let pages: Vec<&str> = then.keys().filter_map(|name| name.strip_prefix("pages/")).collect();
        let touched: BTreeSet<&str> = names
            .iter()
            .flat_map(|name| match split(name) {
                ("pages", id) => vec![id],
                ("widgets", _) => {
                    [parts, then].iter().filter_map(|p| Some(text(p.get(*name)?, "page"))).collect()
                }
                _ => Vec::new(),
            })
            .collect();
        let own: Vec<String> = pages
            .iter()
            .filter(|page| {
                self.is_own(parts, page) || touched.contains(*page) && self.is_open(parts, page)
            })
            .map(|page| page.to_string())
            .collect();
        self.building = own.into_iter().map(|page| (page.clone(), snapshot(then, &page))).collect();
        self.read(then, names);
        id
    }

    /// Notes what a change did to the model too: with the change that was noted last, or with the suggestions that hold it.
    /// The parts are those after it.
    pub fn with_model(&mut self, parts: &Parts, landed: &Landed, step: Option<Step>) {
        let Some(id) = landed.ids.last() else { return };
        match landed.way {
            Way::Direct => {
                if let Some(last) = self.made.last_mut() {
                    last.model.extend(step);
                }
            }
            Way::Suggest => {
                // An earlier suggestion that this one took the place of leaves it what it brought.
                let mut steps = self.settled(parts);
                steps.extend(step);
                self.beside.entry(id.clone()).or_default().extend(steps);
            }
        }
    }

    /// What came into the model with suggestions that are gone, which nobody needs to remember here any more.
    pub fn settled(&mut self, parts: &Parts) -> Vec<Step> {
        let is_open = |id: &String| parts.contains_key(&format!("suggestions/{id}"));
        let gone: Vec<String> = self.beside.keys().filter(|id| !is_open(id)).cloned().collect();
        gone.iter().filter_map(|id| self.beside.remove(id)).flatten().collect()
    }

    /// Writes all that it remembers of the dashboard again, after a metric got another name. What it has read only
    /// follows when Claude gave that name, since it has to hear of others.
    pub fn rewrite(&mut self, own: bool, edits: impl Fn(&Parts) -> Vec<Edit>) {
        let made = self.made.iter_mut().flat_map(|made| [&mut made.before, &mut made.after]);
        let all = made.chain(self.building.values_mut()).chain(own.then_some(&mut self.seen));
        for parts in all {
            let edits = edits(parts);
            apply(parts, &edits);
        }
    }

    /// Which lines of the model are its own once some were taken back: those of before and of now that are there still.
    pub fn lines_are(&mut self, before: &Lines, there: &Lines) {
        let all = before.iter().chain(&self.lines);
        let own = all.filter(|(key, text)| there.get(*key) == Some(*text));
        self.lines = own.map(|(key, text)| (key.clone(), text.clone())).collect();
    }

    /// Takes Claude's last change back, around what others changed since. With an `id`, only when that is the
    /// last one. The error is the end of a sentence.
    pub fn take_back(&mut self, parts: &Parts, id: Option<&str>) -> Result<Back, String> {
        let Some(last) = self.made.last() else {
            return Err("there is no change by the AI to take back.".into());
        };
        if let Some(id) = id.filter(|id| *id != last.id) {
            return Err(match self.made.iter().any(|made| made.id == id) {
                true => format!(
                    "`{}` came after `{id}` and may build on it. Take that one back first.",
                    last.id
                ),
                false => format!("there is no change `{id}` of yours to take back."),
            });
        }
        let made = self.made.pop().expect("there is a last one");
        let mut kept = false;
        let mut edits = diff(&made.after, &made.before);
        edits.retain(|edit| {
            let (now, left) = (parts.get(edit.part()), made.after.get(edit.part()));
            let as_left = match (edit, field_of(edit)) {
                (Edit::Remove { .. }, _) => {
                    // Where it is among the pages is no reason to keep it.
                    let but_order = |part: Option<&Part>| {
                        let mut part = part?.clone();
                        part.remove("order");
                        Some(part)
                    };
                    if now.is_none() {
                        return false;
                    }
                    but_order(now) == but_order(left)
                }
                (_, Some(field)) => {
                    now.is_some_and(|now| now.get(field) == left.and_then(|left| left.get(field)))
                }
                _ => now.is_none(),
            };
            kept |= !as_left;
            as_left
        });
        // No widget without its page, and no page without the widgets that others put there.
        let mut then = parts.clone();
        apply(&mut then, &edits);
        let there = |page: &str| then.contains_key(&format!("pages/{page}"));
        // Widgets that others made on this model still read it.
        let theirs = |name: &String| split(name).0 == "widgets" && !made.before.contains_key(name);
        let is_read = then.keys().any(theirs);
        let before = edits.len();
        edits.retain(|edit| match edit {
            Edit::Remove { part } => part
                .strip_prefix("pages/")
                .is_none_or(|page| widgets_on(&then, page).next().is_none()),
            Edit::Make { part, fields } => {
                split(part).0 != "widgets" || there(text(fields, "page"))
            }
            Edit::Set { field, value, .. } if field == "page" => value.as_str().is_some_and(there),
            Edit::Set { part, field, .. } | Edit::Unset { part, field } => {
                !(is_read && part == MAIN && field == "model")
            }
        });
        kept |= edits.len() != before;
        if edits.is_empty() && made.model.is_empty() {
            return Err(ALL_CHANGED.into());
        }
        let mut then = parts.clone();
        apply(&mut then, &edits);
        let own: Vec<String> =
            self.building.keys().filter(|page| self.is_own(parts, page)).cloned().collect();
        self.building = own
            .into_iter()
            .filter(|page| then.contains_key(&format!("pages/{page}")))
            .map(|page| (page.clone(), snapshot(&then, &page)))
            .collect();
        Ok(Back { id: made.id, edits, kept, model: made.model })
    }
}

/// A change as a suggestion has it.
fn as_change(parts: &Parts, edit: &Edit) -> Value {
    let part = edit.part();
    let mut change = Fields::from_iter([("part".to_string(), part.into())]);
    let whole = |fields: &Part| Value::Object(unflatten(split(part).0, fields));
    match edit {
        Edit::Make { fields, .. } => drop(change.insert("after".into(), whole(fields))),
        Edit::Remove { .. } => {
            change.insert("before".into(), parts.get(part).map(whole).unwrap_or_default());
        }
        Edit::Set { field, .. } | Edit::Unset { field, .. } => {
            change.insert("field".into(), field.as_str().into());
            if let Some(before) = parts.get(part).and_then(|part| part.get(field)) {
                change.insert("before".into(), before.clone());
            }
            if let Edit::Set { value, .. } = edit {
                change.insert("after".into(), value.clone());
            }
        }
    }
    change.into()
}

/// Puts edits of the dashboard as Claude proposes it into its suggestions: into one that is about the same thing
/// already, and the rest into a new one. The answer has the ids of these, and what to write.
fn suggest(
    parts: &Parts,
    edits: Vec<Edit>,
    wish: Wish,
) -> Result<(Vec<String>, Vec<Edit>), ToolError> {
    let mut open: Vec<(&String, Vec<Value>)> = parts
        .iter()
        .filter(|(name, part)| split(name).0 == "suggestions" && is_claudes(part))
        .map(|(name, part)| (name, changes(part).to_vec()))
        .collect();
    let mut new = Vec::new();
    for edit in &edits {
        let (part, field) = (edit.part(), field_of(edit));
        let mut held = false;
        for (_, all) in &mut open {
            // A part that is only suggested so far is written whole.
            let makes = |change: &Value| {
                change["part"] == part
                    && change.get("field").is_none()
                    && change["after"].is_object()
            };
            if !parts.contains_key(part)
                && let Some(at) = all.iter().position(makes)
            {
                held = true;
                let kind = split(part).0;
                let mut one = Parts::new();
                one.extend(
                    all[at]["after"]
                        .as_object()
                        .map(|after| (part.to_string(), flatten(kind, after))),
                );
                apply(&mut one, std::slice::from_ref(edit));
                match one.get(part) {
                    Some(fields) => all[at]["after"] = unflatten(kind, fields).into(),
                    None => drop(all.remove(at)),
                }
            } else if let Some(field) = field {
                let same = |change: &Value| change["part"] == part && change["field"] == field;
                if let Some(at) = all.iter().position(same) {
                    held = true;
                    let change = as_change(parts, edit);
                    match change.get("before") == change.get("after") {
                        true => drop(all.remove(at)),
                        false => all[at] = change,
                    }
                }
            } else if matches!(edit, Edit::Remove { .. }) {
                all.retain(|change| change["part"] != part);
            }
        }
        if !held {
            new.push(as_change(parts, edit));
        }
    }
    let (mut ids, mut out) = (Vec::new(), Vec::new());
    for (name, all) in open {
        if all == changes(&parts[name]) {
            continue;
        }
        if all.is_empty() {
            out.push(Edit::Remove { part: name.clone() });
            continue;
        }
        ids.push(split(name).1.to_string());
        out.push(Edit::Set { part: name.clone(), field: "changes".into(), value: all.into() });
    }
    if !new.is_empty() {
        if wish.reason.trim().is_empty() {
            return Err(no(
                "this lands as a suggestion, which needs a `reason`: one plain line on why, for the person.",
            ));
        }
        let mut fields = Part::from([
            ("author".into(), json!({ "kind": "claude", "name": AI_NAME })),
            ("createdAt".into(), canvas_talk::now_after(None).into()),
            ("reason".into(), wish.reason.trim().into()),
            ("changes".into(), new.into()),
        ]);
        if let Some(batch) = wish.batch.map(str::trim).filter(|batch| !batch.is_empty()) {
            fields.insert("batch".into(), batch.into());
        }
        let id = loop {
            let id = format!("s-{}{}", random(), random());
            if !parts.contains_key(&format!("suggestions/{id}")) {
                break id;
            }
        };
        out.push(Edit::Make { part: format!("suggestions/{id}"), fields });
        ids.push(id);
    }
    Ok((ids, out))
}

/// Takes away a suggestion of Claude's own that is still open.
pub fn withdraw(parts: &Parts, id: &str) -> Result<Vec<Edit>, ToolError> {
    let part = format!("suggestions/{id}");
    match parts.get(&part) {
        None => Err(no(format_args!("there is no open suggestion `{id}`."))),
        Some(one) if !is_claudes(one) => {
            Err(no(format_args!("`{id}` is not a suggestion of yours.")))
        }
        Some(_) => Ok(vec![Edit::Remove { part }]),
    }
}

/// What is at a page, in the words of the page.
pub fn named(parts: &Parts, page: Option<&str>) -> String {
    page.map_or("the dashboard", |page| page_title(parts, page)).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::asked::{add, change, change_pages};

    type Out = Result<(Landed, Vec<String>), ToolError>;

    /// A dashboard, and the desk of the Claude that works on it.
    struct Work(Parts, Desk);

    const WHY: Wish = Wish { mode: None, reason: "It reads better", batch: None };

    impl Work {
        fn new() -> Self {
            let part = |v: Value| -> Part { v.as_object().unwrap().clone().into_iter().collect() };
            let place = json!({ "x": 0, "y": 0, "w": 24, "h": 8 });
            let parts = Parts::from([
                (MAIN.into(), part(json!({ "title": "Shops" }))),
                ("pages/a".into(), part(json!({ "title": "A", "order": 1 }))),
                (
                    "widgets/w".into(),
                    part(json!({ "page": "a", "type": "words", "words": "Hi", "place": place })),
                ),
            ]);
            let mut desk = Desk::default();
            desk.read(&parts, [MAIN, "pages/a", "widgets/w"]);
            Self(parts, desk)
        }

        fn wrote(&mut self, out: Out) -> Out {
            if let Ok((landed, _)) = &out {
                apply(&mut self.0, &landed.edits);
            }
            assert_eq!(dash_model::problems(&self.0), [""; 0]);
            out
        }

        fn add(&mut self, args: Value) -> Out {
            let ask = |parts: &Parts| {
                add(parts, &args, &|_| false).map(|asked| (asked.then, asked.widgets))
            };
            let out = self.1.land(&self.0, WHY, true, ask);
            self.wrote(out)
        }

        fn change(&mut self, wish: Wish, args: Value) -> Out {
            let ask = |parts: &Parts| change(parts, &args).map(|asked| (asked.then, asked.widgets));
            let out = self.1.land(&self.0, wish, false, ask);
            self.wrote(out)
        }

        fn title(&mut self, id: &str, title: &str) -> Out {
            self.change(WHY, json!({ "widgets": [{ "id": id, "title": title }] }))
        }

        fn person(&mut self, part: &str, field: &str, value: Value) {
            self.0.get_mut(part).unwrap().insert(field.into(), value);
        }

        fn back(&mut self) -> Result<Back, String> {
            let back = self.1.take_back(&self.0, None)?;
            apply(&mut self.0, &back.edits);
            // As the tool does. What the person takes back on the page, Claude hears of.
            self.1.read(&self.0, back.edits.iter().map(Edit::part));
            assert_eq!(dash_model::problems(&self.0), [""; 0]);
            Ok(back)
        }

        fn suggestions(&self) -> Vec<&[Value]> {
            self.0
                .iter()
                .filter(|(name, _)| split(name).0 == "suggestions")
                .map(|(_, one)| changes(one))
                .collect()
        }
    }

    #[test]
    fn a_new_page_takes_shape_at_once_until_somebody_else_touches_it() {
        let mut work = Work::new();
        let args =
            json!({ "newPage": { "title": "New" }, "widgets": [{ "id": "n", "words": "One" }] });
        assert_eq!(work.add(args).unwrap().0.way, Way::Direct);
        assert_eq!(work.title("n", "Mine").unwrap().0.way, Way::Direct);
        assert_eq!(
            work.0["widgets/n"].get("aiTitle"),
            None,
            "only data has a title of its sentence"
        );
        // On the page of the person it is a suggestion.
        assert_eq!(work.title("w", "Better").unwrap().0.way, Way::Suggest);
        assert_eq!(work.0["widgets/w"].get("title"), None);
        work.person("widgets/n", "words", "Changed".into());
        assert_eq!(work.title("n", "Again").unwrap().0.way, Way::Suggest);
    }

    #[test]
    fn the_person_decides_how_changes_arrive() {
        let direct = Wish { mode: Some("direct"), ..WHY };
        let args = || json!({ "widgets": [{ "id": "w", "title": "T" }] });
        for (field, value, asks, says) in [
            ("mode", "direct", WHY, Ok(Way::Direct)),
            ("mode", "auto", direct, Ok(Way::Direct)),
            ("mode", "suggest", direct, Err("suggestions only")),
            ("state", "review", direct, Err("in review")),
            ("state", "review", WHY, Ok(Way::Suggest)),
            ("state", "approved", WHY, Err("approved")),
            ("mode", "auto", Wish::default(), Err("needs a `reason`")),
        ] {
            let mut work = Work::new();
            work.person(MAIN, field, value.into());
            work.1.read(&work.0, [MAIN]);
            match (work.change(asks, args()), says) {
                (Ok((landed, _)), Ok(way)) => assert_eq!(landed.way, way, "{field} {value}"),
                (Err(why), Err(words)) => assert!(why.0.contains(words), "{why}"),
                (out, _) => panic!("{field} {value}: {out:?}"),
            }
        }
        // Also a new page, when everything is to be suggested.
        let mut work = Work::new();
        work.person(MAIN, "mode", "suggest".into());
        let args = json!({ "newPage": { "title": "New" }, "widgets": [{ "words": "One" }] });
        assert_eq!(work.add(args).unwrap().0.way, Way::Suggest);
    }

    #[test]
    fn what_claude_did_not_read_is_not_written_over() {
        let mut work = Work::new();
        work.person("widgets/w", "title", "Theirs".into());
        let why = work.title("w", "Mine").unwrap_err().0;
        assert!(why.contains("somebody changed it") && why.contains("Theirs"), "{why}");
        // It has read it with that.
        assert!(work.title("w", "Mine").is_ok());
        // Another field of the same widget is no matter.
        work.person("widgets/w", "group", "g".into());
        assert!(work.title("w", "Mine too").is_ok());
        assert_eq!(
            work.1.changed_by_others(&work.0),
            [json!({ "part": "widgets/w", "field": "group", "now": "g" })]
        );
        assert_eq!(work.1.changed_by_others(&work.0), [Value::Null; 0]);
        work.1 = Desk::default();
        assert!(work.title("w", "Blind").unwrap_err().0.contains("not read this"));
    }

    #[test]
    fn a_change_goes_on_in_the_suggestion_that_it_is_about() {
        let mut work = Work::new();
        let args = json!({ "page": "a", "widgets": [{ "id": "n", "words": "One" }] });
        let (first, _) = work.add(args).unwrap();
        let place = json!({ "widgets": [{ "id": "n", "words": "Two", "place": { "y": 30 } }] });
        let (second, _) = work.change(WHY, place).unwrap();
        assert_eq!(first.ids, second.ids);
        let after = &work.suggestions()[0][0]["after"];
        assert_eq!((&after["words"], &after["place"]["y"]), (&json!("Two"), &json!(30)));

        work.title("w", "One").unwrap();
        work.title("w", "Two").unwrap();
        assert_eq!(work.suggestions().len(), 2);
        assert!(work.title("w", "Two").unwrap_err().0.contains("already"));
        // As it was: nothing is left to suggest.
        work.change(WHY, json!({ "widgets": [{ "id": "w", "title": null }] })).unwrap();
        work.change(WHY, json!({ "remove": ["n"] })).unwrap();
        assert_eq!(work.suggestions().len(), 0);

        work.title("w", "One").unwrap();
        work.change(WHY, json!({ "remove": ["w"] })).unwrap();
        let all = work.suggestions();
        assert_eq!((all.len(), all[0].len(), all[0][0].get("field")), (1, 1, None));
        assert!(work.title("w", "x").unwrap_err().0.contains("no widget"));
    }

    #[test]
    fn a_suggestion_does_when_it_is_accepted_what_the_call_said() {
        let mut work = Work::new();
        let args = json!({ "page": "a", "widgets": [{ "id": "n", "words": "One" }] });
        work.add(args.clone()).unwrap();
        let args = json!({ "pages": [{ "id": "a", "title": "Better" }], "title": "All" });
        let ask =
            |parts: &Parts| change_pages(parts, &args).map(|asked| (asked.then, asked.widgets));
        let out = work.1.land(&work.0, WHY, false, ask);
        work.wrote(out).unwrap();
        let then = proposed(&work.0);
        assert_eq!(
            (&then["pages/a"]["title"], &then[MAIN]["title"]),
            (&json!("Better"), &json!("All"))
        );
        assert!(then.contains_key("widgets/n"));
    }

    #[test]
    fn taking_back_leaves_what_others_did() {
        let mut work = Work::new();
        let direct = Wish { mode: Some("direct"), ..WHY };
        let start = work.0.clone();
        work.change(direct, json!({ "widgets": [{ "id": "w", "title": "T", "words": "New" }] }))
            .unwrap();
        work.person("widgets/w", "words", "Theirs".into());
        assert!(work.back().unwrap().kept);
        assert_eq!(work.0["widgets/w"]["words"], "Theirs");
        assert!(!work.0["widgets/w"].contains_key("title"));

        work.0 = start.clone();
        work.1.read(&start, ["widgets/w"]);
        work.change(direct, json!({ "remove": ["w"] })).unwrap();
        let back = work.back().unwrap();
        assert_eq!((back.kept, &work.0), (false, &start));
        assert_eq!(work.back().unwrap_err(), "there is no change by the AI to take back.");
    }

    #[test]
    fn a_page_stays_when_somebody_put_something_on_it() {
        let mut work = Work::new();
        let args =
            json!({ "newPage": { "title": "New" }, "widgets": [{ "id": "n", "words": "One" }] });
        work.add(args).unwrap();
        let mut theirs = work.0["widgets/n"].clone();
        theirs.insert("place".into(), json!({ "x": 0, "y": 40, "w": 8, "h": 8 }));
        work.0.insert("widgets/theirs".into(), theirs);
        let back = work.back().unwrap();
        assert!(back.kept && back.edits == [Edit::Remove { part: "widgets/n".into() }], "{back:?}");
    }

    #[test]
    fn one_request_goes_back_in_one() {
        let kpis = Wish { batch: Some("kpis"), ..WHY };
        let page =
            json!({ "newPage": { "title": "New" }, "widgets": [{ "id": "n", "words": "One" }] });
        let named = json!({ "widgets": [{ "id": "n", "title": "T" }] });
        let build = |work: &mut Work| {
            let ask = |parts: &Parts| {
                add(parts, &page, &|_| false).map(|asked| (asked.then, asked.widgets))
            };
            let out = work.1.land(&work.0, kpis, true, ask);
            work.wrote(out).unwrap().0.ids
        };

        let mut work = Work::new();
        let start = work.0.clone();
        let first = build(&mut work);
        assert_eq!(work.change(kpis, named.clone()).unwrap().0.ids, first);
        assert_eq!(work.1.undoes(), 1);
        // Without the word, it is a request of its own.
        work.title("n", "U").unwrap();
        assert_eq!(work.1.undoes(), 2);
        work.back().unwrap();
        work.back().unwrap();
        assert_eq!(work.0, start);

        // What the person did in between stays.
        let mut work = Work::new();
        build(&mut work);
        work.person("widgets/n", "words", "Two".into());
        work.1.read(&work.0, ["widgets/n"]);
        let direct = Wish { mode: Some("direct"), ..kpis };
        work.change(direct, named).unwrap();
        assert_eq!(work.1.undoes(), 2);
        work.back().unwrap();
        assert_eq!(work.0["widgets/n"]["words"], "Two");
    }

    #[test]
    fn changes_go_back_from_the_last_to_the_first() {
        let mut work = Work::new();
        let args =
            json!({ "newPage": { "title": "New" }, "widgets": [{ "id": "n", "words": "One" }] });
        let start = work.0.clone();
        let first = work.add(args).unwrap().0.ids;
        work.title("n", "T").unwrap();
        let why = work.1.take_back(&work.0, Some(&first[0])).unwrap_err();
        assert!(why.contains("`c2` came after `c1`"), "{why}");
        work.back().unwrap();
        // The page is still Claude's own.
        assert_eq!(work.title("n", "U").unwrap().0.way, Way::Direct);
        work.back().unwrap();
        work.back().unwrap();
        assert_eq!(work.0, start);
    }
}
