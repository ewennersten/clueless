import { Suspense } from 'react';

import { PeoplePage } from '@/features/people/PeoplePage';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PeoplePage />
    </Suspense>
  );
}
