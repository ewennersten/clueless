//! Runs the extraction pipeline with a real model over the synthetic meetings and
//! prints precision/recall per fixture and in total. Exits non-zero when tasks or
//! decisions precision is below the gate (0.9). Local only: CI never runs a model.
//!
//! cargo run -p clueless --release --features metal --example eval_extraction -- \
//!     --provider builtin --model qwen3.5:4b
//!
//! The built-in engine finds llama-helper like the app does (`CLUELESS_LLAMA_HELPER`,
//! else `target/release/llama-helper` under `cargo run`).

use std::path::PathBuf;
use std::process::ExitCode;

use app_lib::meetings::analysis::{run_extraction, ConfiguredLlm, NoPause};
use clap::{Parser, ValueEnum};
use clueless_core::extract::eval::{load_fixtures, score, Report};

const GATE: f64 = 0.9;
/// A model that predicts almost nothing is precise; below this the gate means little.
const LOW_RECALL: f64 = 0.3;

#[derive(Clone, Copy, ValueEnum)]
enum Provider {
    Builtin,
    Ollama,
}

#[derive(Parser)]
struct Args {
    #[arg(long, value_enum)]
    provider: Provider,
    /// Built-in model name ("qwen3.5:4b") or Ollama model tag.
    #[arg(long)]
    model: String,
    /// Ollama endpoint (default http://localhost:11434).
    #[arg(long)]
    endpoint: Option<String>,
    #[arg(long, default_value = concat!(env!("CARGO_MANIFEST_DIR"), "/../../crates/clueless-core/tests/fixtures/meetings"))]
    fixtures: PathBuf,
    /// Where built-in models live (`<dir>/models/summary`); default the app's data dir.
    #[arg(long)]
    app_data: Option<PathBuf>,
    /// Also print every kept decision, question and task.
    #[arg(long)]
    verbose: bool,
}

fn pr(s: &clueless_core::extract::eval::Scores) -> String {
    format!("{:.2}/{:.2} ({}/{}/{})", s.precision, s.recall, s.matched, s.predicted, s.expected)
}

fn row(name: &str, r: &Report) -> String {
    let d = r.dropped;
    format!(
        "{name:<24} {:<20} {:<20} {:<20} {:>5.2} {:>5.2}  {}/{}/{}",
        pr(&r.tasks),
        pr(&r.decisions),
        pr(&r.questions),
        r.owner_accuracy,
        r.due_accuracy,
        d.quote_not_found,
        d.duplicates,
        d.empty
    )
}

#[tokio::main]
async fn main() -> ExitCode {
    let args = Args::parse();
    let app_data = args.app_data.unwrap_or_else(|| {
        dirs::data_dir().expect("no data dir").join("io.github.ewennersten.clueless")
    });
    let provider = match args.provider {
        Provider::Builtin => "builtin-ai",
        Provider::Ollama => "ollama",
    };
    let llm = match ConfiguredLlm::new(provider, &args.model, args.endpoint, app_data) {
        Ok(llm) => llm,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let meetings = match load_fixtures(&args.fixtures) {
        Ok(m) => m,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };

    println!("P/R = precision/recall (matched/predicted/expected). owner and due: share of matched tasks whose");
    println!("field equals the label; an unlabelled field is right only when left empty.");
    println!(
        "{:<24} {:<20} {:<20} {:<20} {:>5} {:>5}  dropped q/dup/empty  time",
        "fixture", "tasks P/R (m/p/e)", "decisions P/R", "questions P/R", "owner", "due"
    );
    let mut reports = Vec::new();
    let mut failed = false;
    let mut total_secs = 0.0;
    for meeting in &meetings {
        let ctx = meeting.context();
        let started = std::time::Instant::now();
        let result = run_extraction(&llm, &ctx, &meeting.language, &mut NoPause).await;
        let secs = started.elapsed().as_secs_f64();
        total_secs += secs;
        match result {
            Ok((analysis, dropped, invalid)) => {
                let report = score(meeting, &analysis.items, &analysis.suggestions, dropped);
                println!("{}  {secs:.0}s", row(&meeting.name, &report));
                if invalid > 0 {
                    println!("    ({invalid} chunk answers were not valid JSON)");
                }
                // The summary has no quote check: read it for invented decisions.
                println!("    {}", analysis.summary.replace('\n', "\n    "));
                if args.verbose {
                    for i in &analysis.items {
                        println!("      {:?}: {} | {:?}", i.kind, i.text, i.quote.text);
                    }
                    for s in &analysis.suggestions {
                        let owner = s.assignee_person_id.as_ref().or(s.assignee_speaker_id.as_ref());
                        println!(
                            "      Task: {} | owner {owner:?} due {:?} | {:?}",
                            s.title, s.due_at, s.quote.text
                        );
                    }
                }
                reports.push(report);
            }
            Err(e) => {
                println!("{:<24} error: {e}", meeting.name);
                failed = true;
            }
        }
    }
    let total = Report::total(&reports);
    // The first fixture includes loading the model.
    let per_fixture = total_secs / meetings.len().max(1) as f64;
    println!("{}  {total_secs:.0}s ({per_fixture:.0}s/fixture)", row("TOTAL", &total));

    if matches!(args.provider, Provider::Builtin) {
        let _ = app_lib::summary::summary_engine::force_shutdown_sidecar().await;
    }
    let gate = total.tasks.precision >= GATE && total.decisions.precision >= GATE;
    if !gate {
        println!("below the precision gate ({GATE}) for tasks or decisions");
    }
    if total.tasks.recall < LOW_RECALL || total.decisions.recall < LOW_RECALL {
        println!("warning: tasks or decisions recall below {LOW_RECALL}: gate passed vacuously?");
    }
    if gate && !failed {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
