//! Meeting analysis: chunk → extract per chunk (schema-constrained JSON) → the
//! extraction rules in clueless-core → summary → stored on the meeting.

pub mod llm;
pub mod prompts;

use std::sync::Arc;

use async_trait::async_trait;
use chrono::{DateTime, Local};
use clueless_core::extract::{
    self, ChunkExtraction, Dropped, ExtractContext, SummaryOutput, CHUNK_CHARS, CHUNK_OVERLAP,
};
use clueless_core::model::Analysis;
use clueless_core::{CoreError, Store};
use futures_util::future::BoxFuture;
use futures_util::FutureExt;
use tauri::{AppHandle, Runtime};

pub use llm::{ConfiguredLlm, Llm, Shape};

/// The summary model chosen in settings, loaded when a meeting is analysed (the
/// choice may change between meetings).
pub type LlmLoader = Arc<dyn Fn() -> BoxFuture<'static, Result<Arc<dyn Llm>, String>> + Send + Sync>;

pub fn configured_llm<R: Runtime>(app: AppHandle<R>) -> LlmLoader {
    Arc::new(move || {
        let app = app.clone();
        async move { Ok(Arc::new(ConfiguredLlm::from_settings(&app).await?) as Arc<dyn Llm>) }.boxed()
    })
}

/// Awaited before every model call: the queue pauses there while a recording runs.
#[async_trait]
#[allow(clippy::double_must_use)] // async_trait adds #[must_use] to the boxed futures
pub trait Checkpoint: Send {
    async fn wait(&mut self);
}

/// Never pauses (tests, the evaluation harness).
pub struct NoPause;

#[async_trait]
impl Checkpoint for NoPause {
    async fn wait(&mut self) {}
}

/// Every chunk through the model, then the rules. Chunks whose answer is not valid
/// JSON (a cut-off answer included) are skipped and counted; when all are, it fails.
/// A model error fails the whole run. `pause` is awaited before each model call.
pub async fn run_extraction(
    llm: &dyn Llm,
    ctx: &ExtractContext,
    language: &str,
    pause: &mut dyn Checkpoint,
) -> Result<(Analysis, Dropped, usize), String> {
    let chunks = extract::chunks(ctx, CHUNK_CHARS, CHUNK_OVERLAP);
    if chunks.is_empty() {
        let empty = Analysis { summary: String::new(), items: Vec::new(), suggestions: Vec::new() };
        return Ok((empty, Dropped::default(), 0));
    }
    let system = prompts::extract(language, &ctx.people, &ctx.boards);
    let mut parsed = Vec::new();
    for (i, chunk) in chunks.iter().enumerate() {
        pause.wait().await;
        let answer = llm.complete_json(&system, chunk, Shape::Chunk).await?;
        match serde_json::from_str::<ChunkExtraction>(&answer) {
            Ok(extraction) => parsed.push(extraction),
            Err(e) => log::warn!("chunk {}: invalid JSON (possibly truncated): {e}", i + 1),
        }
    }
    let failed = chunks.len() - parsed.len();
    if parsed.is_empty() {
        return Err(format!("analysis_failed: {failed} of {failed} chunks invalid"));
    }

    let (items, suggestions, dropped) = extract::postprocess(&parsed, ctx);
    let summaries: Vec<&str> =
        parsed.iter().map(|c| c.summary.trim()).filter(|s| !s.is_empty()).collect();
    let summary = match summaries[..] {
        [] => String::new(),
        [one] => one.to_string(),
        _ => {
            pause.wait().await;
            summarize(llm, language, &summaries).await
        }
    };
    Ok((Analysis { summary, items, suggestions }, dropped, failed))
}

/// One summary from the chunks' summaries; on failure they are joined instead.
async fn summarize(llm: &dyn Llm, language: &str, summaries: &[&str]) -> String {
    let answer = llm
        .complete_json(&prompts::summarize(language), &summaries.join("\n"), Shape::Summary)
        .await
        .and_then(|text| serde_json::from_str::<SummaryOutput>(&text).map_err(|e| format!("invalid JSON: {e}")));
    match answer {
        Ok(out) if !out.summary.trim().is_empty() => out.summary.trim().to_string(),
        Ok(_) => summaries.join(" "),
        Err(e) => {
            log::warn!("meeting summary: {e}; the parts' summaries are used");
            summaries.join(" ")
        }
    }
}

/// What the rules need about the meeting, or `None` when it no longer exists.
pub async fn context(store: &Store, meeting_id: &str) -> Result<Option<ExtractContext>, String> {
    let detail = match store.meeting_get(meeting_id.into()).await {
        Ok(detail) => detail,
        Err(CoreError::NotFound { .. }) => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let meeting = detail.meeting;
    let meeting_date = DateTime::parse_from_rfc3339(&meeting.started_at)
        .map_err(|e| format!("meeting start {:?}: {e}", meeting.started_at))?
        .with_timezone(&Local)
        .date_naive();
    let text = |e: CoreError| e.to_string();
    Ok(Some(ExtractContext {
        segments: detail.segments,
        speakers: detail.speakers,
        notes_md: meeting.notes_md,
        people: store.people_list().await.map_err(text)?,
        boards: store.boards_list(false).await.map_err(text)?,
        meeting_date,
        me_person_id: store.person_get_me().await.map_err(text)?.id,
        language: meeting.language,
    }))
}

/// Analyse the meeting's current transcript and notes and store the result (or the
/// failure). A meeting deleted meanwhile, or one with no text and no notes, is left
/// alone without loading the model. `pause` is awaited before each model call.
pub async fn analyze(
    store: &Store,
    load_llm: &LlmLoader,
    meeting_id: &str,
    pause: &mut dyn Checkpoint,
) -> Result<(), String> {
    let Some(ctx) = context(store, meeting_id).await? else {
        log::info!("meeting {meeting_id} is gone; not analysed");
        return Ok(());
    };
    if ctx.segments.iter().all(|s| s.text.trim().is_empty()) && ctx.notes_md.trim().is_empty() {
        return Ok(());
    }
    let result = match load_llm().await {
        Ok(llm) => run_extraction(&*llm, &ctx, &ctx.language, pause).await,
        Err(e) => Err(e),
    };
    let stored = match result {
        Ok((analysis, dropped, failed)) => {
            log::info!(
                "meeting {meeting_id} analysed: {} items, {} suggestions; dropped {dropped:?}; {failed} chunks invalid",
                analysis.items.len(),
                analysis.suggestions.len(),
            );
            match store.meeting_apply_analysis(meeting_id.into(), analysis).await {
                // Shown as a failed analysis, not as "nothing found".
                Err(e) => {
                    log::warn!("analysis of meeting {meeting_id} not stored: {e}");
                    store.meeting_analysis_failed(meeting_id.into(), format!("analysis_not_stored: {e}")).await
                }
                stored => stored,
            }
        }
        Err(e) => {
            log::warn!("analysis of meeting {meeting_id} failed: {e}");
            store.meeting_analysis_failed(meeting_id.into(), e).await
        }
    };
    stored.map_err(|e| e.to_string())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use async_trait::async_trait;
    use clueless_core::model::{Channel, CreateMeetingInput, FineSegment, UpdateMeetingInput};
    use std::collections::VecDeque;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    /// Answers with canned strings in order; panics on an unexpected call.
    #[derive(Default)]
    pub(crate) struct FakeLlm {
        answers: Mutex<VecDeque<String>>,
        pub calls: AtomicUsize,
        pub loads: AtomicUsize,
        /// Runs once, during the first call.
        pub on_first_call: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    }

    impl FakeLlm {
        pub(crate) fn new(answers: &[&str]) -> Arc<Self> {
            let answers = answers.iter().map(|a| a.to_string()).collect();
            Arc::new(Self { answers: Mutex::new(answers), ..Self::default() })
        }

        pub(crate) fn loader(self: &Arc<Self>) -> LlmLoader {
            let fake = self.clone();
            Arc::new(move || {
                fake.loads.fetch_add(1, Ordering::SeqCst);
                let fake = fake.clone();
                async move { Ok(fake as Arc<dyn Llm>) }.boxed()
            })
        }
    }

    #[async_trait]
    impl Llm for FakeLlm {
        async fn complete_json(&self, _system: &str, _user: &str, _shape: Shape) -> Result<String, String> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let hook = self.on_first_call.lock().unwrap().take();
            if let Some(hook) = hook {
                hook();
            }
            Ok(self.answers.lock().unwrap().pop_front().expect("an unexpected model call"))
        }
    }

    fn seg(channel: Channel, speaker: Option<i64>, start_ms: i64, text: &str) -> FineSegment {
        FineSegment { channel, speaker, start_ms, end_ms: start_ms + 3_000, text: text.into() }
    }

    async fn meeting(store: &Store, segments: Vec<FineSegment>) -> String {
        let input = CreateMeetingInput { title: None, language: "sv".into() };
        let id = store.meeting_create(input).await.unwrap().id;
        store.transcript_replace(id.clone(), segments).await.unwrap();
        id
    }

    async fn store() -> Store {
        Store::new(clueless_core::db::in_memory().await.unwrap())
    }

    fn chunk_json(summary: &str, decisions: &[(&str, &str)], tasks: &[(&str, &str, &str)]) -> String {
        let decisions: Vec<_> =
            decisions.iter().map(|(text, quote)| serde_json::json!({ "text": text, "quote": quote })).collect();
        let tasks: Vec<_> = tasks
            .iter()
            .map(|(title, owner, quote)| {
                serde_json::json!({
                    "title": title, "description": "", "owner": owner, "due": "på fredag", "board": "", "quote": quote
                })
            })
            .collect();
        serde_json::json!({ "summary": summary, "decisions": decisions, "questions": [], "tasks": tasks }).to_string()
    }

    #[tokio::test]
    async fn pipeline_drops_invented_and_keeps_quoted() {
        let store = store().await;
        let id = meeting(
            &store,
            vec![
                seg(Channel::Mic, None, 0, "Jag skickar offerten till kunden på fredag."),
                seg(Channel::System, Some(1), 4_000, "Vi bestämmer att lanseringen flyttas till november."),
            ],
        )
        .await;
        let answer = chunk_json(
            "Offerten och lanseringen.",
            &[
                ("Lanseringen flyttas till november", "Vi bestämmer att lanseringen flyttas till november"),
                ("Budgeten höjs", "vi höjer budgeten med tio procent i år"),
            ],
            &[
                ("Skicka offerten", "speaker", "Jag skickar offerten till kunden på fredag"),
                ("Boka lokalen", "speaker", "Jag bokar lokalen till nästa möte"),
            ],
        );
        let fake = FakeLlm::new(&[&answer]);

        let ctx = context(&store, &id).await.unwrap().unwrap();
        let (analysis, dropped, failed) = run_extraction(&*fake, &ctx, "sv", &mut NoPause).await.unwrap();
        assert_eq!((dropped.quote_not_found, failed), (2, 0));
        assert_eq!(analysis.items.len(), 1);
        assert_eq!(analysis.suggestions.len(), 1);
        assert_eq!(analysis.summary, "Offerten och lanseringen.");

        let fake = FakeLlm::new(&[&answer]);
        analyze(&store, &fake.loader(), &id, &mut NoPause).await.unwrap();
        let detail = store.meeting_get(id.clone()).await.unwrap();
        assert_eq!(detail.meeting.summary.as_deref(), Some("Offerten och lanseringen."));
        assert_eq!(detail.items.iter().map(|i| i.text.as_str()).collect::<Vec<_>>(), ["Lanseringen flyttas till november"]);
        let suggestions = store.suggestions_list(Some(id)).await.unwrap();
        assert_eq!(suggestions.len(), 1);
        assert_eq!(suggestions[0].title, "Skicka offerten");
        let me = store.person_get_me().await.unwrap().id;
        assert_eq!(suggestions[0].assignee_person_id.as_deref(), Some(me.as_str()), "the mic speaker commits");
        assert!(suggestions[0].due_at.is_some());
    }

    #[tokio::test]
    async fn bad_json_chunk_is_skipped_and_counted() {
        let store = store().await;
        let filler = "Vi pratar vidare om hur arbetet med planeringen ska gå till framöver.";
        let mut segments: Vec<_> = (0..250).map(|i| seg(Channel::System, Some(1), i * 4_000, filler)).collect();
        segments.push(seg(Channel::Mic, None, 1_000_000, "Jag skickar offerten till kunden på fredag."));
        let id = meeting(&store, segments).await;
        let ctx = context(&store, &id).await.unwrap().unwrap();
        let n = extract::chunks(&ctx, CHUNK_CHARS, CHUNK_OVERLAP).len();
        assert!(n >= 2, "{n} chunks");

        let empty = chunk_json("", &[], &[]);
        let last = chunk_json("Offerten.", &[], &[("Skicka offerten", "speaker", "Jag skickar offerten till kunden på fredag")]);
        // The first answer was cut off at max_tokens.
        let mut answers = vec![r#"{"summary":"Planering","decisions":[{"text":"Vi"#];
        answers.extend(std::iter::repeat(empty.as_str()).take(n - 2));
        answers.push(&last);
        let fake = FakeLlm::new(&answers);

        let (analysis, _, failed) = run_extraction(&*fake, &ctx, "sv", &mut NoPause).await.unwrap();
        assert_eq!(failed, 1);
        assert_eq!(fake.calls.load(Ordering::SeqCst), n, "one summary: no summary call");
        assert_eq!(analysis.summary, "Offerten.");
        assert_eq!(analysis.suggestions.len(), 1);
    }

    #[tokio::test]
    async fn all_chunks_invalid_marks_analysis_failed() {
        let store = store().await;
        let id = meeting(&store, vec![seg(Channel::Mic, None, 0, "Jag skickar offerten på fredag.")]).await;
        let fake = FakeLlm::new(&["inte json"]);
        analyze(&store, &fake.loader(), &id, &mut NoPause).await.unwrap();

        let meeting = store.meeting_get(id).await.unwrap().meeting;
        assert_eq!(meeting.analysis_error.as_deref(), Some("analysis_failed: 1 of 1 chunks invalid"));
        assert_eq!(meeting.summary, None);
    }

    #[tokio::test]
    async fn empty_meeting_makes_no_llm_call() {
        let store = store().await;
        let id = meeting(&store, Vec::new()).await;
        let fake = FakeLlm::new(&[]);
        analyze(&store, &fake.loader(), &id, &mut NoPause).await.unwrap();
        assert_eq!(fake.loads.load(Ordering::SeqCst), 0, "the model is not even loaded");
        let meeting = store.meeting_get(id.clone()).await.unwrap().meeting;
        assert_eq!((meeting.summary, meeting.analysis_error), (None, None));

        // Notes alone are analysed.
        let notes = UpdateMeetingInput { notes_md: Some("- Anna skickar offerten på fredag".into()), ..Default::default() };
        store.meeting_update(id.clone(), notes).await.unwrap();
        let fake = FakeLlm::new(&[&chunk_json("Offerten.", &[], &[])]);
        analyze(&store, &fake.loader(), &id, &mut NoPause).await.unwrap();
        assert_eq!(fake.calls.load(Ordering::SeqCst), 1);
    }

    /// Prints every answer of the wrapped model.
    struct Printing(ConfiguredLlm);

    #[async_trait]
    impl Llm for Printing {
        async fn complete_json(&self, system: &str, user: &str, shape: Shape) -> Result<String, String> {
            let answer = self.0.complete_json(system, user, shape).await;
            println!("--- {shape:?} answer:\n{answer:?}");
            answer
        }
    }

    /// A real built-in model on a short Swedish meeting. Run by hand:
    /// `CLUELESS_GGUF=<app data>/models/summary/Qwen3.5-4B-Q4_K_M.gguf cargo test -p clueless --lib real_model -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn real_model_on_a_short_swedish_meeting() {
        let gguf = std::path::PathBuf::from(std::env::var("CLUELESS_GGUF").expect("CLUELESS_GGUF"));
        let file = gguf.file_name().unwrap().to_str().unwrap().to_string();
        let model = crate::summary::summary_engine::get_available_models()
            .into_iter()
            .find(|m| m.gguf_file == file)
            .expect("a built-in model's GGUF");
        let app_data = gguf.ancestors().nth(3).unwrap().to_path_buf(); // <app data>/models/summary/<file>
        let llm = Printing(ConfiguredLlm::new("builtin-ai", &model.name, None, app_data).unwrap());

        let store = store().await;
        let person = clueless_core::model::PersonInput {
            display_name: "Anna Berg".into(),
            organization: None,
            email: None,
            aliases: vec![],
            notes: None,
        };
        store.person_create(person).await.unwrap();
        for name in ["Sälj", "Produkt"] {
            let board = clueless_core::model::CreateBoardInput {
                name: name.into(),
                color_key: "cobalt".into(),
                columns: vec![],
                placement: Default::default(),
            };
            store.board_create(board).await.unwrap();
        }
        let lines = [
            (Channel::Mic, None, "Okej, då kör vi igång med veckomötet."),
            (Channel::System, Some(1), "Vi bestämmer att lanseringen flyttas till den fjärde november."),
            (Channel::System, Some(2), "Jag skickar den nya offerten till kunden på fredag."),
            (Channel::Mic, None, "Vi borde kanske se över hemsidan någon gång."),
            (Channel::System, Some(1), "Anna, kan du boka lokalen till workshopen?"),
            (Channel::System, Some(2), "Ja, det fixar jag."),
            (Channel::Mic, None, "Vem ska egentligen äga budgeten för nästa år?"),
            (Channel::System, Some(1), "Det vore bra om någon tittade på säljstatistiken."),
        ];
        let segments = lines.iter().enumerate().map(|(i, (c, s, t))| seg(*c, *s, i as i64 * 5_000, t)).collect();
        let id = meeting(&store, segments).await;
        let notes = UpdateMeetingInput { notes_md: Some("- Kolla avtalet med leverantören".into()), ..Default::default() };
        store.meeting_update(id.clone(), notes).await.unwrap();

        let ctx = context(&store, &id).await.unwrap().unwrap();
        let (analysis, dropped, failed) = run_extraction(&llm, &ctx, "sv", &mut NoPause).await.unwrap();
        println!("=== summary: {}", analysis.summary);
        for item in &analysis.items {
            println!("=== {:?}: {} | quote: {}", item.kind, item.text, item.quote.text);
        }
        for s in &analysis.suggestions {
            println!(
                "=== task: {} | person {:?} speaker {:?} due {:?} board {:?} | quote: {}",
                s.title, s.assignee_person_id, s.assignee_speaker_id, s.due_at, s.board_id, s.quote.text
            );
        }
        println!("=== dropped {dropped:?}, invalid chunks {failed}");
    }

    #[tokio::test]
    async fn analysis_that_cannot_be_stored_is_marked_failed() {
        let store = store().await;
        let id = meeting(&store, vec![seg(Channel::Mic, None, 0, "Vi bestämmer att lanseringen flyttas till november.")]).await;
        // Any store error while saving: here a trigger rejects the decision rows.
        sqlx::query("CREATE TRIGGER no_items BEFORE INSERT ON meeting_items BEGIN SELECT RAISE(ABORT, 'disk full'); END")
            .execute(store.pool())
            .await
            .unwrap();
        let answer = chunk_json(
            "Lanseringen.",
            &[("Lanseringen flyttas", "Vi bestämmer att lanseringen flyttas till november")],
            &[],
        );
        let fake = FakeLlm::new(&[&answer]);
        analyze(&store, &fake.loader(), &id, &mut NoPause).await.unwrap();

        let meeting = store.meeting_get(id).await.unwrap().meeting;
        let error = meeting.analysis_error.expect("the failure is shown");
        assert!(error.starts_with("analysis_not_stored"), "{error}");
        assert_eq!(meeting.summary, None, "nothing half-stored");
    }

    #[test]
    fn builtin_summary_model_is_ready_only_when_downloaded() {
        let dir = tempfile::tempdir().unwrap();
        let model = crate::summary::summary_engine::get_available_models().remove(0);
        let builtin = || ConfiguredLlm::new("builtin-ai", &model.name, None, dir.path().to_path_buf()).unwrap();
        assert!(!builtin().is_ready());
        let path = crate::summary::summary_engine::models::get_model_path(&dir.path().to_path_buf(), &model.name).unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"gguf").unwrap();
        assert!(builtin().is_ready());
        assert!(ConfiguredLlm::new("ollama", "llama3.2:3b", None, dir.path().to_path_buf()).unwrap().is_ready());
    }

    #[tokio::test]
    async fn deleted_meeting_is_not_analyzed() {
        let store = store().await;
        let id = meeting(&store, vec![seg(Channel::Mic, None, 0, "Jag skickar offerten på fredag.")]).await;
        store.meeting_delete(id.clone()).await.unwrap();
        let fake = FakeLlm::new(&[]);
        analyze(&store, &fake.loader(), &id, &mut NoPause).await.unwrap();
        assert_eq!(fake.loads.load(Ordering::SeqCst), 0);
    }
}
