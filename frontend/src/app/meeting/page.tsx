import { Suspense } from 'react';

import { MeetingRoute } from '@/features/meetings/MeetingRoute';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <MeetingRoute />
    </Suspense>
  );
}
