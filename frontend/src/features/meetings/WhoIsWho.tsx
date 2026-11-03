'use client';

/**
 * "Who's who?": after a meeting, name the speakers of the call from a few of their lines
 * (no audio is kept). Each row has a person picker that can also create a person.
 * Shown until every speaker is named or the user skips.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';

import type { Meeting } from '@/bindings/Meeting';
import type { MeetingSpeaker } from '@/bindings/MeetingSpeaker';
import type { Person } from '@/bindings/Person';
import { Picker } from '@/features/boards/ListCells';
import { useMutate } from '@/features/data';
import { Avatar } from '@/features/tasks/TaskCard';
import { Button, TextInput, personName } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { speakerLabel } from './format';

const NEW_PERSON = '__new__';

/**
 * Everyone to name: room voices first, then the call. Never the mic's ordinal 0: the user in a Remote meeting,
 * the room speech outside every voice ("Room") in a Hybrid one.
 */
function listed(meeting: Meeting, speakers: MeetingSpeaker[]): MeetingSpeaker[] {
  return speakers
    .filter((s) => s.channel === 'system' || (meeting.hybrid && s.ordinal > 0))
    .sort((a, b) => Number(b.channel === 'mic') - Number(a.channel === 'mic') || a.ordinal - b.ordinal);
}

/** Whether the box should show: not finished or skipped, and someone listed is still unnamed. */
export function needsWhoIsWho(meeting: Meeting, speakers: MeetingSpeaker[]): boolean {
  return !meeting.speakersDone && meeting.transcript === 'fine' && listed(meeting, speakers).some((s) => s.personId === null);
}

function SpeakerRow({ speaker, people }: { speaker: MeetingSpeaker; people: Person[] }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const createdId = useRef<string | null>(null); // made before a failed assign: a retry assigns it instead of making another
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const label = speakerLabel(t, speaker);
  const person = people.find((p) => p.id === speaker.personId);

  const assign = (personId: string | null) => mutate(() => clueless.meetings.assignSpeaker(speaker.id, personId));
  const create = async () => {
    const displayName = name.trim();
    if (!displayName) return;
    if (createdId.current === null) {
      const created = await mutate(() => clueless.people.create({ displayName, aliases: [] }));
      if (!created) return;
      createdId.current = created.id;
    }
    if (await assign(createdId.current)) {
      createdId.current = null;
      setCreating(false);
      setName('');
    }
  };
  useEffect(() => {
    if (!creating && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [creating]);

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-surface-3 px-[7px] text-[11px] font-[650]">{label}</span>
      <span className="min-w-[12rem] flex-1 italic text-fg-muted">
        {speaker.lines.length > 0
          ? speaker.lines.map((line) => t('meetings.whoIsWho.quote', { text: line })).join(' · ')
          : t('meetings.whoIsWho.noLines')}
      </span>
      {creating ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <TextInput
            autoFocus
            aria-label={t('meetings.whoIsWho.newPersonName')}
            className="h-7 w-44"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.preventDefault();
              e.stopPropagation();
              restoreFocus.current = true;
              createdId.current = null;
              setCreating(false);
            }}
          />
          <Button type="submit" size="sm" variant="primary" disabled={!name.trim()}>
            {t('meetings.whoIsWho.create')}
          </Button>
        </form>
      ) : (
        <Picker
          label={t('meetings.whoIsWho.pickFor', { speaker: label })}
          allowNone
          selected={person ? [person.id] : []}
          items={people
            .filter((p) => !p.isMe || speaker.channel === 'mic') // Me can be a voice in the room, never on the call
            .map((p) => ({
              id: p.id,
              label: personName(p, t('people.me')),
              render: (
                <span className="flex items-center gap-1.5">
                  <Avatar person={p} size={18} />
                  {personName(p, t('people.me'))}
                </span>
              ),
            }))}
          footer={{ id: NEW_PERSON, label: t('meetings.whoIsWho.newPerson') }}
          onPick={([id], query) => {
            if (id !== NEW_PERSON) return void assign(id ?? null);
            setName(query.trim());
            setCreating(true);
          }}
          trigger={
            <button
              ref={trigger}
              type="button"
              aria-label={t('meetings.whoIsWho.pickFor', { speaker: label })}
              className="flex h-7 items-center gap-1.5 rounded-input border border-line-strong bg-surface-2 pl-2 pr-1.5 hover:border-line-hover"
            >
              {person ? personName(person, t('people.me')) : <span className="text-fg-subtle">{t('meetings.whoIsWho.pick')}</span>}
              <ChevronDown aria-hidden className="h-3 w-3" strokeWidth={1.75} />
            </button>
          }
        />
      )}
    </li>
  );
}

export function WhoIsWho({ meeting, speakers, people }: { meeting: Meeting; speakers: MeetingSpeaker[]; people: Person[] }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  return (
    <section aria-label={t('meetings.whoIsWho.title')} className="mx-4 mt-3 flex flex-col gap-2.5 rounded-lg bg-surface-1 p-3 sm:mx-6">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{t('meetings.whoIsWho.title')}</p>
          <p className="text-fg-subtle">{t(meeting.hybrid ? 'meetings.whoIsWho.hintHybrid' : 'meetings.whoIsWho.hint')}</p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void mutate(() => clueless.meetings.update(meeting.id, { speakersDone: true }))}>
          {t('meetings.whoIsWho.skip')}
        </Button>
      </div>
      <ul className="flex max-h-[40vh] flex-col gap-2 overflow-y-auto">
        {listed(meeting, speakers).map((s) => (
          <SpeakerRow key={s.id} speaker={s} people={people} />
        ))}
      </ul>
    </section>
  );
}
