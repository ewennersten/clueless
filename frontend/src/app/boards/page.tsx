import { Suspense } from 'react';

import { BoardPage } from '@/features/boards/BoardPage';

// The Boards area opens the last board, or the first-run screen without boards.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <BoardPage />
    </Suspense>
  );
}
