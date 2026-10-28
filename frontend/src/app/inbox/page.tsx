import { Suspense } from 'react';

import { InboxPage } from '@/features/inbox/InboxPage';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <InboxPage />
    </Suspense>
  );
}
