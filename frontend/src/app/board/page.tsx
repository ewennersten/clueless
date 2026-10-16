import { Suspense } from 'react';

import { BoardPage } from '@/features/boards/BoardPage';

// Static export has no dynamic segments: the board id is a query parameter.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <BoardPage />
    </Suspense>
  );
}
