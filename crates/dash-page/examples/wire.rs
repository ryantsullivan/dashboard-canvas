//! Answers one request for each line on stdin, as the page would get it: `call` or `sentence`, a tab, and the request.
//! `live/parity.spec.ts` compares this with the module in a browser.

use std::io::{BufRead, Write};

fn main() -> std::io::Result<()> {
    let mut session = dash_page::Session::default();
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let (to, request) = line.split_once('\t').expect("a tab after the first word");
        let answer = match to {
            "call" => session.metrics(request),
            "sentence" => session.sentence(request),
            _ => panic!("{to} is neither call nor sentence"),
        };
        writeln!(out, "{answer}")?;
    }
    Ok(())
}
