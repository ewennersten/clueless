import { Suspense } from 'react';

import { AllTasksPage } from '@/features/tasks/AllTasksPage';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AllTasksPage />
    </Suspense>
  );
}
