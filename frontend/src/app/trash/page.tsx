import { Suspense } from 'react';

import { TrashPage } from '@/features/trash/TrashPage';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <TrashPage />
    </Suspense>
  );
}
