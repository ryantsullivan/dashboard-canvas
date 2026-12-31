//! From a dashboard with its rows to what goes into the file.

use std::collections::{BTreeMap, HashMap, HashSet};

use canvas_metrics::{
    Code, Column as AnswerColumn, ColumnData, Engine, FieldName, Group, GroupWith, Model, Problem,
    Question, Ranges, Result, TableData, Value,
};
use serde_json::Value as Json;

use crate::answers::{FEW, save};
use crate::ask::{Dashboard, Page, Ticked};
use crate::book::Book;
use crate::bytes;
use crate::needs::{Needs, Source, adds_up};
use crate::personal::{Personal, personal};
use crate::ranges::{InRanges, in_columns, name_of, stands_for};
use crate::report::*;
use crate::shape::Shape;
use crate::shrink::{Holds, Shrunk, Small, column, every_row, rows_of, shrink};
use crate::totals::{Head, Totals, metrics_key, unfiltered_key};
use crate::walk::low;
use crate::worked::{count as rows_in, results_of, values_of, worked_out};

/// Everything that the file needs of the data, and what to say before saving.
pub struct Kept {
    pub pages: Vec<KeptPage>,
    pub rows: Vec<KeptRows>,
    pub report: Report,
}

/// The totals of one page. A page is narrowed by itself, so it needs those of no other.
pub struct KeptPage {
    pub id: String,
    /// Compressed with gzip. It goes into the file as base64.
    pub packed: Vec<u8>,
    plain: Vec<u8>,
}

/// The rows of a table that somebody ticked.
pub struct KeptRows {
    pub table: String,
    pub packed: Vec<u8>,
    plain: Vec<u8>,
}

impl KeptPage {
    /// What [`Totals::open`] takes, once it is unpacked.
    pub fn plain(&self) -> &[u8] {
        &self.plain
    }

    pub fn open(&self, rows: &[KeptRows]) -> Result<Totals> {
        let rows: Vec<&[u8]> = rows.iter().map(|one| &one.plain[..]).collect();
        Totals::open(&self.plain, &rows)
    }
}

impl KeptRows {
    pub fn plain(&self) -> &[u8] {
        &self.plain
    }
}

struct Whole<'a> {
    dashboard: &'a Dashboard,
    tables: HashMap<String, &'a TableData>,
    /// The fields that the model works out from others, as tables under the same names.
    worked: &'a [TableData],
    ticked: HashSet<String>,
    /// The first word of every name that is made up here. No column of the source begins with it.
    prefix: String,
    ranges: &'a [InRanges],
}

impl<'a> Whole<'a> {
    /// A column of the source, or one that the model works out.
    fn column(&self, field: &FieldName) -> Option<&'a ColumnData> {
        let table = self.tables.get(&field.table.to_lowercase())?;
        let more = self.worked.iter().filter(|one| one.name == table.name);
        let mut all = more.flat_map(|one| &one.columns).chain(&table.columns);
        all.find(|column| column.name.to_lowercase() == field.field.to_lowercase())
    }

    /// What a column looks like. One that only repeats another looks like that one, whatever its name.
    fn personal(&self, field: &FieldName, column: &ColumnData) -> Option<Personal> {
        let mut seen = vec![low(field)];
        let mut found = personal(&field.table, column);
        let mut at = 0;
        while at < seen.len() && found.is_none() {
            if at > 0 {
                found = self.column(&seen[at]).and_then(|one| personal(&seen[at].table, one));
            }
            let line = self.dashboard.model.fields.iter().find(|one| low(&one.name) == seen[at]);
            for one in line.into_iter().flat_map(|line| results_of(&line.is)) {
                if !seen.contains(&one) {
                    seen.push(one);
                }
            }
            at += 1;
        }
        found
    }
}

/// Makes the totals of every page. `ticked` rows go in beside them, and no others.
pub fn keep(dashboard: &Dashboard) -> Result<Kept> {
    match in_ranges(dashboard)? {
        Some((dashboard, ranges)) => keep_all(&dashboard, &ranges),
        None => keep_all(dashboard, &[]),
    }
}

/// The dashboard with a column beside each field that some widget has in ranges, and its questions about those.
fn in_ranges(dashboard: &Dashboard) -> Result<Option<(Dashboard, Vec<InRanges>)>> {
    let askers = || dashboard.pages.iter().flat_map(|page| &page.askers);
    let mut wanted: Vec<(FieldName, Ranges)> = Vec::new();
    for group in askers().flat_map(|asker| &asker.question.by) {
        if let Group::With(GroupWith { field, ranges: Some(ranges), .. }) = group {
            let is_new =
                |(own, asked): &(FieldName, Ranges)| low(own) != low(field) || asked != ranges;
            if wanted.iter().all(is_new) {
                wanted.push((field.clone(), *ranges));
            }
        }
    }
    if wanted.is_empty() {
        return Ok(None);
    }
    let mut engine = engine_of(&dashboard.model, &dashboard.tables)?;
    let mut made = dashboard.clone();
    let mut all: Vec<InRanges> = Vec::new();
    for (field, asked) in wanted {
        let is_home = |one: &&mut TableData| one.name.eq_ignore_ascii_case(&field.table);
        let Some(table) = made.tables.iter_mut().find(is_home) else { continue };
        let group = GroupWith { field: field.clone(), each: None, ranges: Some(asked) };
        // What cannot stand in ranges is refused with its question.
        let Ok(answer) = engine.ask(&Question {
            metrics: vec![rows_in(&table.name, None)],
            by: vec![Group::With(group)],
            ..Question::default()
        }) else {
            continue;
        };
        let Some(AnswerColumn::Field { ranges: Some(settled), .. }) = answer.columns.first() else {
            continue;
        };
        let (settled, Some(width)) = (*settled, settled.width) else { continue };
        let mut one = InRanges { field: field.clone(), asked, settled, column: field };
        // The same ranges can be asked for in two ways, such as by their width and by leaving it to the engine.
        let same = |own: &&InRanges| low(&own.field) == low(&one.field) && own.settled == settled;
        if let Some(own) = all.iter().find(same) {
            one.column = own.column.clone();
            all.push(one);
            continue;
        }
        let ranges = answer.rows.iter().filter_map(|row| match row.first() {
            Some(Value::Range(ends)) => Some((ends[1], stands_for(ends, width)?)),
            _ => None,
        });
        let ranges: Vec<_> = ranges.collect();
        let place = |value: Value| match value {
            Value::Number(n) => {
                let is_below = |(below, _): &(Option<_>, _)| {
                    below.is_some_and(|below| !n.compare(below).is_lt())
                };
                let at = ranges.partition_point(is_below);
                ranges.get(at).map_or(Value::Blank, |(_, first)| Value::Number(*first))
            }
            other => other,
        };
        let values = values_of(&mut engine, &table.name, &one.field)?;
        let values: Vec<Value> = values.into_iter().map(place).collect();
        let mut name = name_of(&one.field.field, &settled);
        let taken =
            |name: &str| table.columns.iter().any(|own| own.name.eq_ignore_ascii_case(name));
        while taken(&name) {
            name.push('_');
        }
        table.columns.push(column(name.clone(), canvas_metrics::Kind::Number, &values));
        one.column = FieldName { table: table.name.clone(), field: name };
        all.push(one);
    }
    for asker in made.pages.iter_mut().flat_map(|page| &mut page.askers) {
        asker.question = in_columns(&all, &asker.question, &|_| true);
        let left = |one: &&InRanges| {
            let own = |field: &String| {
                canvas_metrics::read_field(field).is_ok_and(|field| low(&field) == low(&one.field))
            };
            asker.leaves.iter().any(own)
        };
        let left: Vec<String> = all.iter().filter(left).map(|one| one.column.to_string()).collect();
        asker.leaves.extend(left);
    }
    Ok(Some((made, all)))
}

fn keep_all(dashboard: &Dashboard, ranges: &[InRanges]) -> Result<Kept> {
    let mut engine = engine_of(&dashboard.model, &dashboard.tables)?;
    let worked = worked_out(&mut engine, &dashboard.tables)?;
    let mut shape = Shape::new(&mut engine, &dashboard.tables, &worked);
    shape.ranges = ranges.iter().map(|one| (low(&one.column), one.settled)).collect();
    let mut prefix = "kept".to_string();
    let columns = || dashboard.tables.iter().chain(&worked).flat_map(|table| &table.columns);
    while columns().any(|column| column.name.to_lowercase().starts_with(&prefix)) {
        prefix.push('_');
    }
    let whole = Whole {
        dashboard,
        tables: dashboard.tables.iter().map(|table| (table.name.to_lowercase(), table)).collect(),
        worked: &worked,
        ticked: dashboard.rows.iter().map(|one| one.table.to_lowercase()).collect(),
        prefix,
        ranges,
    };
    let mut source = Source::new(&mut engine, &shape);
    let mut report = Report::default();
    let mut rows = Vec::new();
    for ticked in &dashboard.rows {
        let (kept, own) = ticked_rows(&mut source, &whole, ticked)?;
        rows.push(kept);
        report.rows.push(own);
    }
    let mut pages = Vec::new();
    for page in &dashboard.pages {
        let (kept, own) = one_page(&mut source, &whole, page)?;
        pages.push(kept);
        report.pages.push(own);
    }
    let sizes = report.pages.iter().map(|one| one.bytes);
    report.bytes = sizes.chain(report.rows.iter().map(|one| one.bytes)).sum();
    report.large = report.bytes > LARGE;
    report.warnings = warnings(&report);
    Ok(Kept { pages, rows, report })
}

fn ticked_rows(
    source: &mut Source,
    whole: &Whole,
    ticked: &Ticked,
) -> Result<(KeptRows, RowsReport)> {
    let key = ticked.table.to_lowercase();
    let Some(table) = whole.tables.get(&key) else {
        let message = format!("There is no table {}.", ticked.table);
        return Err(Problem::new(Code::UnknownName, message));
    };
    let fields: Vec<FieldName> =
        ticked.columns.iter().map(|field| source.shape.name(&low(field))).collect();
    if fields.is_empty() {
        let message = format!("Pick at least one column of {}.", table.name);
        return Err(Problem::new(Code::Unsupported, message));
    }
    let mut values: Vec<Vec<Value>> = vec![Vec::with_capacity(rows_of(table)); fields.len()];
    every_row(source, &key, &fields, &[], &mut |row| {
        for (value, all) in row.into_iter().zip(&mut values) {
            all.push(value);
        }
    })?;
    let mut data = TableData { name: table.name.clone(), columns: Vec::new() };
    let mut sizes = Vec::new();
    for (field, values) in fields.iter().zip(values) {
        let kind = source.shape.kinds.get(&low(field)).copied();
        let mut own =
            column(field.field.clone(), kind.unwrap_or(canvas_metrics::Kind::Text), &values);
        let personal = whole.personal(field, &own);
        let is_own = field.table.eq_ignore_ascii_case(&table.name);
        own.name = if is_own { field.field.clone() } else { field.to_string() };
        sizes.push(ColumnSize { name: own.name.clone(), bytes: size_of(&own)?, personal });
        data.columns.push(own);
    }
    let rows = rows_of(&data);
    let plain = bytes::write(&fields, std::slice::from_ref(&data))?;
    let packed = bytes::pack(&plain);
    let report = RowsReport {
        table: table.name.clone(),
        rows,
        columns: sizes,
        bytes: bytes::in_html(packed.len()),
    };
    Ok((KeptRows { table: table.name.clone(), packed, plain }, report))
}

/// What one column adds to the file.
fn size_of(column: &ColumnData) -> Result<usize> {
    let table = TableData { name: String::new(), columns: vec![column.clone()] };
    Ok(bytes::in_html(bytes::pack(&bytes::write((), &[table])?).len()))
}

/// The columns that somebody can tick, with what each would add to the file. Those that the model works out are among
/// them, as far as they can be worked out.
pub fn offer(dashboard: &Dashboard) -> Result<Vec<RowsReport>> {
    let (model, tables) = (&dashboard.model, &dashboard.tables);
    let mut worked = Vec::new();
    let mut wrong = HashSet::new();
    if !model.fields.is_empty() {
        worked = worked_out(&mut engine_of(model, tables)?, tables)?;
        let is_there = |field: &FieldName| {
            let mut own = worked.iter().filter(|one| one.name.eq_ignore_ascii_case(&field.table));
            own.any(|one| one.columns.iter().any(|column| column.name == field.field))
        };
        let lines = model.fields.iter().map(|line| &line.name);
        wrong = lines.filter(|name| !is_there(name)).map(low).collect();
    }
    let whole = Whole {
        dashboard,
        tables: tables.iter().map(|table| (table.name.to_lowercase(), table)).collect(),
        worked: &worked,
        ticked: HashSet::new(),
        prefix: String::new(),
        ranges: &[],
    };
    let one = |table: &TableData| {
        let more = worked.iter().filter(|one| one.name == table.name);
        let mut columns = Vec::new();
        for column in table.columns.iter().chain(more.flat_map(|one| &one.columns)) {
            let field = FieldName { table: table.name.clone(), field: column.name.clone() };
            // A field of the model with the name of a column stops both.
            if wrong.contains(&low(&field)) {
                continue;
            }
            let personal = whole.personal(&field, column);
            columns.push(ColumnSize { name: field.field, bytes: size_of(column)?, personal });
        }
        let bytes = columns.iter().map(|column| column.bytes).sum();
        Ok(RowsReport { table: table.name.clone(), rows: rows_of(table), columns, bytes })
    };
    tables.iter().map(one).collect()
}

fn engine_of(model: &Model, tables: &[TableData]) -> Result<Engine> {
    let mut engine = Engine::new();
    engine.set_model(model.clone())?;
    for table in tables {
        engine.set_table(table.clone())?;
    }
    Ok(engine)
}

fn one_page(source: &mut Source, whole: &Whole, page: &Page) -> Result<(KeptPage, PageReport)> {
    let levels = &whole.dashboard.levels;
    let mut needs = Needs::of(source, levels, page, &whole.ticked);
    let mut made = totals_of(source, whole, page, &needs)?;
    // Every widget is asked once with the rows and once without. Should the two ever differ, the widget gets saved
    // answers as well, and no others: a number that is not there is better than one that is wrong.
    let mut closed = HashSet::new();
    let mut notes = BTreeMap::new();
    {
        let mut totals = Totals::open(&made.0, &[])?;
        for asking in needs.askings.iter_mut().filter(|one| one.adds) {
            let known = serde_json::to_value(source.engine.ask(&asking.question)?);
            let known = known.unwrap_or_default();
            let key = metrics_key(&asking.question)?;
            match totals.ask(&asking.question) {
                Ok(found)
                    if near(&found["rows"], &known["rows"])
                        && near(&found["total"], &known["total"])
                        && moves_alike(source, &mut totals, &asking.question)? =>
                {
                    if found["notes"] != known["notes"] {
                        notes.insert(key, known["notes"].clone());
                    }
                }
                _ => {
                    (asking.saved, asking.adds) = (true, false);
                    closed.insert(key);
                }
            }
        }
    }
    let (answers, came) = save(source, &needs, page)?;
    made.1.answers = answers;
    made.1.notes = notes;
    made.1.closed = closed;
    let saved = needs.askings.iter().filter(|one| one.saved);
    made.1.saved = saved.map(|one| metrics_key(&one.question)).collect::<Result<_>>()?;
    for (at, problem) in &needs.refused {
        // A question that cannot be read has no key, and is refused again in the file.
        if let Ok(key) = unfiltered_key(&page.askers[*at].question) {
            made.1.refused.insert(key, problem.clone());
        }
    }
    let (_, head, shrunk) = made;
    let plain = write(&head, &shrunk)?;
    let packed = bytes::pack(&plain);

    let mut report = PageReport {
        id: page.id.clone(),
        tables: shrunk
            .tables
            .iter()
            .filter(|one| one.source_rows > 0)
            .map(|one| table_report(one, &shrunk, whole))
            .collect(),
        widgets: Vec::new(),
        bytes: bytes::in_html(packed.len()),
    };
    report.tables.sort_by_key(|one| one.names_only);
    for (at, problem) in &needs.refused {
        let id = page.askers[*at].id.clone();
        let problem = Some(problem.message.clone());
        report.widgets.push(WidgetReport { id, problem, ..WidgetReport::default() });
    }
    // The names in saved answers are in the file as much as those in a table.
    let mut named: Vec<FieldName> = Vec::new();
    for one in came {
        let not = one.not.iter().map(|field| source.shape.name(field).to_string()).collect();
        named.extend(one.fields);
        let (answers, small) = (one.answers, one.small);
        report.widgets.push(WidgetReport { id: one.id, answers, small, not, problem: None });
    }
    for field in named {
        let field = source.shape.name(&field);
        let Some(table) = whole.tables.get(&field.table.to_lowercase()) else { continue };
        let own = whole.column(&field);
        let Some(found) = own.and_then(|own| whole.personal(&field, own)) else { continue };
        let column = ColumnReport { name: field.field, is: Column::Values, personal: Some(found) };
        match report.tables.iter_mut().find(|one| one.table == table.name) {
            Some(one) if one.columns.iter().any(|own| own.name == column.name) => {}
            Some(one) => one.columns.push(column),
            None => report.tables.push(TableReport {
                table: table.name.clone(),
                names_only: true,
                columns: vec![column],
                ..TableReport::default()
            }),
        }
    }
    Ok((KeptPage { id: page.id.clone(), packed, plain }, report))
}

type Made = (Vec<u8>, Head, Shrunk);

fn totals_of(source: &mut Source, whole: &Whole, page: &Page, needs: &Needs) -> Result<Made> {
    let shrunk = shrink(source, needs, &whole.tables, whole.worked, &whole.ticked, &whole.prefix)?;
    let own = |one: &Small| {
        one.holds
            .iter()
            .filter_map(
                |holds| if let Holds::Field(field) = holds { Some(field.clone()) } else { None },
            )
            .collect::<Vec<_>>()
    };
    let hard = needs.sums.iter().filter(|sum| !adds_up(sum.what));
    let mut written = needs.metrics.clone();
    // In the order of the model, whatever the page asks first.
    let place =
        |name: &str| whole.dashboard.model.metrics.iter().position(|metric| metric.name == name);
    written.sort_by_key(|metric| place(&metric.name));
    // Only these make two fields count as one. The names in the others are nobody's business.
    let links = whole.dashboard.model.links.iter();
    let single = links.filter(|link| !link.both && link.from.len() == 1).cloned().collect();
    let book = Book {
        sums: shrunk.sums.clone(),
        flags: shrunk.flags.clone(),
        fields: shrunk.tables.iter().flat_map(own).collect(),
        tables: shrunk.tables.iter().map(|one| one.key.clone()).collect(),
        links: single,
        written,
        homes: hard.map(|sum| (sum.key.clone(), whole.tables[&sum.table].name.clone())).collect(),
        ranges: whole
            .ranges
            .iter()
            .filter(|one| {
                let mut shown = page.askers.iter().flat_map(|one| &one.question.by);
                shown.any(|group| low(group.field()) == low(&one.column))
            })
            .cloned()
            .collect(),
    };
    let mut model = shrunk.model.clone();
    model.metrics = book.metrics();
    // An input that the page does not go by is nobody's business either.
    let used: HashSet<String> = needs
        .askings
        .iter()
        .flat_map(|one| &one.metrics)
        .flat_map(|x| book.names(x, false))
        .collect();
    let is_used = |name: &str| used.contains(&name.to_lowercase());
    let whole_model = &whole.dashboard.model;
    model.inputs = whole_model.inputs.iter().filter(|one| is_used(&one.name)).cloned().collect();
    model.scenarios = whole_model.scenarios.clone();
    for scenario in &mut model.scenarios {
        scenario.set.retain(|own| is_used(&own.input));
    }
    let head =
        Head { id: page.id.clone(), prefix: whole.prefix.clone(), model, book, ..Head::default() };
    Ok((write(&head, &shrunk)?, head, shrunk))
}

fn write(head: &Head, shrunk: &Shrunk) -> Result<Vec<u8>> {
    let mut tables: Vec<TableData> = shrunk.tables.iter().map(|one| one.data.clone()).collect();
    let mut cells: Vec<_> = shrunk.cells.iter().collect();
    cells.sort_unstable();
    let count = tables.len();
    for (table, cells) in cells {
        let values =
            cells.iter().map(|cell| Value::Number(canvas_metrics::Number::whole((*cell).into())));
        let values: Vec<Value> = values.collect();
        let own = column("cell".into(), canvas_metrics::Kind::Number, &values);
        tables.push(TableData { name: table.clone(), columns: vec![own] });
    }
    bytes::write((head, count), &tables)
}

/// Whether the totals follow each input to both of its ends as the rows do. That they refuse to is fine.
fn moves_alike(source: &mut Source, totals: &mut Totals, question: &Question) -> Result<bool> {
    let inputs = totals.head.model.inputs.clone();
    for input in &inputs {
        for to in [input.lowest, input.highest] {
            let mut moved = question.clone();
            moved.inputs.insert(input.name.clone(), to.to_f64().into());
            let Ok(found) = totals.ask(&moved) else { continue };
            let known = serde_json::to_value(source.engine.ask(&moved)?).unwrap_or_default();
            if !near(&found["rows"], &known["rows"]) || !near(&found["total"], &known["total"]) {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

/// The same numbers, but for what the last digits of a fraction lose when they are added up in another order.
fn near(a: &Json, b: &Json) -> bool {
    match (a, b) {
        (Json::Number(a), Json::Number(b)) => {
            let (a, b) = (a.as_f64().unwrap_or(0.0), b.as_f64().unwrap_or(1.0));
            (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1e-6)
        }
        (Json::Array(a), Json::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| near(a, b))
        }
        _ => a == b,
    }
}

fn table_report(one: &Small, shrunk: &Shrunk, whole: &Whole) -> TableReport {
    let mut columns: Vec<ColumnReport> = Vec::new();
    for (holds, column) in one.holds.iter().zip(&one.data.columns) {
        let new = match holds {
            Holds::Field(field) => ColumnReport {
                // Bands stand under another name in the file.
                name: whole.column(field).unwrap_or(column).name.clone(),
                is: Column::Values,
                personal: whole.personal(field, column),
            },
            Holds::Flag(i) => ColumnReport {
                name: shrunk.flags[*i].says.clone(),
                is: Column::Condition,
                personal: None,
            },
            Holds::Sum(i) => ColumnReport {
                name: shrunk.sums[*i].says.clone(),
                is: Column::Total,
                personal: None,
            },
            Holds::Way => continue,
        };
        debug_assert!(!new.name.starts_with(&whole.prefix) || new.is != Column::Values);
        columns.push(new);
    }
    let names_only = one.stands_for.is_empty();
    TableReport {
        table: one.name.clone(),
        totals: rows_of(&one.data),
        rows: one.source_rows,
        names_only,
        columns,
        small: one.stands_for.iter().filter(|rows| **rows < FEW).count(),
        as_rows: !names_only && one.stands_for.iter().all(|rows| *rows == 1),
    }
}

/// `1,204`
fn count(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, digit) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

fn warnings(report: &Report) -> Vec<Warning> {
    let mut out: Vec<Warning> = Vec::new();
    let mut add =
        |code, page: Option<&PageReport>, widget: Option<&str>, table: Option<&str>, message| {
            out.push(Warning {
                code,
                page: page.map(|page| page.id.clone()),
                widget: widget.map(Into::into),
                table: table.map(Into::into),
                message,
            });
        };
    for rows in &report.rows {
        for column in &rows.columns {
            if let Some(personal) = column.personal {
                let message = format!("{} looks like {}.", column.name, personal.says());
                add(WarningCode::Personal, None, None, Some(&rows.table), message);
            }
        }
    }
    for page in &report.pages {
        for table in &page.tables {
            let name = &table.table;
            for column in &table.columns {
                if let Some(personal) = column.personal {
                    let message = format!("{} looks like {}.", column.name, personal.says());
                    add(WarningCode::Personal, Some(page), None, Some(name), message);
                }
            }
            if table.as_rows {
                let message = format!(
                    "Every total of {name} is one of its rows, so whoever has the file can read these rows."
                );
                add(WarningCode::AsRows, Some(page), None, Some(name), message);
            } else if table.small > 0 {
                let (small, all) = (count(table.small), count(table.totals));
                let verb = if table.small == 1 { "stands" } else { "stand" };
                let message = format!(
                    "{small} of {all} totals of {name} {verb} for fewer than five rows, which can give somebody away."
                );
                add(WarningCode::Small, Some(page), None, Some(name), message);
            }
        }
        for widget in &page.widgets {
            if widget.small > 0 {
                let message = "Some of its numbers stand for fewer than five rows, which can give somebody away.";
                add(WarningCode::Small, Some(page), Some(&widget.id), None, message.into());
            }
            if !widget.not.is_empty() {
                let message = format!(
                    "In the file it does not follow {}, because that needs the rows.",
                    widget.not.join(", ")
                );
                add(WarningCode::CannotFollow, Some(page), Some(&widget.id), None, message);
            }
        }
    }
    if report.large {
        let message = format!(
            "The data adds {} MB. Fewer columns or a shorter period make the file smaller.",
            report.bytes.div_ceil(1_000_000)
        );
        add(WarningCode::Large, None, None, None, message);
    }
    out.sort_by_key(|warning| warning.code);
    out
}
