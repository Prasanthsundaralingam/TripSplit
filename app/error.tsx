'use client';

import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { Button, Card } from '@/components/ui/Primitives';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <Card className="max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-red-500/10 text-red-600">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-bold text-foreground">Something went wrong</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {error.message || 'An unexpected error occurred while loading this page.'}
        </p>
        <div className="mt-5 flex items-center justify-center gap-3">
          <Button onClick={reset}>Try Again</Button>
          <Link href="/">
            <Button variant="outline">Back Home</Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
