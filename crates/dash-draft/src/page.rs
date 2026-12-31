//! Where everything goes: rows without holes, in the order in which people read them.

use dash_model::Place;

use crate::shape::{Along, Shape};

const COLUMNS: usize = Place::COLUMNS as usize;
/// The height of the filters.
pub const TOP: usize = 4;
pub const FILTER: usize = 8;
/// The height of a slider, and how many stand in a row.
const SLIDER: usize = 6;
const SLIDERS: usize = 3;
const NUMBER: usize = 8;
/// More numbers than this do not stand well in one row.
const IN_ROW: usize = 6;
/// A table scrolls inside, so a long one need not push what comes after it off the screen. A laptop shows about 44 rows.
const LONGEST: usize = 28;
/// A table with more columns than this needs the whole page.
const FEW: usize = 4;
/// And one with a column for each of more values than this.
const ACROSS: usize = 10;

/// The order in which charts are laid out, from their sizes: a long list takes the next one along, to stand beside it.
/// `kind` keeps those together that belong together.
pub fn order(sizes: &[Size], kind: &[usize]) -> Vec<usize> {
    let mut left: Vec<usize> = (0..sizes.len()).collect();
    let mut out = Vec::new();
    while !left.is_empty() {
        let one = left.remove(0);
        out.push(one);
        let next = left
            .iter()
            .position(|&other| sizes[one].list && sizes[other].list && kind[one] == kind[other]);
        if let Some(at) = next {
            out.push(left.remove(at));
        }
    }
    out
}

/// The height of a text over the whole page, with its title.
pub fn words_height(text: &str) -> usize {
    let lines: usize = text.lines().map(|line| 1 + line.chars().count() / 140).sum();
    4 + (lines * 5).div_ceil(4)
}

/// About how many letters some words have on the page, where numbers and names stand for what is in braces.
fn letters(words: &str) -> usize {
    let mut pieces = words.split('{');
    let first = pieces.next().unwrap_or_default().chars().count();
    let rest = pieces.map(|piece| {
        let (inner, after) = piece.split_once('}').unwrap_or(("", piece));
        // The longest of the texts that a condition chooses from.
        let text = inner.split('"').skip(1).step_by(2).map(|text| text.chars().count()).max();
        let name = if inner.contains("HIGHEST(") || inner.contains("LOWEST(") { 14 } else { 7 };
        text.unwrap_or(name) + after.chars().count()
    });
    first + rest.sum::<usize>()
}

/// The height of the words that a page opens with: one large line, and smaller ones below it.
pub fn answer_height(words: &str) -> usize {
    let (first, rest) = words.split_once('\n').unwrap_or((words, ""));
    // In pixels: 24 for the edges, 32 for a large line and 26 for a small one, and 8 between them.
    let small = letters(rest).div_ceil(120);
    let high = 24 + 32 * letters(first).div_ceil(80) + 26 * small + 8 * usize::from(small > 0);
    high.div_ceil(16)
}

/// How much higher a chart is with this line under its title.
pub fn line_height(words: &str, width: Width) -> usize {
    let across = match width {
        Width::Narrow => 44,
        Width::Half => 68,
        Width::Wide => 130,
    };
    (24 * letters(words).div_ceil(across)).div_ceil(16)
}

/// How a chart wants to stand.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Size {
    pub width: Width,
    pub height: usize,
    /// A list of few columns, which is only wide because it is long. Two of them stand side by side.
    pub list: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Width {
    /// Reads well in a third of the page, and looks lost over all of it.
    Narrow,
    Half,
    /// Needs the whole page.
    Wide,
}

/// The size of a chart, from how much there is in it. `shown` is how many categories are left after a cut.
/// `total` says whether a table has one below its rows.
pub fn size(chart: &str, shape: &Shape, shown: usize, total: bool) -> Size {
    use Width::*;
    let axis = shape.time().map_or_else(
        || shape.groups.iter().max_by_key(|group| group.count),
        |time| shape.groups.get(time),
    );
    let count = axis.map_or(1, |group| group.count).min(shown);
    let time = axis.is_some_and(|group| group.along == Along::Time);
    let columns = shape.groups.len() + shape.metrics.len();
    let across = shape.groups.iter().map(|group| group.count).min().unwrap_or(1);
    // About so many letters stand side by side under a chart in a third of the page.
    let fits = axis.is_none_or(|group| count * group.word <= 48);
    let (width, height) = match chart {
        "pie" | "doughnut" => (Narrow, 16),
        "columns" | "stacked" | "stacked-share" if count <= 6 && !time && fits => (Narrow, 16),
        "columns" | "stacked" | "stacked-share" => (if count > 18 { Wide } else { Half }, 16),
        "line" | "area" | "stacked-area" | "combo" => (if count > 40 { Wide } else { Half }, 16),
        "target" if time => (Half, 16),
        // A bar with its name needs about 26 pixels, and the title three rows.
        "bars" | "target" => (Half, (4 + count * 8 / 5).clamp(14, 30)),
        "funnel" => (Half, (4 + 3 * count).clamp(14, 28)),
        "waterfall" => (if count > 12 { Wide } else { Half }, 18),
        "table" => {
            // Several fields together have more rows than each of them has values.
            let rows = if shape.groups.len() > 1 { shape.rows } else { count };
            // Scenarios get one more, for where somebody moves the sliders.
            let yours = shape.groups.iter().any(|group| group.field == crate::SCENARIO);
            let rows = rows + usize::from(yours);
            // In pixels: 98 for the title, the names and the edges, 30 for each row and 26 for a line under them. A row of
            // the grid has 16.
            let under = 26 * usize::from(shape.noted);
            let height =
                (98 + under + 30 * (rows + usize::from(total))).div_ceil(16).clamp(10, LONGEST);
            // A long one beside a chart would stretch that far beyond its size.
            (if columns > FEW || height > 22 { Wide } else { Half }, height)
        }
        "cross-tab" | "heat-table" => {
            let height = (6 + 2 * count + usize::from(shape.noted)).clamp(14, LONGEST);
            (if across > ACROSS || time || height > 22 { Wide } else { Half }, height)
        }
        _ => (Half, 18),
    };
    let few = match chart {
        "table" => columns <= FEW,
        "cross-tab" | "heat-table" => across <= ACROSS && !time,
        _ => false,
    };
    let list = few && height > 22;
    Size { width, height, list }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Box {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
}

/// Equal parts of the page. What is left over goes to the first ones, a column each.
fn parts(width: usize, count: usize) -> Vec<usize> {
    (0..count).map(|n| width / count + usize::from(n < width % count)).collect()
}

/// The places of the numbers and the charts of a page, below `y`.
pub fn arrange(mut y: usize, numbers: usize, charts: &[Size]) -> (Vec<Box>, Vec<Box>) {
    let mut above = Vec::new();
    // One number alone would leave a hole beside it, so it stands beside the first chart.
    let beside = numbers == 1 && charts.first().is_some_and(|size| size.width != Width::Wide);
    if !beside {
        let rows = numbers.div_ceil(IN_ROW);
        for count in parts(numbers, rows.max(1)).into_iter().filter(|count| *count > 0) {
            place_row(&mut above, &parts(COLUMNS, count), &mut y, NUMBER);
        }
    }
    let mut below = Vec::new();
    for (n, row) in rows(charts, beside).iter().enumerate() {
        let from = below.len();
        let height = charts[from..from + row.len()].iter().map(|size| size.height).max();
        let height = height.unwrap_or(0);
        if n == 0 && beside {
            let mut all = Vec::new();
            place_row(&mut all, &[&[12], row.as_slice()].concat(), &mut y, height);
            above.push(all.remove(0));
            below.append(&mut all);
        } else {
            place_row(&mut below, row, &mut y, height);
        }
    }
    (above, below)
}

/// The places of the sliders below `y`, in rows without holes. The second is the row after them.
pub fn sliders(mut y: usize, count: usize) -> (Vec<Box>, usize) {
    let mut out = Vec::new();
    for count in parts(count, count.div_ceil(SLIDERS).max(1)).into_iter().filter(|n| *n > 0) {
        place_row(&mut out, &parts(COLUMNS, count), &mut y, SLIDER);
    }
    (out, y)
}

fn place_row(out: &mut Vec<Box>, widths: &[usize], y: &mut usize, h: usize) {
    let mut x = 0;
    for &w in widths {
        out.push(Box { x, y: *y, w, h });
        x += w;
    }
    *y += h;
}

/// The widths of each row. The first chart is the largest, and a last one never stands alone beside a hole.
fn rows(charts: &[Size], alone: bool) -> Vec<Vec<usize>> {
    let width = |n: usize| charts.get(n).map(|size| size.width);
    let narrow = |n: usize| width(n) == Some(Width::Narrow);
    // How many there are before the first one that needs a row for itself.
    let before = charts.iter().take_while(|size| size.width != Width::Wide).count();
    let mut out: Vec<Vec<usize>> = Vec::new();
    let mut at = 0;
    // Two halves would say that both weigh the same.
    let first = [28, 20];
    if alone && !charts.is_empty() {
        // The number takes 12.
        out.push(if narrow(0) && before > 1 { vec![16, 20] } else { vec![36] });
    } else if before % 2 == 0 && !narrow(0) && narrow(1) {
        out.push(vec![32, 16]);
    } else if before > 2 && before % 2 == 1 && !narrow(0) {
        out.push(vec![COLUMNS]);
    } else if before >= 2 && before % 2 == 0 && !narrow(0) {
        out.push(first.to_vec());
    }
    at += out.iter().map(Vec::len).sum::<usize>();
    while at < charts.len() {
        // As far as the next one that needs a row for itself.
        let wide = (at..charts.len()).find(|&n| width(n) == Some(Width::Wide));
        let end = wide.unwrap_or(charts.len());
        let count = end - at;
        let mut next = at;
        while next < end {
            let left = end - next;
            let row = match left {
                1 => vec![COLUMNS],
                // Three that are left go into one row when they can, and otherwise the first gets one for itself.
                3 if (next..end).all(narrow) => parts(COLUMNS, 3),
                3 if !narrow(next) => vec![COLUMNS],
                2 if narrow(next) && !narrow(next + 1) => vec![16, 32],
                2 if !narrow(next) && narrow(next + 1) => vec![32, 16],
                _ => parts(COLUMNS, 2),
            };
            next += row.len();
            out.push(row);
        }
        at += count;
        if wide.is_some() {
            let list = |n: usize| charts.get(n).is_some_and(|size| size.list);
            let row = if list(at) && list(at + 1) { parts(COLUMNS, 2) } else { vec![COLUMNS] };
            at += row.len();
            out.push(row);
        }
    }
    out
}
