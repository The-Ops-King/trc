import { Skeleton } from '@board/components/base/skeleton/skeleton';

/** The page's own shape while the numbers are read, so nothing jumps when they land. */
export const Loading = () => (
  <div className="page" aria-busy="true">
    <p className="muted small" role="status">Reading the numbers...</p>
    <Skeleton className="mt-3 h-9 w-full max-w-2xl" /><Skeleton className="mt-4 h-9 w-full max-w-4xl" />
    <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div>
    <div className="mt-6 grid gap-4 lg:grid-cols-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-80 rounded-2xl" />)}</div>
  </div>
);
