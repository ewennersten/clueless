# Too many speakers in "Who's who?" (2026-11-03)

The maintainer's meeting of 2026-11-02 had 7 people (about 6 on the call). Diarization
produced speaker numbers up to 30, and the fine transcript kept 18 system speakers;
12 of them had a single line ("Okej.", "Hej då!", "."), which nobody can put a name on.

Causes:
- `THRESHOLD = 0.6` (`frontend/src-tauri/src/meetings/diarize/mod.rs`) was a placeholder
  "tuned in the manual check" (HANDOVER manual check (c): too many → raise to e.g. 0.7).
  pyannote's own tuned threshold for this model pair (segmentation-3.0 + WeSpeaker
  ResNet34) is about 0.70.
- Nothing handles tiny clusters: pyannote reassigns clusters below a minimum size to the
  nearest large cluster; `cluster` (`diarize/cluster.rs`) keeps every cluster, so one
  stray window embedding becomes a speaker.
- Speaker numbers come from the diarizer and are stored as they are; speakers whose
  pieces were all dropped or transcribed empty leave gaps ("Talare 30" with 18 rows).

No spec change (SPEC: system channel diarized into "Speaker 1…n").

## Global Constraints

- Read CLAUDE.md (repo root) first; its rules bind.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Rust only (app crate `clueless`); never run anything writing `frontend/.next`.
- No new clippy warnings: `cargo clippy -p clueless --lib` = 60 before and after.
- `cargo test -p clueless --lib` all green (189 passed / 4 ignored before); report the count.
- Commit message English, ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit. No push.

## Task 1: Fewer, real speakers

1. **Threshold.** `THRESHOLD: f32 = 0.7` with the comment saying it follows pyannote's
   tuned value for this model pair (raised from 0.6 after the first real meeting).
2. **Tiny clusters.** In `diarize/cluster.rs`, after the agglomerative loop: a cluster
   with fewer than `MIN_CLUSTER_SIZE` members (constant `3`, doc comment: a speaker
   needs at least this many window embeddings; smaller clusters are stray windows) is
   reassigned to the large cluster (≥ `MIN_CLUSTER_SIZE` members) with the smallest
   average cosine distance to its members (average over all member pairs, from the
   original distance matrix). If no cluster is large, nothing is reassigned. Labels stay
   1..n in order of each cluster's first member, contiguous after reassignment.
   Keep `cluster`'s signature (`MIN_CLUSTER_SIZE` is a module constant; update the doc
   comment). Tests in `cluster.rs`: a lone embedding nearer to group B is labelled B;
   two groups of ≥ 3 stay apart; all-small input (e.g. 2 embeddings far apart) keeps
   both; labels are contiguous. Existing tests stay green (adjust only if they relied on
   1–2-member clusters, and say so).
3. **Contiguous speaker numbers.** In `frontend/src-tauri/src/meetings/fine_pass.rs`
   `run`, after `drop_echo`, renumber the system segments' `speaker` to 1..n in order of
   first appearance (by `start_ms`, then the existing order) among the segments that
   remain, so stored ordinals have no gaps. Mic segments (`speaker: None`) unchanged.
   Test in `fine_pass.rs` on a small pure helper: speakers `[4, 2, 4, 9]` in time order
   → `[1, 2, 1, 3]`; `None` stays `None`.
4. **Docs.** `docs/HANDOVER.md` manual check (c): the threshold is now 0.7 (pyannote's
   value) and clusters under 3 embeddings join the nearest speaker; "too many → raise,
   merged → lower" stays. Add one line to the diarization part of the architecture
   section if it lists the clustering steps.

Verify: `cargo test -p clueless --lib`, `cargo clippy -p clueless --lib` (60).
