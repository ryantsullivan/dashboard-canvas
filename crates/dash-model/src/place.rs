//! Where a widget is on its page.

use serde_json::Value;

/// In columns and rows of 16 pixels, from the top left corner of the page.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Not on the grid, and over the widgets that are.
    pub free: bool,
    /// Of two free ones, the higher is in front.
    pub layer: f64,
}

impl Place {
    /// How many columns a page has over its whole width.
    pub const COLUMNS: f64 = 48.0;
    /// The smallest width and height.
    pub const LEAST: f64 = 4.0;

    /// The place as a file has it, or what is wrong with it as the end of a sentence.
    pub fn read(value: Option<&Value>) -> Result<Self, String> {
        let value = value.ok_or("has no place on its page")?;
        let number = |key: &str| {
            value[key].as_f64().ok_or_else(|| format!("has no number for `{key}` in its place"))
        };
        let place = Self {
            x: number("x")?,
            y: number("y")?,
            w: number("w")?,
            h: number("h")?,
            free: value["free"] == true,
            layer: value["layer"].as_f64().unwrap_or(0.0),
        };
        let Self { x, y, w, h, .. } = place;
        // Two decimals add up to a little more than they say.
        if x < 0.0 || y < 0.0 || x + w > Self::COLUMNS + 0.001 {
            return Err("reaches outside its page".into());
        }
        if w < Self::LEAST || h < Self::LEAST {
            return Err("is smaller than 4 columns by 4 rows".into());
        }
        if !place.free && [x, y, w, h].iter().any(|n| n.fract() != 0.0) {
            return Err(
                "is between the lines of the grid, and its place does not say `free`".into()
            );
        }
        Ok(place)
    }
}
