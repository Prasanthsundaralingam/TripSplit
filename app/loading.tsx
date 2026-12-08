import { Skeleton } from '@/components/ui/Primitives';

export default function GlobalLoading() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-10">
      <Skeleton className="h-10 w-56" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
