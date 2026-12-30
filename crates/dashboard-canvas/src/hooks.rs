//! The plugin's hooks for Claude Code, run as `dashboard-canvas-engine hook <event>` with the hook's JSON on
//! stdin. They read files and never ask the running engine, so they answer in a moment, whether or not a canvas is
//! open. With nothing worth saying they print nothing.
//!
//! - `session-start` says when the page is missing, and where comments wait.
//! - `prompt-submit` tells of comments that came since, once in a session.
//! - `listen` waits in the background and wakes Claude for a comment that the person writes on the page.
//!
//! What they say names files and widgets and never quotes a comment, since a comment that came with a file can be
//! anybody's words.

use std::io::Read;
use std::path::Path;

use canvas_engine::asks::with_prompt;
use canvas_engine::process::Process;
use canvas_talk::{announce, listen, places};
use serde_json::{Value, json};

use crate::talk::waiting;

/// The most hook input that is read.
const MAX_INPUT: u64 = 32 * 1024 * 1024;

/// Runs the hook of this name. It never fails the session: input that it cannot read is ignored.
pub fn main(event: &str, root: &Path, state_dir: &Path, web: Option<&Path>) {
    let mut input = String::new();
    let _ = std::io::stdin().take(MAX_INPUT).read_to_string(&mut input);
    let input: Value = serde_json::from_str(&input).unwrap_or_default();
    if event == "listen" {
        let wake = |requests: &[_]| {
            format!(
                "In the canvas, {}\nget_feedback returns what they say, and reply answers each.",
                places(requests)
            )
        };
        if let Some(words) = listen(&input, state_dir, wake) {
            // Claude Code wakes the session with what a hook says as it ends with this code.
            eprintln!("{words}");
            std::process::exit(2);
        }
    } else if let Some(out) = run(event, &input, root, state_dir, web) {
        println!("{out}");
    }
}

/// The answer of a hook that does not wait, if it has one.
pub fn run(
    event: &str,
    input: &Value,
    root: &Path,
    state_dir: &Path,
    web: Option<&Path>,
) -> Option<Value> {
    let (name, first) = match event {
        "session-start" => ("SessionStart", true),
        "prompt-submit" => ("UserPromptSubmit", false),
        _ => return None,
    };
    let (requests, unread) = waiting(root);
    let session = input["session_id"].as_str().unwrap_or_default();
    let comments = announce(session, state_dir, first, &requests, &unread);
    let missing = first && !web.is_some_and(|web| web.join("index.html").is_file());
    let missing = missing.then(|| {
        "This dashboard-canvas install is incomplete: the canvas page (`web/`) is missing. Reinstall or update \
         the plugin."
            .to_string()
    });
    // What the person asked on the page of all files, where nothing listened that could tell of it.
    let home =
        if first { None } else { Process::of_hook().and_then(|claude| with_prompt(root, &claude)) };
    let said: Vec<String> = [missing.clone(), comments, home].into_iter().flatten().collect();
    if said.is_empty() {
        return None;
    }
    let mut out = json!({
        "hookSpecificOutput": { "hookEventName": name, "additionalContext": said.join("\n\n") },
    });
    if let Some(missing) = missing {
        out["systemMessage"] = missing.into();
    }
    Some(out)
}
