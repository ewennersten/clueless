'use client';

/**
 * The searchable transcript: "mm:ss Name text" rows and a filter field. `scrollTo(startMs)`
 * (ref) or the `highlight` prop scrolls to the line that contains that moment and marks it
 * for a moment. With `editableIn`, a line's text can be corrected in place (click it, or its
 * edit button): Enter or blur saves, Shift+Enter is a new line, Escape cancels. Also with
 * `editableIn`, the "Replace…" bar under the filter replaces the filtered word in every line.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Search } from 'lucide-react';

import type { MeetingSpeaker } from '@/bindings/MeetingSpeaker';
import type { Person } from '@/bindings/Person';
import type { Segment } from '@/bindings/Segment';
import type { WordChange } from '@/bindings/WordChange';
import { useMutate } from '@/features/data';
import { Button, Checkbox, IconButton, TextInput, personName } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { CorrectionPrompt, useUndoToast } from './CorrectionPrompt';
import { speakerLabel, stampLabel } from './format';

export interface TranscriptHandle {
  scrollTo: (startMs: number) => void;
}

const FLASH_MS = 2500;

/** The editor grows with its text instead of showing a resize grip or a scrollbar. */
function grow(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

/** The text with every match of `term` in a `<mark>`. */
function Marked({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  // shortcut: lower-casing can change a string's length (e.g. "İ"); then the marks may be a character off.
  const hay = text.toLowerCase();
  const needle = term.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, from)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-warning text-warning-fg">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

export const Transcript = forwardRef<
  TranscriptHandle,
  {
    segments: Segment[];
    speakers: MeetingSpeaker[];
    people: Person[];
    highlight?: { startMs: number };
    /** The meeting whose lines can be corrected; unset while the pipeline may still rewrite them. */
    editableIn?: string;
  }
>(function Transcript({ segments, speakers, people, highlight, editableIn }, ref) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const undoToast = useUndoToast();
  const [filter, setFilter] = useState('');
  const [flash, setFlash] = useState<{ id: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
  // `text` is the corrected line: once it changes again (undo), the prompt no longer applies.
  const [prompt, setPrompt] = useState<{ id: string; text: string; change: WordChange; others: number; focus: boolean } | null>(null);
  const settled = useRef(false); // Enter/Esc already decided; the blur that follows must not save again
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  const refocus = (id: string) => requestAnimationFrame(() => editButtons.current.get(id)?.focus());
  const startEdit = (s: Segment) => {
    settled.current = false;
    setPrompt(null);
    setEditing({ id: s.id, draft: s.text });
  };
  const finish = async (s: Segment, how: 'enter' | 'escape' | 'blur') => {
    if (settled.current || editing?.id !== s.id) return;
    settled.current = true;
    const { draft } = editing;
    setEditing(null);
    const byKey = how !== 'blur';
    const changed = how !== 'escape' && draft.trim() !== s.text;
    const saved = changed ? await mutate(() => clueless.meetings.correctSegment(s.id, draft)) : undefined;
    if (changed && !saved) {
      // The save failed (its error is already toasted): reopen with the draft instead of losing it.
      settled.current = false;
      setEditing({ id: s.id, draft });
      return;
    }
    if (saved) undoToast(t('meetings.correction.corrected'), saved.undo);
    if (saved?.change) setPrompt({ id: s.id, text: saved.segment.text, change: saved.change, others: saved.others, focus: byKey });
    else if (byKey) refocus(s.id);
  };
  const mountEditor = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    grow(el);
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of speakers) {
      const person = people.find((p) => p.id === s.personId);
      // Only a Remote meeting's live mic has a person: it is Me while People load (or if they fail).
      const me = s.personId && s.channel === 'mic' && s.ordinal === 0 ? t('people.me') : undefined;
      map.set(s.id, speakerLabel(t, s, person ? personName(person, t('people.me')) : me));
    }
    return map;
  }, [speakers, people, t]);
  // A live system line has no speaker ("—"); a mic line without a speaker row is Me (Remote meetings always have one).
  const nameOf = (s: Segment) =>
    s.speakerId
      ? (names.get(s.speakerId) ?? t('meetings.transcript.noSpeaker'))
      : s.channel === 'mic'
        ? t('people.me')
        : t('meetings.transcript.noSpeaker');

  const term = filter.trim();
  const needle = term.toLowerCase();
  const shown = needle ? segments.filter((s) => s.text.toLowerCase().includes(needle) || nameOf(s).toLowerCase().includes(needle)) : segments;

  // Replace all: the filter is the word to find, the bar's field what to put instead.
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [addWord, setAddWord] = useState(false);
  const [busy, setBusy] = useState(false); // a second click while the replace is in flight would run it again
  const toggleRef = useRef<HTMLButtonElement>(null);
  const to = replacement.trim();
  // Exactly equal does nothing; a case-only fix ("sap" → "SAP") is a real change. Only a line's text counts, not a speaker's name.
  const canReplace = !!editableIn && !!term && !!to && term !== to && segments.some((s) => s.text.toLowerCase().includes(needle)) && !busy;
  // The meeting went back to processing: don't reopen the bar (and steal focus) when it is ready again.
  useEffect(() => {
    if (!editableIn) setReplaceOpen(false);
  }, [editableIn]);
  const closeReplace = () => {
    setReplaceOpen(false);
    toggleRef.current?.focus();
  };
  const replaceAll = async () => {
    if (!editableIn || !canReplace) return;
    setBusy(true);
    try {
      const done = await mutate(() => clueless.meetings.applyWord(editableIn, { from: term, to }, addWord));
      if (!done) return;
      undoToast(t('meetings.correction.replaced', { count: done.segments.length }), done.undo);
      setFilter('');
      setReplacement('');
      setAddWord(false);
      closeReplace();
    } finally {
      setBusy(false);
    }
  };

  const scrollTo = (startMs: number) => {
    // The line that contains the moment, else the nearest one after it (else the last).
    const seg =
      segments.find((s) => s.startMs <= startMs && startMs <= s.endMs) ??
      segments.find((s) => s.startMs >= startMs) ??
      segments[segments.length - 1];
    if (!seg) return;
    setFilter('');
    setFlash({ id: seg.id });
  };
  useImperativeHandle(ref, () => ({ scrollTo }));

  const target = highlight?.startMs;
  useEffect(() => {
    if (target !== undefined) scrollTo(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  useEffect(() => {
    if (!flash) return;
    rowRefs.current.get(flash.id)?.scrollIntoView({ block: 'center' });
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  return (
    // Only the two-column layout scrolls the transcript on its own; a narrow window scrolls the page.
    <section aria-label={t('meetings.transcript.title')} className="flex flex-1 flex-col gap-2 lg:min-h-0">
      <div className="flex items-center gap-2">
        <label className="relative flex flex-1 items-center">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-subtle" strokeWidth={1.75} />
          <TextInput
            type="search"
            aria-label={t('meetings.transcript.filter')}
            placeholder={t('meetings.transcript.filter')}
            className="w-full pl-8"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        {editableIn && (
          <Button ref={toggleRef} size="sm" aria-expanded={replaceOpen} onClick={() => setReplaceOpen((open) => !open)}>
            {t('meetings.transcript.replaceToggle')}
          </Button>
        )}
      </div>
      {editableIn && replaceOpen && (
        <div
          role="group"
          aria-label={t('meetings.transcript.replaceBar')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeReplace();
          }}
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-2 px-2.5 py-2 text-fg"
        >
          <TextInput
            autoFocus
            aria-label={t('meetings.transcript.replaceWith')}
            placeholder={t('meetings.transcript.replaceWith')}
            className="min-w-0 flex-1"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) void replaceAll();
            }}
          />
          <label className="flex items-center gap-2">
            <Checkbox checked={addWord} onCheckedChange={setAddWord} />
            {t('meetings.transcript.addWord')}
          </label>
          <Button size="sm" variant="primary" disabled={!canReplace} onClick={() => void replaceAll()}>
            {t('meetings.transcript.replaceAll')}
          </Button>
        </div>
      )}
      {shown.length > 0 ? (
        <ul aria-label={t('meetings.transcript.title')} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto rounded-lg bg-surface-1 p-2 leading-[22px]">
          {shown.map((s) => {
            const stamp = stampLabel(s.startMs);
            return (
              <li
                key={s.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(s.id, el);
                  else rowRefs.current.delete(s.id);
                }}
                data-highlight={flash?.id === s.id ? 'true' : undefined}
                className={`group rounded-md px-2 py-0.5 text-fg-muted ${flash?.id === s.id ? 'bg-surface-3 text-fg' : ''}`}
              >
                <div className="flex items-start gap-1">
                  <div className="min-w-0 flex-1">
                    <span className="mr-1.5 text-[11px] font-semibold text-fg-subtle tabular-nums">
                      {stamp} {nameOf(s)}
                    </span>
                    {editing?.id === s.id ? (
                      <textarea
                        ref={mountEditor}
                        rows={1}
                        aria-label={t('meetings.correction.line', { stamp })}
                        value={editing.draft}
                        onChange={(e) => {
                          setEditing({ id: s.id, draft: e.target.value });
                          grow(e.target);
                        }}
                        onBlur={() => void finish(s, 'blur')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void finish(s, 'enter');
                          }
                          if (e.key === 'Escape') void finish(s, 'escape');
                        }}
                        className="mt-0.5 block w-full resize-none overflow-hidden rounded-input border border-line-strong bg-surface-2 px-2 py-0.5 leading-[22px] text-fg focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
                      />
                    ) : (
                      <span
                        onClick={() => {
                          // A drag that selects text is not a click to edit.
                          if (editableIn && window.getSelection()?.isCollapsed !== false) startEdit(s);
                        }}
                      >
                        <Marked text={s.text} term={term} />
                      </span>
                    )}
                  </div>
                  {editableIn && editing?.id !== s.id && (
                    <IconButton
                      ref={(el) => {
                        if (el) editButtons.current.set(s.id, el);
                        else editButtons.current.delete(s.id);
                      }}
                      aria-label={t('meetings.correction.edit', { stamp })}
                      title={t('meetings.correction.edit', { stamp })}
                      onClick={() => startEdit(s)}
                      className="-my-[3px] opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Pencil aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </IconButton>
                  )}
                </div>
                {editableIn && prompt?.id === s.id && prompt.text === s.text && (
                  <CorrectionPrompt
                    meetingId={editableIn}
                    change={prompt.change}
                    others={prompt.others}
                    autoFocus={prompt.focus}
                    onClose={() => {
                      setPrompt(null);
                      refocus(s.id);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-2 py-4 text-fg-subtle">{t(term ? 'meetings.transcript.noMatches' : 'meetings.transcript.empty')}</p>
      )}
    </section>
  );
});
