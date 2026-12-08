'use client';

import { use, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Lock } from 'lucide-react';
import { TripProvider, useTripQuery } from '@/components/trip/TripContext';
import { TripShell } from '@/components/trip/TripShell';
import { Button, Card, Skeleton } from '@/components/ui/Primitives';

export default function TripLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ tripId: string }>;
}) {
  const { tripId } = use(params);
  const router = useRouter();
  const { data: bundle, isLoading, isFetching, error, refetch } = useTripQuery(tripId);
  const [code, setCode] = useState('');

  if (isLoading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-8">
        <Skeleton className="h-14 w-full" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (error || !bundle) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <Card className="w-full max-w-md p-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-lg font-bold text-foreground">Join Required to View Trip</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {error instanceof Error
              ? error.message
              : 'You must join this trip via its invite link or 6-character join code.'}
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim()) router.push(`/join/${code.trim().toUpperCase()}`);
            }}
            className="mt-4 flex gap-2"
          >
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Enter 6-char Join Code"
              className="h-10 flex-1 rounded-xl border border-border bg-surface-muted px-3 font-mono text-sm uppercase focus:border-indigo-500 focus:outline-none"
            />
            <Button type="submit">Join</Button>
          </form>

          <div className="mt-4 flex justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Retry
            </Button>
            <Link href="/">
              <Button variant="ghost" size="sm">
                Back Home
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <TripProvider tripId={tripId} bundle={bundle} isFetching={isFetching}>
      <TripShell>{children}</TripShell>
    </TripProvider>
  );
}
