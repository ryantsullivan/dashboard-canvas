//! Reads a request as JSON and writes its draft: `cargo run -p dash-draft --example draft < evals/<name>/input.json`

use std::io::Read;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text)?;
    println!(
        "{}",
        serde_json::to_string_pretty(&dash_draft::draft(&serde_json::from_str(&text)?))?
    );
    Ok(())
}
