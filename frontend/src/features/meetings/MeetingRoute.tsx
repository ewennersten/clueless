'use client';

/** `/meeting?id=`: the recording view while recording, the meeting page afterwards. */
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { listen } from '@tauri-apps/api/event';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useCluelessQuery } from '@/features/data';
import { Empty } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { inDesktop, MEETING_CHANGED_EVENT } from '@/lib/desktop';
import { MeetingPage } from './MeetingPage';
import { RecordingView } from './RecordingView';

export function MeetingRoute() {
  const { t } = useTranslation();
  const id = useSearchParams().get('id');
  const { data, loading, reload } = useCluelessQuery(() => (id ? clueless.meetings.get(id) : Promise.resolve(null)), [id]);

  // AppShell throttles the global refresh, so this meeting follows its own events at once.
  useEffect(() => {
    if (!id || !inDesktop()) return;
    const stop = listen<{ meetingId: string }>(MEETING_CHANGED_EVENT, ({ payload }) => {
      if (payload.meetingId === id) reload();
    });
    return () => {
      void stop.then((unlisten) => unlisten());
    };
  }, [id, reload]);

  if (!data) {
    if (loading) return null;
    return (
      <div className="h-full overflow-y-auto">
        <Empty>{t('meetings.notFound')}</Empty>
        <p className="text-center">
          <Link href="/meetings" className="text-link underline hover:text-link-hover">
            {t('meetings.backToList')}
          </Link>
        </p>
      </div>
    );
  }
  const { meeting } = data;
  if (meeting.status === 'recording') return <RecordingView key={meeting.id} detail={data} />;

  return <MeetingPage key={meeting.id} detail={data} />;
}
