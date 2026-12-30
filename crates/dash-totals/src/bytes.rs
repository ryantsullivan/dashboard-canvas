//! Tables as bytes, small once they are compressed: a column at a time, whole numbers counted from the lowest one,
//! and all lowest bytes together, then all second ones.
//!
//! First the length of a JSON text in four bytes, the lowest first, and the text. Then the columns, one after the other:
//! a byte for each row, 1 for a blank and 2 for an error, if there are any, and the values.

use canvas_metrics::{
    Code, ColumnData, Kind, Problem, Raw, RawValues, Result, TableData, Values, from_json,
};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use crate::shrink::rows_of;

#[derive(Serialize, Deserialize)]
struct Packed<Head> {
    head: Head,
    tables: Vec<Table>,
}

#[derive(Serialize, Deserialize)]
struct Table {
    name: String,
    rows: usize,
    columns: Vec<Column>,
}

#[derive(Serialize, Deserialize)]
struct Column {
    name: String,
    kind: Kind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    places: Option<u8>,
    how: How,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    words: Vec<String>,
    /// Some rows have nothing, or an error.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    states: bool,
    /// The lowest whole number, and how many bytes the others need above it.
    #[serde(default)]
    low: i64,
    #[serde(default)]
    width: usize,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum How {
    F64,
    I64,
    I32,
    Bool,
    Text,
    /// A column with errors in it, whose values are JSON.
    Json,
}

fn planes(out: &mut Vec<u8>, values: &[u64], width: usize) {
    for plane in 0..width {
        out.extend(values.iter().map(|value| (value >> (8 * plane)) as u8));
    }
}

fn wholes(out: &mut Vec<u8>, column: &mut Column, values: impl Iterator<Item = i64> + Clone) {
    let low = values.clone().min().unwrap_or(0);
    let above: Vec<u64> = values.map(|value| value.wrapping_sub(low) as u64).collect();
    let most = above.iter().max().copied().unwrap_or(0);
    column.low = low;
    column.width = (64 - most.leading_zeros() as usize).div_ceil(8);
    planes(out, &above, column.width);
}

pub(crate) fn write<Head: Serialize>(head: Head, tables: &[TableData]) -> Result<Vec<u8>> {
    let mut body = Vec::new();
    let one = |data: &ColumnData| {
        let mut column = Column {
            name: data.name.clone(),
            kind: data.kind,
            places: data.places,
            how: How::Json,
            words: Vec::new(),
            states: false,
            low: 0,
            width: 0,
        };
        match &data.values {
            Values::Json(all) => {
                let text = serde_json::to_vec(all).unwrap_or_default();
                column.width = text.len();
                body.extend(text);
            }
            Values::Raw(raw) => {
                if !raw.blank.is_empty() {
                    column.states = true;
                    body.extend(raw.blank.iter().map(|blank| u8::from(*blank)));
                }
                match &raw.values {
                    RawValues::F64(all) => {
                        column.how = How::F64;
                        let bits: Vec<u64> = all.iter().map(|x| x.to_bits()).collect();
                        planes(&mut body, &bits, 8);
                    }
                    RawValues::I64(all) => {
                        column.how = How::I64;
                        wholes(&mut body, &mut column, all.iter().copied());
                    }
                    RawValues::I32(all) => {
                        column.how = How::I32;
                        wholes(&mut body, &mut column, all.iter().map(|x| i64::from(*x)));
                    }
                    RawValues::Bool(all) => {
                        column.how = How::Bool;
                        wholes(&mut body, &mut column, all.iter().map(|x| i64::from(*x)));
                    }
                    RawValues::Text(codes, words) => {
                        column.how = How::Text;
                        column.words = words.iter().map(|word| word.to_string()).collect();
                        wholes(&mut body, &mut column, codes.iter().map(|x| i64::from(*x)));
                    }
                }
            }
        }
        column
    };
    let mut one = one;
    let tables = tables
        .iter()
        .map(|table| Table {
            name: table.name.clone(),
            rows: rows_of(table),
            columns: table.columns.iter().map(&mut one).collect(),
        })
        .collect();
    let text = serde_json::to_vec(&Packed { head, tables })
        .map_err(|e| Problem::new(Code::Unsupported, format!("This cannot be written: {e}.")))?;
    let mut out = (text.len() as u32).to_le_bytes().to_vec();
    out.extend(text);
    out.extend(body);
    Ok(out)
}

/// JSON by the one way that the metrics engine has, so that the module in a file holds each reader once.
fn from_text<T: DeserializeOwned>(bytes: &[u8]) -> std::result::Result<T, String> {
    let text = std::str::from_utf8(bytes).map_err(|e| e.to_string())?;
    from_json(text).map_err(|e| e.to_string())
}

pub(crate) fn read<Head: DeserializeOwned>(bytes: &[u8]) -> Result<(Head, Vec<TableData>)> {
    let short = || Problem::new(Code::NoData, "The data of this file ends too early.");
    let (length, rest) = bytes.split_first_chunk::<4>().ok_or_else(short)?;
    let (text, mut rest) =
        rest.split_at_checked(u32::from_le_bytes(*length) as usize).ok_or_else(short)?;
    let packed: Packed<Head> = from_text(text).map_err(|e| {
        Problem::new(Code::NoData, format!("The data of this file cannot be read: {e}."))
    })?;
    let mut next = |length: Option<usize>| -> Result<&[u8]> {
        let (own, after) = rest.split_at_checked(length.ok_or_else(short)?).ok_or_else(short)?;
        rest = after;
        Ok(own)
    };
    let mut tables = Vec::new();
    for table in packed.tables {
        let rows = table.rows;
        let mut columns = Vec::new();
        for column in table.columns {
            let values = if let How::Json = column.how {
                let all = from_text(next(Some(column.width))?);
                Values::Json(all.map_err(|_| short())?)
            } else {
                let blank = if column.states { next(Some(rows))? } else { &[] };
                let blank = blank.iter().map(|state| *state != 0).collect();
                let width = if let How::F64 = column.how { 8 } else { column.width.min(8) };
                let planes = next(rows.checked_mul(width))?;
                let mut bits = vec![0u64; rows];
                for (at, plane) in planes.chunks_exact(rows.max(1)).enumerate() {
                    for (bits, byte) in bits.iter_mut().zip(plane) {
                        *bits |= u64::from(*byte) << (8 * at);
                    }
                }
                let whole = |bits: &u64| column.low.wrapping_add(*bits as i64);
                let values = match column.how {
                    How::F64 => RawValues::F64(bits.iter().map(|x| f64::from_bits(*x)).collect()),
                    How::I64 => RawValues::I64(bits.iter().map(whole).collect()),
                    How::I32 => RawValues::I32(bits.iter().map(|x| whole(x) as i32).collect()),
                    How::Bool => RawValues::Bool(bits.iter().map(|x| whole(x) != 0).collect()),
                    _ => {
                        let codes: Vec<u32> = bits.iter().map(|x| whole(x) as u32).collect();
                        if codes.iter().any(|code| *code as usize >= column.words.len()) {
                            return Err(short());
                        }
                        RawValues::Text(
                            codes,
                            column.words.iter().map(|word| word[..].into()).collect(),
                        )
                    }
                };
                Values::Raw(Raw { values, blank })
            };
            let (name, kind, places) = (column.name, column.kind, column.places);
            columns.push(ColumnData { name, kind, places, values });
        }
        tables.push(TableData { name: table.name, columns });
    }
    Ok((packed.head, tables))
}

/// Compressed with gzip, which a page unpacks by itself.
#[cfg(feature = "pack")]
pub(crate) fn pack(bytes: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut out = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    // Writing to memory does not fail.
    let _ = out.write_all(bytes);
    out.finish().unwrap_or_default()
}

/// What some bytes add to an HTML file, where they stand as base64.
#[cfg(feature = "pack")]
pub(crate) fn in_html(packed: usize) -> usize {
    packed.div_ceil(3) * 4
}
