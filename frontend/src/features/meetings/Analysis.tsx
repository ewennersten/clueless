'use client';

/**
 * The analysis of a meeting: summary, decisions and open questions, each with its quote as
 * evidence (always shown, with a `mm:ss` button that jumps to the transcript line, or "from your notes"), the
 * failure line, and "Run analysis again". The inbox link is `InboxLink`, shown below the notes.
 */
import Link from 'next/link';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';

import type { MeetingDetail } from '@/bindings/MeetingDetail';
import type { MeetingItem } from '@/bindings/MeetingItem';
import { useMutate } from '@/features/data';
import { Button, Modal } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { stampLabel } from './format';

const H2 = 'text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle';

function ItemList({ items, onJump }: { items: MeetingItem[]; onJump: (ms: number) => void }) {
  const { t } = useTranslation();
  return (
    <ul className="flex list-disc flex-col gap-2 pl-4 marker:text-fg-subtle">
      {items.map((item) => {
        const { quote } = item;
        return (
          <li key={item.id}>
            {item.text}
            <p className="text-[12px] italic text-fg-muted">
              {t('meetings.whoIsWho.quote', { text: quote.text })}
              {quote.source === 'notes' ? (
                <span className="ml-1.5 whitespace-nowrap not-italic text-fg-subtle">{t('meetings.analysis.fromNotes')}</span>
              ) : (
                quote.startMs !== null && (
                  <button
                    type="button"
                    aria-label={t('meetings.analysis.goTo', { stamp: stampLabel(quote.startMs) })}
                    onClick={() => onJump(quote.startMs as number)}
                    className="ml-1.5 whitespace-nowrap rounded-md not-italic tabular-nums text-fg-muted hover:text-fg"
                  >
                    {stampLabel(quote.startMs)} ↗
                  </button>
                )
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function Analysis({ detail, onJump }: { detail: MeetingDetail; onJump: (ms: number) => void }) {
  const { meeting, items } = detail;
  const { t } = useTranslation();
  const mutate = useMutate();
  const [confirm, setConfirm] = useState(false);
  const decisions = items.filter((i) => i.kind === 'decision');
  const questions = items.filter((i) => i.kind === 'question');
  const ready = meeting.status === 'ready';
  // The failure warning already carries the re-run; one button is enough.
  const outdated = meeting.analysisOutdated && meeting.analysisError === null;

  const rerun = async () => {
    setConfirm(false);
    await mutate(() => clueless.meetings.reanalyze(meeting.id));
  };
  const button = (
    <span title={ready ? undefined : t('meetings.analysis.rerunNotReady')} className="inline-flex">
      <Button size="sm" disabled={!ready} onClick={() => setConfirm(true)}>
        {t('meetings.analysis.rerun')}
      </Button>
    </span>
  );

  return (
    <>
      {meeting.analysisError !== null && (
        <div role="alert" title={meeting.analysisError} className="flex items-center gap-2 rounded-lg bg-warning px-3 py-2 text-warning-fg">
          <TriangleAlert aria-hidden className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className="flex-1">{t('meetings.analysis.failed')}</span>
          {button}
        </div>
      )}
      {outdated && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-fg">
          <span className="min-w-0 flex-1 basis-60">{t('meetings.analysis.outdated')}</span>
          {button}
        </div>
      )}
      {meeting.summary && (
        <section className="flex flex-col gap-1.5">
          <h2 className={H2}>{t('meetings.analysis.summary')}</h2>
          <p className="leading-[1.5] text-fg-muted">{meeting.summary}</p>
          <p className="text-[12px] text-fg-subtle">{t('meetings.analysis.summaryHint')}</p>
        </section>
      )}
      {decisions.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h2 className={H2}>{t('meetings.analysis.decisions')}</h2>
          <ItemList items={decisions} onJump={onJump} />
        </section>
      )}
      {questions.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h2 className={H2}>{t('meetings.analysis.questions')}</h2>
          <ItemList items={questions} onJump={onJump} />
        </section>
      )}
      {ready && !meeting.summary && items.length === 0 && meeting.analysisError === null && (
        <p className="text-fg-subtle">{t('meetings.analysis.none')}</p>
      )}
      {meeting.analysisError === null && !outdated && <div>{button}</div>}

      <Modal open={confirm} onOpenChange={setConfirm} title={t('meetings.analysis.rerunTitle')} closeLabel={t('common.close')}>
        <p className="text-fg-muted">{t('meetings.analysis.rerunBody')}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirm(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => void rerun()}>
            {t('meetings.analysis.rerun')}
          </Button>
        </div>
      </Modal>
    </>
  );
}

/** "5 suggestions waiting in the inbox" and the way in; nothing when none are waiting. */
export function InboxLink({ meetingId, count }: { meetingId: string; count: number }) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-1 px-3 py-2">
      <span>{t('meetings.analysis.waiting', { count })}</span>
      <Link href={`/inbox?meeting=${meetingId}`} className="rounded-full bg-brand px-2.5 py-0.5 font-semibold text-brand-fg hover:opacity-90">
        {t('meetings.analysis.review')}
      </Link>
    </div>
  );
}
