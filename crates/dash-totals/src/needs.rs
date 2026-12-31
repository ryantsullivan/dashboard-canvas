//! What a page has to know of its tables, so that everything that it can ask has an answer.
//!
//! For each table that numbers come from, this finds the fields that divide it, the conditions that split it, and what
//! has to be added up. Nothing else goes into the file.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use canvas_metrics::{
    Aggregate, Asked, Code, Engine, Expr, Filter, Metric, Model, Problem, Question, Result,
    read_formula,
};

use crate::ask::{CLICKS, Level, Page};
use crate::shape::{Shape, chain};
use crate::walk::{
    FieldName, conditions, counted, each, fields, for_each, has_input, is_calendar, is_made,
    is_scenario, key, low, of_metric,
};

/// The engine with all rows, and what it has said of formulas so far.
pub(crate) struct Source<'a> {
    pub engine: &'a mut Engine,
    pub shape: &'a Shape,
    said: HashMap<String, Rc<Said>>,
}

/// The tables that a formula takes from, and the fields that can divide all of it.
pub(crate) struct Said {
    pub homes: Vec<String>,
    pub fields: HashSet<FieldName>,
}

impl<'a> Source<'a> {
    pub fn new(engine: &'a mut Engine, shape: &'a Shape) -> Source<'a> {
        Source { engine, shape, said: HashMap::new() }
    }

    pub fn describe(&mut self, x: &Expr) -> Rc<Said> {
        let key = key(x);
        if let Some(said) = self.said.get(&key) {
            return said.clone();
        }
        let metric = metric("asked", x.clone());
        let found = self.engine.describe(&metric);
        let field = |text: &String| canvas_metrics::read_field(text).ok().map(|f| low(&f));
        let said = Rc::new(Said {
            homes: found.tables.iter().map(|t| t.to_lowercase()).collect(),
            fields: found.fields.iter().filter_map(field).collect(),
        });
        self.said.insert(key, said.clone());
        said
    }
}

pub(crate) fn metric(name: &str, is: Expr) -> Metric {
    Metric { name: name.into(), is, label: None, format: None, good: None, note: None }
}

/// The formula of something asked for.
pub(crate) fn formula(asked: &Asked) -> Result<Expr> {
    match asked {
        Asked::Named(name) => Ok(Expr::Name(name.clone())),
        Asked::Own(own) => read_formula(&own.is),
    }
}

/// A formula and every metric in it, each once.
pub(crate) fn with_metrics(model: &Model, x: &Expr) -> (Vec<Expr>, Vec<Metric>) {
    let (mut all, mut used): (Vec<Expr>, Vec<Metric>) = (vec![x.clone()], Vec::new());
    let mut at = 0;
    while at < all.len() {
        let mut names = Vec::new();
        // The name in COUNT(Orders) is that of a table.
        fn look(x: &Expr, names: &mut Vec<String>) {
            let mut tables = Vec::new();
            each(x, &mut |x| match x {
                Expr::Aggregate { .. } => tables.extend(counted(x).map(std::ptr::from_ref)),
                Expr::Name(name) if !tables.contains(&std::ptr::from_ref(x)) => {
                    names.push(name.clone());
                }
                _ => {}
            });
        }
        look(&all[at], &mut names);
        for name in names {
            let same = |m: &&Metric| m.name.to_lowercase() == name.to_lowercase();
            if used.iter().any(|m| same(&m)) {
                continue;
            }
            if let Some(metric) = model.metrics.iter().find(same) {
                used.push(metric.clone());
                all.push(metric.is.clone());
            }
        }
        at += 1;
    }
    (all, used)
}

/// A condition that a table can answer with yes or no, row by row. The file has the answer, and not what it is about.
#[derive(Clone, Debug)]
pub(crate) struct Flag {
    pub key: String,
    pub filter: Filter,
    /// As somebody would read it.
    pub says: String,
    pub fields: Vec<FieldName>,
    /// The table whose rows it is about.
    pub table: String,
}

/// Something that is added up for each total.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Sum {
    pub what: Aggregate,
    pub of: Expr,
    pub key: String,
    pub table: String,
}

/// One question of the page that has an answer.
pub(crate) struct Asking {
    pub id: String,
    pub question: Question,
    pub metrics: Vec<Expr>,
    pub homes: Vec<String>,
    /// The fields that can divide all of it.
    pub fields: HashSet<FieldName>,
    pub ignores: bool,
    /// It follows nothing that is picked in another widget.
    pub no_clicks: bool,
    /// The fields that it leaves out, under each of their names.
    pub leaves: HashSet<FieldName>,
    /// Its groups, and for each what its values open into. The first is the group itself.
    pub chains: Vec<Vec<Level>>,
    pub still: bool,
    /// It has a median, or something else that cannot be added up, so its answers are saved.
    pub saved: bool,
    /// Only what is picked elsewhere can need saved answers. Everything else is added up.
    pub adds: bool,
    /// It asks about time, if only by what it is compared with.
    timed: bool,
}

#[derive(Default)]
pub(crate) struct Needs {
    pub askings: Vec<Asking>,
    /// By their place among the askers, since the words of one widget can ask for several numbers.
    pub refused: Vec<(usize, Problem)>,
    /// What divides each table that numbers come from.
    pub wants: HashMap<String, HashSet<FieldName>>,
    /// The tables that keep their days.
    pub days: HashSet<String>,
    /// Dates with a time that are asked for as they are, and not only by their day.
    pub whole: HashSet<FieldName>,
    pub flags: Vec<Flag>,
    pub sums: Vec<Sum>,
    /// The metrics that the page speaks of.
    pub metrics: Vec<Metric>,
}

/// A condition with the tables that it is put to.
struct Said1 {
    key: String,
    filter: Filter,
    fields: Vec<FieldName>,
    homes: Vec<String>,
}

#[derive(Default)]
struct Found {
    conditions: Vec<Said1>,
    by: Vec<(String, FieldName)>,
    sums: Vec<Sum>,
    timed: bool,
    /// Tables that something is cut by.
    cuts: Vec<String>,
    /// Something in it cannot be put together from totals, whatever is added up.
    needs_rows: bool,
}

fn look(source: &mut Source, x: &Expr, found: &mut Found) {
    let inputs: Vec<String> =
        source.engine.model().inputs.iter().map(|input| input.name.to_lowercase()).collect();
    let is_input = |name: &str| inputs.contains(&name.to_lowercase());
    match x {
        // A customer who bought in two months is one, so this does not follow from smaller totals.
        Expr::Aggregate { what, of, by, filter, .. } if for_each(x, &is_input) => {
            let homes = source.describe(x).homes.clone();
            let counted = (*what == Aggregate::CountUnique).then_some(&**of);
            let fields = by.iter().map(low).chain(counted.into_iter().flat_map(fields));
            for field in fields {
                found.timed |= is_calendar(&field) || source.shape.is_date(&field);
                found.by.extend(homes.iter().map(|home| (home.clone(), field.clone())));
            }
            found.needs_rows = true;
            if counted.is_none() {
                look(source, of, found);
            }
            for own in filter.iter().flat_map(|x| conditions(x)) {
                if of_metric(own, &is_input) {
                    look(source, own, found);
                } else {
                    found.conditions.push(condition(own, homes.clone()));
                }
            }
        }
        Expr::Aggregate { what, of, by, filter, .. } => {
            let Some(home) = source.describe(x).homes.first().cloned() else { return };
            found.by.extend(by.iter().map(|field| (home.clone(), low(field))));
            found.timed |= matches!(what, Aggregate::Last | Aggregate::First);
            for own in filter.iter().flat_map(|x| conditions(x)) {
                found.conditions.push(condition(own, vec![home.clone()]));
            }
            let sum = Sum { what: *what, of: (**of).clone(), key: key(of), table: home };
            if !found.sums.contains(&sum) {
                found.sums.push(sum);
            }
        }
        Expr::Where(inner, filter) => {
            let homes = source.describe(inner).homes.clone();
            for own in conditions(filter) {
                found.conditions.push(condition(own, homes.clone()));
            }
            look(source, inner, found);
        }
        Expr::At(inner, _) | Expr::Over(inner, _) => {
            found.timed = true;
            look(source, inner, found);
        }
        Expr::UpTo(inner, table) => {
            found.timed = true;
            found.cuts.push(table.to_lowercase());
            look(source, inner, found);
        }
        // Somebody counts for several stages, and what is open for every day until it ends.
        Expr::Reaching(inner, _) | Expr::OpenUntil(inner, _) => {
            found.timed |= matches!(x, Expr::OpenUntil(..));
            found.needs_rows = true;
            look(source, inner, found);
        }
        Expr::Minus(x) | Expr::Not(x) | Expr::IsBlank(x) | Expr::In(x, _) => look(source, x, found),
        Expr::Of(x, _) | Expr::ShareOf(x, _) => look(source, x, found),
        Expr::Two(_, a, b) => {
            look(source, a, found);
            look(source, b, found);
        }
        Expr::Between(x, a, b) => [x, a, b].iter().for_each(|x| look(source, x, found)),
        Expr::Call(_, args) => args.iter().for_each(|x| look(source, x, found)),
        _ => {}
    }
}

fn condition(x: &Expr, homes: Vec<String>) -> Said1 {
    Said1 { key: key(x), filter: Filter::Parts(x.clone()), fields: fields(x), homes }
}

/// The key under which a picked value is a flag.
pub(crate) fn picked_key(picked: &canvas_metrics::Picked) -> String {
    let mut is: Vec<String> = picked.is.iter().map(value_key).collect();
    is.sort_unstable();
    is.dedup();
    format!("{} {:?} {}", low(&picked.field), picked.each, is.join(" "))
}

/// One text for a value, however it was written.
pub(crate) fn value_key(value: &serde_json::Value) -> String {
    use serde_json::Value as Json;
    match value {
        Json::Object(map) => match map.get("from").or(map.get("name")) {
            Some(value) => value_key(value),
            None => match (map.get("least"), map.get("below")) {
                (None, None) => value.to_string(),
                // A range.
                ends => {
                    let end = |end: Option<&Json>| end.map(value_key).unwrap_or_default();
                    format!("{}..{}", end(ends.0), end(ends.1))
                }
            },
        },
        Json::Number(n) => n.as_f64().map_or_else(|| n.to_string(), |x| x.to_string()),
        value => value.to_string(),
    }
}

/// The conditions of a question, one by one.
pub(crate) fn parts_of(filter: &Filter) -> Result<Vec<Filter>> {
    let parts = |x: &Expr| conditions(x).into_iter().map(|x| Filter::Parts(x.clone())).collect();
    Ok(match filter {
        Filter::Text(text) => parts(&read_formula(text)?),
        Filter::Parts(x) => parts(x),
        Filter::Picked(_) => vec![filter.clone()],
    })
}

/// How a condition is known, and the fields that it is about.
pub(crate) fn filter_key(filter: &Filter) -> (String, Vec<FieldName>) {
    match filter {
        Filter::Picked(picked) => (picked_key(picked), vec![low(&picked.field)]),
        Filter::Parts(x) => (key(x), fields(x)),
        Filter::Text(text) => (text.clone(), Vec::new()),
    }
}

/// These can be put together from smaller totals. The others need every row.
pub(crate) fn adds_up(what: Aggregate) -> bool {
    use Aggregate::*;
    matches!(what, Sum | Average | Min | Max | Count | Last | First)
}

impl Asking {
    /// Whether it leaves out what is picked in these fields: `leavesOut` in `clicks/`.
    pub fn leaves_out(&self, shape: &Shape, levels: &[Level]) -> bool {
        let is_left =
            |level: &Level| shape.same(level).iter().any(|one| self.leaves.contains(&one.field));
        self.ignores || !self.leaves.is_empty() && levels.iter().any(is_left)
    }
}

impl Needs {
    pub fn of(
        source: &mut Source,
        levels: &[Vec<FieldName>],
        page: &Page,
        ticked: &HashSet<String>,
    ) -> Needs {
        let mut needs = Needs::default();
        for (at, asker) in page.askers.iter().enumerate() {
            match read(source, levels, asker) {
                Ok(asking) => needs.askings.push(asking),
                Err(problem) => needs.refused.push((at, problem)),
            }
        }
        // What can be picked anywhere on the page, and by whom.
        let mut sources: Vec<(Option<usize>, Level)> = Vec::new();
        for (i, asking) in needs.askings.iter().enumerate().filter(|(_, one)| !one.still) {
            sources.extend(asking.chains.iter().flatten().map(|level| (Some(i), level.clone())));
        }
        for held in &page.filters {
            sources.push((None, Level { field: low(&held.field), each: held.each }));
        }

        let model = source.engine.model().clone();
        let mut said: Vec<Said1> = Vec::new();
        for i in 0..needs.askings.len() {
            let asking = &needs.askings[i];
            let mut found = Found::default();
            for x in &asking.metrics {
                let (all, used) = with_metrics(&model, x);
                for x in &all {
                    look(source, x, &mut found);
                }
                for metric in used {
                    if !needs.metrics.iter().any(|m| m.name == metric.name) {
                        needs.metrics.push(metric);
                    }
                }
            }
            let mut own: HashSet<FieldName> =
                asking.chains.iter().flatten().map(|level| level.field.clone()).collect();
            for (from, level) in &sources {
                if *from != Some(i)
                    && !(from.is_some() && asking.no_clicks)
                    && !asking.leaves_out(source.shape, std::slice::from_ref(level))
                    && let Some(way) = way(source.shape, level, &asking.fields)
                {
                    own.insert(way.field);
                }
            }
            for filter in asking.question.filters.iter().flat_map(parts_of).flatten() {
                // For whom it holds goes by everything else that is filtered.
                if matches!(filter, Filter::Parts(Expr::By(..))) {
                    found.needs_rows = true;
                    continue;
                }
                let (key, fields) = filter_key(&filter);
                if fields.iter().any(is_scenario) {
                    continue;
                }
                found.conditions.push(Said1 { key, filter, fields, homes: asking.homes.clone() });
            }
            // A sale counts under each tag of its customer, so what is by tag does not add up.
            let shape = source.shape;
            let is_many = |homes: &[String], field: &FieldName| {
                homes.iter().any(|home| shape.is_many(home, field))
            };
            let is_shown = |field: &FieldName| {
                asking.chains.iter().flatten().any(|level| level.field == *field)
            };
            let far = own.iter().filter(|field| is_many(&asking.homes, field));
            let (shown, picked): (Vec<_>, Vec<_>) = far.partition(|field| is_shown(field));
            found.needs_rows |= !shown.is_empty();
            let follows_many = !picked.is_empty();
            found.conditions.retain(|one| {
                let is_far = one.fields.iter().any(|field| is_many(&one.homes, field));
                found.needs_rows |= is_far;
                !is_far
            });
            own.retain(|field| !is_many(&asking.homes, field));
            found.by.retain(|(home, field)| !shape.is_many(home, field));
            // How many different shops there are is known where the shops are.
            let is_there =
                |of: &Expr| matches!(of, Expr::Field(field) if own.contains(&low(field)));
            let saved = found.needs_rows
                || found.sums.iter().any(|sum| {
                    !adds_up(sum.what) && !(sum.what == Aggregate::CountUnique && is_there(&sum.of))
                });
            let dated = |field: &FieldName| source.shape.is_date(field);
            let timed = found.timed
                || own.iter().any(dated)
                || found.conditions.iter().any(|one| one.fields.iter().any(dated));
            let asking = &mut needs.askings[i];
            asking.timed = timed;
            asking.saved = saved || follows_many;
            asking.adds = !saved;
            // The rows behind a median are found by what divides them, once they are in the file.
            if saved && !asking.homes.iter().any(|home| ticked.contains(home)) {
                continue;
            }
            let homes = asking.homes.clone();
            for home in homes.iter().chain(&found.cuts) {
                let wants = needs.wants.entry(home.clone()).or_default();
                if homes.contains(home) {
                    wants.extend(own.iter().filter(|field| !is_made(field)).cloned());
                }
                if timed && source.shape.dates.contains_key(home) {
                    needs.days.insert(home.clone());
                }
            }
            for (home, field) in found.by {
                needs.wants.entry(home).or_default().insert(field);
            }
            needs.whole.extend(plain_dates(source.shape, &found.conditions, &needs.askings[i]));
            for sum in found.sums {
                if !needs.sums.contains(&sum) {
                    needs.sums.push(sum);
                }
            }
            for one in found.conditions {
                match said.iter_mut().find(|own| own.key == one.key) {
                    Some(own) => {
                        for home in one.homes {
                            if !own.homes.contains(&home) {
                                own.homes.push(home);
                            }
                        }
                    }
                    None => said.push(one),
                }
            }
        }
        needs.settle(source, said);
        needs
    }

    /// Which conditions become flags, and which fields come with others.
    fn settle(&mut self, source: &mut Source, mut said: Vec<Said1>) {
        for (home, wants) in &mut self.wants {
            if self.days.contains(home) {
                wants.extend(source.shape.dates.get(home).cloned());
            }
        }
        loop {
            self.follow_links(source.shape);
            // A condition about fields that are there anyway stays as it is.
            let is_there = |one: &Said1| {
                one.homes.iter().all(|home| {
                    let wants = self.wants.get(home);
                    let has = |f: &FieldName| is_made(f) || wants.is_some_and(|w| w.contains(f));
                    one.fields.iter().all(has)
                })
            };
            let missing = said.iter().position(|one| !is_there(one) && !self.is_flag(&one.key));
            let Some(at) = missing else { return };
            let one = said.swap_remove(at);
            match flag_of(source, &one) {
                Some(flag) => self.flags.push(flag),
                None => {
                    for home in &one.homes {
                        let fields = one.fields.iter().filter(|f| !is_made(f)).cloned();
                        self.wants.entry(home.clone()).or_default().extend(fields);
                    }
                    continue;
                }
            }
            for home in &one.homes {
                let flag = self.flags[self.flags.len() - 1].field();
                self.wants.entry(home.clone()).or_default().insert(flag);
            }
        }
    }

    fn is_flag(&self, key: &str) -> bool {
        self.flags.iter().any(|flag| flag.key == key)
    }

    /// A key that is there brings the row that it leads to, since the two count as one field.
    fn follow_links(&mut self, shape: &Shape) {
        for wants in self.wants.values_mut() {
            loop {
                let ends = shape.links.iter().filter(|way| way.fits).flat_map(|way| &way.ends);
                let new = ends.filter(|(from, to)| wants.contains(from) && !wants.contains(to));
                let new: Vec<FieldName> = new.map(|(_, to)| to.clone()).collect();
                if new.is_empty() {
                    break;
                }
                wants.extend(new);
            }
        }
    }
}

impl Flag {
    /// The field that stands for it while the tables are made smaller. No table has a name like this.
    pub fn field(&self) -> FieldName {
        FieldName { table: self.table.clone(), field: format!("\u{1}{}", self.key) }
    }
}

/// The field by which an asker follows a level: the first of the same that it can be divided by.
pub(crate) fn way(shape: &Shape, level: &Level, fields: &HashSet<FieldName>) -> Option<Level> {
    shape.same(level).into_iter().find(|one| fields.contains(&one.field))
}

fn read(source: &mut Source, levels: &[Vec<FieldName>], asker: &crate::Asker) -> Result<Asking> {
    let question = &asker.question;
    source.engine.ask(&Question { limit: Some(1), ..question.clone() })?;
    let metrics = question.metrics.iter().map(formula).collect::<Result<Vec<_>>>()?;
    let mut homes: Vec<String> = Vec::new();
    let mut fields: Option<HashSet<FieldName>> = None;
    for x in &metrics {
        let said = source.describe(x);
        // An input beside what it moves is the same for every group.
        if said.homes.is_empty() && has_input(x) {
            continue;
        }
        for home in &said.homes {
            if !homes.contains(home) {
                homes.push(home.clone());
            }
        }
        fields = Some(match fields {
            Some(all) => all.intersection(&said.fields).cloned().collect(),
            None => said.fields.clone(),
        });
    }
    if homes.is_empty() && !metrics.iter().any(has_input) {
        return Err(Problem::new(Code::NoData, "This number does not come from any rows."));
    }
    let fields = fields.unwrap_or_default();
    let shown: Vec<Level> = question.by.iter().map(level_of).collect();
    let opens = |level: &Level| {
        if asker.still {
            return vec![level.clone()];
        }
        chain(levels, &shown, level, &|field| fields.contains(field))
    };
    let chains = shown.iter().map(opens).collect();
    // One that cannot be read is no field that anything is filtered by.
    let left = asker.leaves.iter().filter_map(|field| canvas_metrics::read_field(field).ok());
    let left = left.map(|field| Level { field: low(&field), each: None });
    let leaves = left.flat_map(|level| source.shape.same(&level)).map(|one| one.field).collect();
    Ok(Asking {
        id: asker.id.clone(),
        question: question.clone(),
        metrics,
        homes,
        fields,
        ignores: asker.ignores,
        no_clicks: asker.ignores || asker.leaves.iter().any(|field| field == CLICKS),
        leaves,
        chains,
        still: asker.still,
        saved: false,
        adds: false,
        timed: false,
    })
}

pub(crate) fn level_of(group: &canvas_metrics::Group) -> Level {
    match group {
        canvas_metrics::Group::Field(field) => Level { field: low(field), each: None },
        // One in ranges is the column that stands for them, see `ranges.rs`.
        canvas_metrics::Group::With(with) => Level { field: low(&with.field), each: with.each },
    }
}

/// Dates with a time that are compared or shown with their time.
fn plain_dates(shape: &Shape, conditions: &[Said1], asking: &Asking) -> Vec<FieldName> {
    let bare = asking.chains.iter().flatten().filter(|level| level.each.is_none());
    let all = conditions.iter().flat_map(|one| &one.fields).chain(bare.map(|level| &level.field));
    all.filter(|f| shape.kinds.get(f) == Some(&canvas_metrics::Kind::DateTime)).cloned().collect()
}

/// A condition as a yes or no of one table's rows. None when it is about a date that numbers go by, since an earlier
/// time moves those, when no table has all of its fields, or when a reader can move what it compares with.
fn flag_of(source: &mut Source, one: &Said1) -> Option<Flag> {
    let shape = source.shape;
    if matches!(&one.filter, Filter::Parts(x) if has_input(x)) {
        return None;
    }
    if one.fields.is_empty() || one.fields.iter().any(|field| shape.is_date(field)) {
        return None;
    }
    let has_all = |table: &&String| {
        let reach = shape.reach(table);
        one.fields.iter().all(|field| reach.contains(&field.table))
    };
    let table = one.fields.iter().map(|field| &field.table).find(has_all)?.clone();
    // A value of the source that is an error makes every number that it is asked for an error, and has to stay one.
    let count = Question {
        metrics: vec![Asked::Own(canvas_metrics::Own {
            name: "rows".into(),
            is: count_of(shape, &table).to_string(),
        })],
        filters: vec![one.filter.clone()],
        ..Question::default()
    };
    let answer = source.engine.ask(&count).ok()?;
    if !matches!(answer.rows.first()?.first()?, canvas_metrics::Value::Number(_)) {
        return None;
    }
    let says = match &one.filter {
        Filter::Text(text) => text.clone(),
        Filter::Parts(x) => x.to_string(),
        Filter::Picked(picked) => {
            let is: Vec<String> = picked.is.iter().map(value_key).collect();
            format!("{} is {}", picked.field, is.join(" or "))
        }
    };
    let (key, filter) = (one.key.clone(), one.filter.clone());
    Some(Flag { key, filter, says, fields: one.fields.clone(), table })
}

/// `COUNT(Sales)`, under the name that the table has.
pub(crate) fn count_of(shape: &Shape, table: &str) -> Expr {
    let own = shape.columns.get(table).and_then(|columns| columns.first());
    let name = own.map_or_else(|| table.to_string(), |field| shape.name(field).table);
    Expr::Aggregate {
        what: Aggregate::Count,
        of: Box::new(Expr::Name(name)),
        part: None,
        by: Vec::new(),
        filter: None,
    }
}
