//! Changes to the metrics of a dashboard, for the page and for Claude alike. They go into the model file, all or none.
//! Where a metric gets another name, every sentence that speaks of it is written again, in each dashboard on this model.

use std::collections::{BTreeMap, BTreeSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
use std::sync::Arc;

use canvas_engine::Engine;
use canvas_engine::docs::is_project_path;
use canvas_model::canvas_metrics::{self as metrics, FieldName, Kind, Line, Model};
use canvas_model::{Edit, Entry, ModelFile, Renamed, Written};
use dash_model::{Edit as PartEdit, MAIN, Parts, split};
use dash_sentence::{Filter, Names, Sentence};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::live;
use crate::numbers::{self, names};
use crate::tools::ORIGIN_CLAUDE;
use crate::{DashboardModule, data, desk, drafting, rules, talk, text};

/// The columns of the tables of a model, by the names of the tables.
type Columns = Vec<(String, Vec<(String, Kind)>)>;

/// What takes a change back. The page keeps it as one step of undo, and hands it back as it is.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Back {
    edits: Vec<Edit>,
    /// What the lines that were changed say since. When one says something else by then, somebody changed it.
    holds: BTreeMap<String, Option<String>>,
    /// The marks of who verified a metric. They come back only when the whole file is as the change left it, since a
    /// mark is about everything that a metric is made of.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    marks: Vec<Edit>,
    left: String,
}

/// A change as it was made.
pub struct Made {
    pub file: ModelFile,
    pub back: Back,
    /// Metrics whose numbers can be different now.
    pub moved: Vec<String>,
    /// Dashboards that go on with the old name, since they could not be written.
    pub left_behind: Vec<String>,
    /// Whether the page needs the rows of its tables again.
    pub rows: bool,
}

fn key_of(name: &str) -> String {
    format!("metric {name}").to_lowercase()
}

/// The key of what a rename is about, and its key afterwards. A field keeps its table.
fn keys_of(what: Renamed, name: &str, to: &str) -> (String, String) {
    let field = |name: &str| format!("field {name}").to_lowercase();
    match (what, metrics::read_field(name)) {
        (Renamed::Field, Ok(own)) => {
            let new = FieldName { table: own.table.clone(), field: to.trim().into() };
            (field(&own.to_string()), field(&new.to_string()))
        }
        _ => (key_of(name), key_of(to.trim())),
    }
}

/// Every line of a model, by its key.
pub fn lines(file: &ModelFile) -> BTreeMap<String, String> {
    file.view().lines.into_iter().map(|line| (line.key, line.text)).collect()
}

fn hash(file: &ModelFile) -> String {
    let mut hasher = DefaultHasher::new();
    // A line that came and went can leave an empty one behind.
    file.text()
        .lines()
        .filter(|line| !line.trim().is_empty())
        .for_each(|line| line.hash(&mut hasher));
    format!("{:x}", hasher.finish())
}

/// The edits that take each of these back, the last one first, and the file after them.
fn inverse(file: &ModelFile, edits: &[Edit]) -> Result<(Vec<Edit>, ModelFile), String> {
    let (mut now, mut back) = (file.clone(), Vec::new());
    for edit in edits {
        let then = now.change(std::slice::from_ref(edit)).map_err(|why| why.to_string())?.file;
        let (was, is) = (lines(&now), lines(&then));
        let text = |key: &str| was.get(key).cloned().map(Written::Text);
        match edit {
            Edit::Add { .. } => {
                let new = is.keys().filter(|key| !was.contains_key(*key));
                back.extend(new.map(|key| Edit::Remove { key: key.clone() }));
            }
            Edit::Set { key, .. } => {
                let new = is.keys().find(|one| !was.contains_key(*one)).unwrap_or(key).clone();
                back.extend(text(key).map(|line| Edit::Set { key: new, line }));
            }
            Edit::Remove { key } => back.extend(text(key).map(|line| Edit::Add { line })),
            Edit::Rename { what, name, to } => {
                let own = match now.get(&keys_of(*what, name, to).0) {
                    Some(Entry::Metrics(Line::Metric(metric))) => {
                        (to.trim().into(), metric.name.clone())
                    }
                    Some(Entry::Metrics(Line::Field(line))) => {
                        let new = FieldName { field: to.trim().into(), ..line.name.clone() };
                        (new.to_string(), line.name.field.clone())
                    }
                    _ => (to.trim().into(), name.clone()),
                };
                back.push(Edit::Rename { what: *what, name: own.0, to: own.1 });
            }
            // A mark that goes comes back with the others that a change takes away: see `marks` in `Back`.
            Edit::Verify { metric, .. } => back.push(Edit::Unverify { metric: metric.clone() }),
            _ => {}
        }
        now = then;
    }
    back.reverse();
    Ok((back, now))
}

/// The lines that the edits are about, as they are called after them.
fn touched(edits: &[Edit], back: &[Edit]) -> BTreeSet<String> {
    let mut keys = BTreeSet::new();
    for edit in edits {
        match edit {
            Edit::Remove { key } => drop(keys.insert(key.clone())),
            Edit::Verify { metric, .. } => drop(keys.insert(key_of(metric))),
            Edit::Rename { what, name, to } => {
                let (old, new) = keys_of(*what, name, to);
                if keys.remove(&old) {
                    keys.insert(new);
                }
            }
            _ => {}
        }
    }
    keys.extend(back.iter().filter_map(|edit| match edit {
        Edit::Set { key, .. } | Edit::Remove { key } => Some(key.clone()),
        _ => None,
    }));
    keys
}

/// What the edits do to the file, and what takes them back. Nothing is written.
fn worked(file: &ModelFile, edits: &[Edit]) -> Result<(ModelFile, Back), String> {
    let changed = file.change(edits).map_err(|why| why.to_string())?;
    if let Some(problem) = changed.problems.first() {
        return Err(problem.to_string());
    }
    let (back, then) = inverse(file, edits)?;
    let now = lines(&then);
    let holds = touched(edits, &back).into_iter().map(|key| {
        let text = now.get(&key).cloned();
        (key, text)
    });
    let held: BTreeSet<String> = marks(&then).map(|(key, _)| key).collect();
    let marks = marks(file).filter(|(key, _)| !held.contains(key)).map(|(_, mark)| mark).collect();
    let back = Back { holds: holds.collect(), edits: back, marks, left: hash(&then) };
    Ok((then, back))
}

fn marks(file: &ModelFile) -> impl Iterator<Item = (String, Edit)> {
    file.view().lines.into_iter().filter_map(|line| {
        let mark = line.verified?;
        let Some(Entry::Metrics(Line::Metric(metric))) = line.parts else { return None };
        Some((line.key, Edit::Verify { metric: metric.name, by: mark.by, on: mark.on }))
    })
}

impl Back {
    /// What takes back all that `edits` did to these lines, from the file before and after them.
    pub fn between(before: &ModelFile, after: &ModelFile, edits: &[Edit]) -> Self {
        let (was, is) = (lines(before), lines(after));
        let mut keys = BTreeSet::new();
        for edit in edits {
            match edit {
                Edit::Add { line: Written::Text(text) } => {
                    keys.extend(Entry::read(text).ok().map(|entry| entry.key()));
                }
                Edit::Set { key, .. } | Edit::Remove { key } => drop(keys.insert(key.clone())),
                _ => {}
            }
        }
        let back = keys.iter().filter_map(|key| {
            let (key, line) = (key.clone(), was.get(key).cloned().map(Written::Text));
            match (line, is.contains_key(&key)) {
                (Some(line), true) => Some(Edit::Set { key, line }),
                (Some(line), false) => Some(Edit::Add { line }),
                (None, true) => Some(Edit::Remove { key }),
                (None, false) => None,
            }
        });
        let held: BTreeSet<String> = marks(after).map(|(key, _)| key).collect();
        let marks = marks(before).filter(|(key, _)| !held.contains(key));
        Self {
            edits: back.collect(),
            marks: marks.map(|(_, mark)| mark).collect(),
            holds: keys.into_iter().map(|key| (key.clone(), is.get(&key).cloned())).collect(),
            left: hash(after),
        }
    }

    /// As much of it as can go without harm to what others made since: a line that somebody changed stays, and so does one
    /// that a metric, a widget or a suggestion still needs. None when nothing can go. The flag says that something stays.
    fn without_harm(
        self,
        root: &Path,
        at: &str,
        file: &ModelFile,
        all: &[Parts],
        kept: &data::Kept,
    ) -> (Option<Self>, bool) {
        let mut needs = Needs::new(root, at, file, all, kept);
        // Nobody touched the model since, so every number becomes what it was before.
        needs.may_move = hash(file) == self.left;
        let whole = self.edits_on(file).is_ok() && needs.are_met(&self.edits);
        if whole {
            return (Some(self), false);
        }
        needs.may_move = false;
        // A new name goes with all that came with it, or not at all.
        if self.edits.iter().any(|edit| matches!(edit, Edit::Rename { .. })) {
            return (None, true);
        }
        let now = lines(file);
        let key_of = |edit: &Edit| match edit {
            Edit::Set { key, .. } | Edit::Remove { key } => Some(key.clone()),
            Edit::Add { line: Written::Text(text) } => Entry::read(text).ok().map(|one| one.key()),
            _ => None,
        };
        let mut left: Vec<(String, Edit)> = self
            .edits
            .iter()
            .filter_map(|edit| Some((key_of(edit)?, edit.clone())))
            .filter(|(key, _)| {
                self.holds.get(key).is_some_and(|text| now.get(key) == text.as_ref())
            })
            .collect();
        let (mut edits, mut holds): (Vec<Edit>, _) = (Vec::new(), BTreeMap::new());
        // One line can wait for another, such as a table for the metrics that count its rows.
        loop {
            let before = left.len();
            left.retain(|(key, edit)| {
                edits.push(edit.clone());
                let goes = needs.are_met(&edits);
                match goes {
                    true => drop(holds.insert(key.clone(), now.get(key).cloned())),
                    false => drop(edits.pop()),
                }
                !goes
            });
            if left.is_empty() || left.len() == before {
                break;
            }
        }
        let some = !edits.is_empty();
        (some.then_some(Self { edits, holds, marks: Vec::new(), left: String::new() }), true)
    }

    /// The edits for the file as it is now, unless somebody changed one of its lines since.
    fn edits_on(&self, file: &ModelFile) -> Result<Vec<Edit>, String> {
        let now = lines(file);
        if self.holds.iter().any(|(key, text)| now.get(key) != text.as_ref()) {
            return Err("Someone changed this metric since, so it stays as it is now.".into());
        }
        let mut edits = self.edits.clone();
        if hash(file) == self.left {
            edits.extend(self.marks.iter().cloned());
        }
        let marked: BTreeSet<String> = marks(file).map(|(key, _)| key).collect();
        edits.retain(
            |edit| !matches!(edit, Edit::Unverify { metric } if !marked.contains(&key_of(metric))),
        );
        if edits.is_empty() && !(self.edits.is_empty() && self.marks.is_empty()) {
            return Err(
                "Something in the metrics changed since, so the mark stays as it is now.".into()
            );
        }
        Ok(edits)
    }
}

/// What the dashboards on a model say of it, so that taking a line back breaks none of them.
pub struct Needs<'a> {
    file: &'a ModelFile,
    was: Option<Model>,
    /// None when the data cannot be read. Then nobody can tell what a sentence speaks of.
    columns: Option<Columns>,
    /// Those of the tables that can be read, where another one cannot.
    there: Columns,
    sentences: BTreeSet<String>,
    /// What stands in braces in the words.
    braces: BTreeSet<String>,
    /// The columns afterwards, where the edits change them too.
    then: Option<Columns>,
    /// Whether numbers may move.
    may_move: bool,
}

impl<'a> Needs<'a> {
    pub fn new(
        root: &Path,
        at: &str,
        file: &'a ModelFile,
        all: &[Parts],
        kept: &data::Kept,
    ) -> Self {
        let (mut sentences, mut braces) = (BTreeSet::new(), BTreeSet::new());
        for part in all.iter().flat_map(|parts| parts.values()) {
            sentences.extend(
                Some(text(part, "sentence")).filter(|own| !own.is_empty()).map(String::from),
            );
            braces.extend(dash_sentence::braces(text(part, "words")).map(String::from));
        }
        let was = file.metrics().ok();
        let (columns, there) = match &was {
            Some(model) if !sentences.is_empty() => {
                match data::columns_there(root, at, model, kept) {
                    (all, wrong) if wrong.is_empty() => (Some(all), Vec::new()),
                    (some, _) => (None, some),
                }
            }
            _ => (None, Vec::new()),
        };
        Self { file, was, columns, there, sentences, braces, then: None, may_move: false }
    }

    /// With the columns afterwards. The change may be what makes a file readable again, so here a table that cannot be
    /// read holds up nothing: a sentence that needs it does not work now either.
    pub fn with_columns(self, then: Columns) -> Self {
        let columns = self.columns.or(Some(self.there));
        Self { then: Some(then), columns, there: Vec::new(), ..self }
    }

    /// Whether the edits leave everything working that works now, and the numbers of others as they are.
    fn are_met(&mut self, edits: &[Edit]) -> bool {
        let Ok(changed) = self.file.change(edits) else { return false };
        let (Some(_), Ok(now)) = (&self.was, changed.file.metrics()) else { return false };
        if !changed.problems.is_empty() {
            return false;
        }
        // Without a link or with another calendar, a metric goes on and counts something else.
        let is_metric = |edit: &Edit| match edit {
            Edit::Set { key, .. } | Edit::Remove { key } => key.starts_with("metric "),
            _ => true,
        };
        let under: Vec<Edit> = edits.iter().filter(|edit| !is_metric(edit)).cloned().collect();
        let own: BTreeSet<&str> = edits
            .iter()
            .filter_map(|edit| match edit {
                Edit::Set { key, .. } | Edit::Remove { key } => key.strip_prefix("metric "),
                _ => None,
            })
            .collect();
        let moved = match under.is_empty() {
            true => Vec::new(),
            false => self.file.change(&under).map(|changed| changed.moved).unwrap_or_default(),
        };
        if moved.iter().any(|name| {
            !own.contains(&*name.to_lowercase())
                && now.metrics.iter().any(|metric| metric.name.eq_ignore_ascii_case(name))
        }) && !self.may_move
        {
            return false;
        }
        self.broken(edits).is_empty()
    }

    /// What the dashboards say that works now and would not after the edits.
    pub fn broken(&mut self, edits: &[Edit]) -> Vec<String> {
        if self.sentences.is_empty() && self.braces.is_empty() {
            return Vec::new();
        }
        let every = || self.sentences.iter().cloned().collect::<Vec<_>>();
        let Ok(changed) = self.file.change(edits) else { return every() };
        let (Some(was), Ok(now)) = (&self.was, changed.file.metrics()) else { return every() };
        let columns = match &self.columns {
            Some(columns) => columns.as_slice(),
            None if self.sentences.is_empty() => &[],
            None => return every(),
        };
        let still: Columns = self
            .then
            .as_deref()
            .unwrap_or(columns)
            .iter()
            .filter(|(table, _)| now.tables.iter().any(|one| one.name.eq_ignore_ascii_case(table)))
            .cloned()
            .collect();
        let (was, now) = (names(was, columns), names(&now, &still));
        let rewriter = Rewriter::new(&was, &now, edits);
        let reads = |text: &str, names: &Names| {
            dash_sentence::read(text, names)
                .is_ok_and(|sentence| dash_sentence::problems(&sentence, names).is_empty())
        };
        let works = |inner: &str, names: &Names, file: &ModelFile| {
            // The number that names go by, and the field where they are.
            let inner = match dash_sentence::ranked(inner) {
                Some(Ok(ranked)) if names.field(ranked.field).is_some() => ranked.metric,
                Some(_) => return false,
                None => inner,
            };
            names.meant(inner).is_some() || {
                let line = Written::Text(format!("shown_here = {inner}"));
                let changed = file.change(&[Edit::Add { line }]);
                changed.is_ok_and(|changed| changed.problems.is_empty())
            }
        };
        let said = self.sentences.iter().filter(|text| {
            reads(text, &was) && {
                let new = rewriter.sentence(text);
                !reads(new.as_deref().unwrap_or(text), &now)
            }
        });
        let counted = self.braces.iter().filter(|inner| {
            works(inner, &was, self.file) && {
                let new = rewriter.words(&format!("{{{inner}}}"));
                let new = new.as_deref().map_or(&***inner, |new| new.trim_matches(['{', '}']));
                !works(new, &now, &changed.file)
            }
        });
        said.chain(counted).cloned().collect()
    }
}

/// What a tool of the AI did to a model, for taking it back with the rest of its work.
#[derive(Clone, Debug)]
pub struct Step {
    pub at: String,
    pub back: Back,
    /// The lines that its drafts had there before.
    pub lines: drafting::Lines,
}

/// What to do with the model: a new change, or one that is taken back.
pub enum Wanted {
    Edits(Vec<Edit>),
    /// Verifies a metric, or takes the mark away. Only for a person who pressed the button.
    Mark(Edit),
    Back(Back),
}

/// Only what this version can take back in every place that it reaches.
fn allowed(edit: &Edit) -> bool {
    matches!(
        edit,
        Edit::Add { .. }
            | Edit::Set { .. }
            | Edit::Remove { .. }
            | Edit::Rename { what: Renamed::Metric | Renamed::Field, .. }
    )
}

/// What the metrics of the old model are called in the new one.
fn called_now(edits: &[Edit]) -> impl Fn(&str) -> String + '_ {
    move |name| {
        edits.iter().fold(name.to_string(), |now, edit| match edit {
            Edit::Rename { what: Renamed::Metric, name, to }
                if name.to_lowercase() == now.to_lowercase() =>
            {
                to.trim().to_string()
            }
            _ => now,
        })
    }
}

/// Whether a sentence can need other words: a metric is called something else, or two are called the same.
fn says_otherwise(was: &Model, now: &Model, called: impl Fn(&str) -> String) -> bool {
    // An input is spoken of like a metric.
    let all = |model: &Model| -> Vec<(String, Option<String>)> {
        let metrics = model.metrics.iter().map(|one| (one.name.clone(), one.label.clone()));
        let inputs = model.inputs.iter().map(|one| (one.name.clone(), one.label.clone()));
        metrics.chain(inputs).collect()
    };
    let (was, now) = (all(was), all(now));
    let shown = |all: &[(String, Option<String>)], name: &str| {
        let own = all.iter().find(|(one, _)| one.eq_ignore_ascii_case(name))?;
        let label = own.1.as_deref().unwrap_or(&own.0).to_lowercase();
        let same = |one: &&(String, Option<String>)| {
            [Some(&one.0), one.1.as_ref()]
                .into_iter()
                .flatten()
                .any(|word| word.to_lowercase() == label)
        };
        Some((own.clone(), all.iter().filter(same).count()))
    };
    was.iter().any(|(name, _)| {
        let now = shown(&now, &called(name));
        now.is_some() && now != shown(&was, name)
    })
}

/// A formula with the new names of its metrics.
fn formula(text: &str, renames: &[Edit]) -> Option<String> {
    let mut own = text.to_string();
    for edit in renames {
        let Edit::Rename { what, name, .. } = edit else { continue };
        // A metric has to be there, and a field need not.
        let line = if *what == Renamed::Metric { format!("{name} = 1\n") } else { String::new() };
        let file = ModelFile::read(&format!("{line}shown_here = {own}\n"));
        let changed = file.change(std::slice::from_ref(edit)).ok()?.file;
        let Some(Entry::Metrics(Line::Metric(metric))) = changed.get("metric shown_here") else {
            return None;
        };
        own = metric.is.to_string();
    }
    Some(own)
}

/// Writes what a dashboard says of its metrics again, where that is another text now.
struct Rewriter<'a> {
    was: &'a Names,
    now: &'a Names,
    /// Only the renames.
    renames: Vec<Edit>,
    labels: Vec<[String; 4]>,
    /// Whether something has another name. Otherwise a sentence that still reads stays as it is.
    is_renamed: bool,
}

impl<'a> Rewriter<'a> {
    fn new(was: &'a Names, now: &'a Names, edits: &[Edit]) -> Self {
        let called = called_now(edits);
        let labels = was.list().metrics.into_iter().filter_map(|old| {
            let new = now.metric(&called(&old.name))?;
            Some([old.name, new.name.clone(), old.label, new.shown().into()])
        });
        let labels: Vec<[String; 4]> = labels.collect();
        let renames: Vec<Edit> =
            edits.iter().filter(|edit| matches!(edit, Edit::Rename { .. })).cloned().collect();
        let named = labels.iter().any(|[name, new, label, shown]| name != new || label != shown);
        let is_renamed = named || !renames.is_empty();
        Self { was, now, renames, labels, is_renamed }
    }

    /// The new name for an old one, or the new label for an old label.
    fn word(&self, word: &str) -> Option<&str> {
        let word = word.trim();
        let find = |is: &dyn Fn(&str) -> bool| {
            let by_name = self.labels.iter().find(|[name, ..]| is(name)).map(|all| &all[1]);
            let by_label = || self.labels.iter().find(|[_, _, label, _]| is(label));
            by_name.or_else(|| by_label().map(|all| &all[3]))
        };
        let new = find(&|one| one == word)
            .or_else(|| find(&|one| one.to_lowercase() == word.to_lowercase()));
        new.map(String::as_str)
    }

    /// What a field is called now, when it is another name.
    fn field(&self, field: &str) -> Option<String> {
        let own = metrics::read_field(field).ok()?;
        let mut new = own.clone();
        for edit in &self.renames {
            let Edit::Rename { what: Renamed::Field, name, to } = edit else { continue };
            let is = metrics::read_field(name).is_ok_and(|old| {
                old.table.to_lowercase() == new.table.to_lowercase()
                    && old.field.to_lowercase() == new.field.to_lowercase()
            });
            if is {
                new.field = to.trim().into();
            }
        }
        (new != own).then(|| new.to_string())
    }

    fn sentence(&self, text: &str) -> Option<String> {
        let mut own = dash_sentence::read(text, self.was).ok()?;
        let before = dash_sentence::text(&own, self.was).ok()?;
        let name = |name: &mut String| {
            let new = self.labels.iter().find(|[old, ..]| old.eq_ignore_ascii_case(name));
            if let Some([_, new, ..]) = new {
                name.clone_from(new);
            }
        };
        let field = |field: &mut String| {
            if let Some(new) = self.field(field) {
                *field = new;
            }
        };
        let within = |text: &mut String| {
            if let Some(new) = formula(text, &self.renames) {
                *text = new;
            }
        };
        let filters = match &mut own {
            Sentence::Show(show) => {
                for metric in &mut show.metrics {
                    match &mut metric.is {
                        Some(is) => within(is),
                        None => name(&mut metric.metric),
                    }
                    if let Some(per) = &mut metric.per {
                        field(&mut per.field);
                    }
                }
                for group in show.by.iter_mut().chain(&mut show.each) {
                    field(&mut group.field);
                    if let Some(by) = group.top.as_mut().and_then(|top| top.by.as_mut()) {
                        name(by);
                    }
                }
                Some(&mut show.filters)
            }
            Sentence::Filter(control) => {
                field(&mut control.by.field);
                Some(&mut control.filters)
            }
            Sentence::Set(set) => {
                name(&mut set.input);
                None
            }
        };
        for filter in filters.into_iter().flatten() {
            match filter {
                Filter::Formula { formula } => within(formula),
                Filter::Field(own) => {
                    field(&mut own.field);
                    own.with.iter_mut().for_each(name);
                }
                Filter::All { .. } => {}
            }
        }
        let after = dash_sentence::text(&own, self.now).ok().filter(|after| *after != before)?;
        // Where a table is gone, the same words can still mean the column of another one.
        let reads = |text: &str| {
            dash_sentence::read(text, self.now)
                .is_ok_and(|own| dash_sentence::problems(&own, self.now).is_empty())
        };
        let stays = reads(text) && !(self.is_renamed && reads(&after));
        (!stays).then_some(after)
    }

    /// A metric or a formula within words, when it is another text now.
    fn counted(&self, inner: &str) -> Option<String> {
        // A formula that nothing changes in stays as somebody wrote it.
        let new = self.word(inner).filter(|new| *new != inner.trim()).map(String::from);
        new.or_else(|| {
            let was = formula(inner, &[]).filter(|_| self.word(inner).is_none())?;
            formula(inner, &self.renames).filter(|new| *new != was)
        })
    }

    /// Words with metrics in braces: `Revenue is {gap} against target.`
    fn words(&self, text: &str) -> Option<String> {
        let (mut out, mut rest) = (String::new(), text);
        while let Some((before, (inner, after))) =
            rest.split_once('{').and_then(|(before, rest)| Some((before, rest.split_once('}')?)))
        {
            let new = match dash_sentence::ranked(inner) {
                Some(Ok(own)) => {
                    let (field, metric) = (self.field(own.field), self.counted(own.metric));
                    (field.is_some() || metric.is_some()).then(|| {
                        let field = field.as_deref().unwrap_or(own.field);
                        let metric = metric.as_deref().unwrap_or(own.metric);
                        dash_sentence::Ranked { field, metric, ..own }.to_string()
                    })
                }
                _ => self.counted(inner),
            };
            out.push_str(before);
            out.push('{');
            out.push_str(new.as_deref().unwrap_or(inner));
            out.push('}');
            rest = after;
        }
        out.push_str(rest);
        (out != text).then_some(out)
    }

    fn edits(&self, parts: &Parts) -> Vec<PartEdit> {
        let mut edits = Vec::new();
        for (name, part) in parts.iter().filter(|(name, _)| split(name).0 == "widgets") {
            let set = |field: &str, value: Value| PartEdit::Set {
                part: name.clone(),
                field: field.into(),
                value,
            };
            if let Some(new) = self.sentence(text(part, "sentence")) {
                edits.push(set("sentence", new.into()));
            }
            if let Some(new) = self.words(text(part, "words")) {
                edits.push(set("words", new.into()));
            }
            let ignores = part.get("ignores").and_then(Value::as_array);
            if let Some(ignores) = ignores {
                let new = |one: &Value| self.field(one.as_str()?).map(Value::from);
                if ignores.iter().any(|one| new(one).is_some()) {
                    let all = ignores.iter().map(|one| new(one).unwrap_or_else(|| one.clone()));
                    edits.push(set("ignores", all.collect()));
                }
            }
            // A color rule names the metric of a column, and maybe that of its limit.
            let rules = part.get("chart.shade.rules").and_then(Value::as_array);
            if let Some(rules) = rules {
                let new = |line: &Value| {
                    let line = line.as_str()?;
                    rules::renamed(line, |name| {
                        self.word(name).filter(|new| *new != name).map(String::from)
                    })
                };
                let news: Vec<_> = rules.iter().map(new).collect();
                if news.iter().any(Option::is_some) {
                    let all = news.into_iter().zip(rules);
                    let all = all.map(|(new, was)| new.map_or_else(|| was.clone(), Value::from));
                    edits.push(set("chart.shade.rules", all.collect()));
                }
            }
            // How the cells of a column are drawn goes by the name of its metric.
            for (field, value) in part {
                let Some(word) = field.strip_prefix("chart.cells.") else { continue };
                if let Some(new) = self.word(word).filter(|new| *new != word) {
                    edits.push(PartEdit::Unset { part: name.clone(), field: field.clone() });
                    edits.push(set(&format!("chart.cells.{new}"), value.clone()));
                }
            }
        }
        edits
    }
}

/// The path of the model that a dashboard names, or why there is none.
pub fn path_in(parts: &Parts) -> Result<Option<String>, String> {
    let model = parts.get(MAIN).map(|main| text(main, "model")).unwrap_or_default();
    match model {
        "" => Ok(None),
        model if is_project_path(model) && model.ends_with(".model") => Ok(Some(model.into())),
        _ => Err("The model of this dashboard is not a file in this project.".into()),
    }
}

struct Changed {
    made: Made,
    names: Option<(Names, Names)>,
    edits: Vec<Edit>,
}

fn change(root: &Path, at: &str, wanted: &Wanted, kept: &data::Kept) -> Result<Changed, String> {
    let file = canvas_model::disk::read(root, at)
        .map_err(|err| format!("`{at}` cannot be read: {err}."))?
        .ok_or_else(|| format!("The data model `{at}` is not here."))?;
    let edits = match wanted {
        Wanted::Edits(edits) if edits.iter().all(allowed) => edits.clone(),
        Wanted::Mark(edit) => vec![edit.clone()],
        Wanted::Edits(_) => return Err("The page cannot change this yet.".into()),
        Wanted::Back(back) => back.edits_on(&file)?,
    };
    let (then, back) = worked(&file, &edits)?;
    // Before anything is written, since a name that changed in only one of two places breaks the page.
    let names = match (file.metrics(), then.metrics()) {
        (Ok(was), Ok(now))
            if edits
                .iter()
                .any(|edit| matches!(edit, Edit::Rename { what: Renamed::Field, .. }))
                || says_otherwise(&was, &now, called_now(&edits)) =>
        {
            let columns = data::columns(root, at, &was, kept).map_err(|wrong| {
                format!(
                    "The name was not changed, since the data cannot be read. {}",
                    wrong.join(" ")
                )
            })?;
            let new = data::columns(root, at, &now, kept).unwrap_or_else(|_| columns.clone());
            Some((names(&was, &columns), names(&now, &new)))
        }
        // A second field of the same name, and a widget has to say which one it means.
        (Ok(was), Ok(now))
            if (&was.tables, &was.links, &was.fields) != (&now.tables, &now.links, &now.fields) =>
        {
            let columns = |model: &Model| data::columns(root, at, model, kept).ok();
            let both = columns(&was).zip(columns(&now));
            both.map(|(old, new)| (names(&was, &old), names(&now, &new)))
        }
        _ => None,
    };
    // What a column holds decides how its file is read.
    let read = |file: &ModelFile| file.metrics().ok().map(|model| (model.tables, model.columns));
    let rows = read(&file) != read(&then);
    let changed = canvas_model::disk::change(root, at, &edits).map_err(|err| err.to_string())?;
    let made =
        Made { file: changed.file, back, moved: changed.moved, left_behind: Vec::new(), rows };
    Ok(Changed { made, names, edits })
}

impl DashboardModule {
    /// Changes the model at `at`, and what the dashboards on it say of the metrics that are called something else now.
    pub async fn change_model(
        &self,
        engine: &Arc<Engine>,
        at: &str,
        wanted: Wanted,
        origin: &'static str,
    ) -> Result<Made, String> {
        let (root, path, kept) = (self.root.clone(), at.to_string(), self.kept.clone());
        let done = tokio::task::spawn_blocking(move || change(&root, &path, &wanted, &kept)).await;
        let Changed { mut made, names, edits } =
            done.map_err(|_| "The model could not be changed.".to_string())??;
        let Some((was, now)) = names else { return Ok(made) };
        let rewriter = Rewriter::new(&was, &now, &edits);
        let root = self.root.clone();
        let all = tokio::task::spawn_blocking(move || talk::dashboards(&root)).await;
        for path in all.unwrap_or_default() {
            let Ok(parts) = self.now(engine, &path) else { continue };
            if path_in(&parts).ok().flatten().as_deref() != Some(at) {
                continue;
            }
            // What Claude remembers of it follows too, so that its work can still be taken back.
            if let Some(desk) = self.desks.lock().unwrap().get_mut(&path) {
                desk.rewrite(origin == ORIGIN_CLAUDE, |parts| rewriter.edits(parts));
            }
            if rewriter.edits(&parts).is_empty() {
                continue;
            }
            let saved = async {
                let live = self.live(engine, &path).await.map_err(|err| err.0)?;
                // As it is now, since opening it can take a moment.
                let edits = rewriter.edits(&live::read(live.doc()).0);
                live::write(live.doc(), origin, &edits);
                engine.docs.flush(&live.key).await.map_err(|err| format!("{err:#}"))
            };
            if let Err(err) = saved.await {
                crate::log!("{path} keeps the old name of a metric: {err}");
                made.left_behind.push(path);
            }
        }
        Ok(made)
    }

    /// Takes back what Claude did to models, the last step first. The answer says whether anything went, and whether
    /// something stays because somebody changed it since or still needs it.
    pub async fn take_model_back(
        &self,
        engine: &Arc<Engine>,
        path: &str,
        steps: Vec<Step>,
    ) -> (bool, bool) {
        let (mut some, mut kept) = (false, false);
        for Step { at, back, lines: before } in steps.into_iter().rev() {
            if back.edits.is_empty() {
                continue;
            }
            let (module, own, model_at) = (self.clone(), engine.clone(), at.clone());
            let work = move || {
                let all: Vec<Parts> = module.on_model(&own, &model_at);
                let file = canvas_model::disk::read(&module.root, &model_at).ok()??;
                Some(back.without_harm(&module.root, &model_at, &file, &all, &module.kept))
            };
            // Without the file there is nothing of it left to take back.
            let Ok(Some((back, stays))) = tokio::task::spawn_blocking(work).await else { continue };
            kept |= stays;
            let Some(back) = back else { continue };
            match self.change_model(engine, &at, Wanted::Back(back), ORIGIN_CLAUDE).await {
                Ok(made) => {
                    some = true;
                    if let Some(desk) = self.desks.lock().unwrap().get_mut(path) {
                        desk.lines_are(&before, &lines(&made.file));
                    }
                    self.clear_model(engine, &at, &made.file);
                }
                Err(why) => {
                    crate::log!("{at} keeps a change by the AI: {why}");
                    kept = true;
                }
            }
        }
        (some, kept)
    }

    /// The dashboards on a model as they are now, and as Claude suggests them.
    pub fn on_model(&self, engine: &Engine, at: &str) -> Vec<Parts> {
        let all = talk::dashboards(&self.root).into_iter();
        all.filter_map(|path| self.now(engine, &path).ok())
            .filter(|parts| path_in(parts).ok().flatten().as_deref() == Some(at))
            .flat_map(|parts| [desk::proposed(&parts), parts])
            .collect()
    }

    /// Removes a model that has nothing in it and that no dashboard names.
    fn clear_model(&self, engine: &Engine, at: &str, file: &ModelFile) {
        let is_empty = |file: &ModelFile| file.text().trim() == ModelFile::new().text().trim();
        if is_empty(file)
            && self.on_model(engine, at).is_empty()
            && canvas_model::disk::read(&self.root, at)
                .ok()
                .flatten()
                .is_some_and(|now| is_empty(&now))
        {
            let _ = std::fs::remove_file(self.root.join(at));
        }
    }
}

/// Whether a dashboard still shows something of the tables and worked out fields that these edits remove, or another line
/// of the model needs one of the fields.
pub fn shows_tables(
    root: &Path,
    at: &str,
    edits: &[Edit],
    all: &[Parts],
    kept: &data::Kept,
) -> bool {
    let gone = |edit: &Edit| match edit {
        Edit::Remove { key } if key.starts_with("table ") || key.starts_with("field ") => {
            Some(key.clone())
        }
        _ => None,
    };
    let gone: Vec<String> = edits.iter().filter_map(gone).collect();
    if gone.is_empty() {
        return false;
    }
    let Ok(Some(file)) = canvas_model::disk::read(root, at) else { return false };
    // Another name for the field changes every line that speaks of it.
    let was = lines(&file);
    let goes =
        |key: &String| edits.iter().any(|e| matches!(e, Edit::Remove { key: k } if k == key));
    let is_needed = |key: &String| {
        let Some(Entry::Metrics(Line::Field(line))) = file.get(key) else { return false };
        let (name, to) = (line.name.to_string(), "\u{1}".to_string());
        let changed = file.change(&[Edit::Rename { what: Renamed::Field, name, to }]);
        let Ok(now) = changed.map(|changed| lines(&changed.file)) else { return false };
        was.iter().any(|(own, text)| own != key && !goes(own) && now.get(own) != Some(text))
    };
    if gone.iter().any(is_needed) {
        return true;
    }
    !Needs::new(root, at, &file, all, kept).are_met(edits)
}

/// What Claude asked for, checked on the files.
pub struct Planned {
    pub edits: Vec<Edit>,
    /// What each metric is made of, what uses it, and its number now.
    pub about: Value,
}

/// The line that a name stands for: a metric, an input or a scenario.
fn named(file: &ModelFile, name: &str) -> String {
    let keys = ["metric", "input", "scenario"]
        .map(|kind| format!("{kind} {}", name.trim()).to_lowercase());
    let there = keys.iter().find(|key| file.get(key).is_some());
    there.unwrap_or(&keys[0]).clone()
}

/// Works out a call of `change_metrics` for the dashboards on this model. The error says everything that is wrong.
pub fn plan(
    root: &Path,
    at: &str,
    args: &Value,
    all: &[Parts],
    kept: &data::Kept,
) -> Result<Planned, String> {
    let texts = |key: &str| {
        args[key].as_array().into_iter().flatten().filter_map(Value::as_str).map(String::from)
    };
    let file = canvas_model::disk::read(root, at)
        .map_err(|err| format!("`{at}` cannot be read: {err}."))?
        .ok_or_else(|| format!("The model `{at}` is not here."))?;
    let mut edits: Vec<Edit> = Vec::new();
    let mut own: BTreeSet<String> = BTreeSet::new();
    // What is there already, by its key, with its name.
    let mut there: BTreeMap<String, String> = BTreeMap::new();
    for one in args["rename"].as_array().into_iter().flatten() {
        let [name, to]: [String; 2] =
            ["name", "to"].map(|key| one[key].as_str().unwrap_or_default().into());
        there.insert(key_of(&name), name.clone());
        own.insert(key_of(&to));
        edits.push(Edit::Rename { what: Renamed::Metric, name, to });
    }
    let renamed = file.change(&edits).map_err(|why| why.to_string())?.file;
    for text in texts("metrics") {
        let line = ModelFile::read(&text);
        if let Some(problem) = line.problems().iter().find(|one| one.at.is_some()) {
            return Err(format!("`{text}`: {problem}"));
        }
        let is_one =
            |key: &str| ["metric ", "input ", "scenario "].iter().any(|kind| key.starts_with(kind));
        let Some((key, _)) = lines(&line).into_iter().find(|(key, _)| is_one(key)) else {
            // A line of the model all the same, which only a draft brings.
            return Err(if line.text().trim() != ModelFile::new().text().trim() {
                format!(
                    "`{text}` is a line of the model, and no metric. `change_metrics` has metrics, inputs and scenarios only. Tables, links, \
                     fields, hierarchies and what a column holds go with change_model."
                )
            } else {
                format!("`{text}` is no metric: write a name, `=` and a formula.")
            });
        };
        let line = Written::Text(text);
        match renamed.get(&key) {
            Some(Entry::Metrics(Line::Metric(metric))) => {
                there.insert(key.clone(), metric.name.clone());
                edits.push(Edit::Set { key: key.clone(), line });
            }
            Some(_) => {
                there.insert(key.clone(), key.clone());
                edits.push(Edit::Set { key: key.clone(), line });
            }
            _ => edits.push(Edit::Add { line }),
        }
        own.insert(key);
    }
    for name in texts("remove") {
        let key = named(&renamed, &name);
        edits.push(Edit::Remove { key: key.clone() });
        there.insert(key, name);
    }
    if edits.is_empty() {
        return Err("Give `metrics`, `rename` or `remove`.".into());
    }
    let changed = file.change(&edits).map_err(|why| why.to_string())?;
    if let Some(problem) = changed.problems.first() {
        return Err(problem.to_string());
    }
    if !there.is_empty() && args["confirmed"] != true {
        let others = changed.moved.iter().filter(|name| !own.contains(&key_of(name)));
        let others: Vec<&str> = others.map(String::as_str).collect();
        let also = match &others[..] {
            [] => String::new(),
            _ => format!(" The numbers of {} change with it.", others.join(", ")),
        };
        return Err(format!(
            "This changes what is there already: {}.{also} Do it only when the person asked for that, with \
             `confirmed: true`. Otherwise add a metric under another name.",
            there.values().map(String::as_str).collect::<Vec<_>>().join(", ")
        ));
    }
    let removed: Vec<Edit> =
        edits.iter().filter(|edit| matches!(edit, Edit::Remove { .. })).cloned().collect();
    if !removed.is_empty() {
        let mut needs = Needs::new(root, at, &renamed, all, kept);
        let shown = removed.iter().filter(|edit| !needs.are_met(std::slice::from_ref(edit)));
        let shown: Vec<&str> = shown
            .filter_map(|edit| match edit {
                Edit::Remove { key } => Some(key.split_once(' ')?.1),
                _ => None,
            })
            .collect();
        // Another metric that goes along, or gets another formula, no longer needs it.
        if !shown.is_empty()
            && !needs.are_met(&edits[args["rename"].as_array().map_or(0, Vec::len)..])
        {
            return Err(format!(
                "Something still shows {}. Change or remove those widgets first.",
                shown.join(", ")
            ));
        }
    }
    let model = changed.file.metrics().map_err(|problem| problem.to_string())?;
    let mut loaded = data::load(root, at, &model).map_err(|wrong| wrong.join(" "))?;
    let described: Vec<_> =
        model.metrics.iter().map(|metric| loaded.engine.describe(metric)).collect();
    let (mut about, mut wrong) = (Vec::new(), Vec::new());
    for (metric, one) in model.metrics.iter().zip(&described) {
        if !own.contains(&key_of(&metric.name)) {
            continue;
        }
        if let Some(problem) = &one.problem {
            let why = format!("The metric {}: {problem}", metric.name);
            wrong.push(crate::drafting::over_a_link(why));
            continue;
        }
        let used = described.iter().filter(|other| {
            other.uses.iter().any(|name| name.to_lowercase() == metric.name.to_lowercase())
        });
        let question = json!({ "metrics": [metric.name] });
        let answer = serde_json::from_value(question).ok().and_then(|question| {
            let answer = loaded.engine.ask(&question).ok()?;
            serde_json::to_value(answer.rows).ok()
        });
        about.push(json!({
            "name": metric.name,
            "label": metric.label,
            "madeOf": one.uses,
            "usedIn": used.map(|other| other.name.as_str()).collect::<Vec<_>>(),
            "now": answer.map(|rows| rows[0][0].clone()),
        }));
    }
    if !wrong.is_empty() {
        return Err(wrong.join(" "));
    }
    let shown = model.metrics.iter().filter(|metric| own.contains(&key_of(&metric.name)));
    let sources = numbers::sources(&mut loaded.engine, at, shown);
    let mut out = json!({ "model": at, "metrics": about, "sources": sources });
    if let Some(all) = numbers::what_if(&model) {
        out["whatIf"] = all;
    }
    let was = lines(&file);
    // To put one back as it was.
    let before: Vec<&String> = there.keys().filter_map(|key| was.get(key)).collect();
    if !before.is_empty() {
        out["before"] = json!(before);
    }
    if !loaded.notes.is_empty() {
        out["notes"] = json!(loaded.notes);
    }
    Ok(Planned { edits, about: out })
}
