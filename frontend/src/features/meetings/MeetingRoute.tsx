'use client';

/** `/meeting?id=`: the recording view while recording, the meeting page afterwards. */
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslation } from 'react-i18next';

import { useCluelessQuery } from '@/features/data';
import { Empty } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { MeetingPage } from './MeetingPage';
import { RecordingView } from './RecordingView';

export function MeetingRoute() {
  const { t } = useTranslation();
  const id = useSearchParams().get('id');
  const { data, loading } = useCluelessQuery(() => (id ? clueless.meetings.get(id) : Promise.resolve(null)), [id]);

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
