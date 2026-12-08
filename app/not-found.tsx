import Link from 'next/link';
import { Compass } from 'lucide-react';
import { Button, Card } from '@/components/ui/Primitives';

export default function NotFoundPage() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <Card className="max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600">
          <Compass className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-bold text-foreground">Page Not Found</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          That link may have mistyped characters or the trip code does not exist.
        </p>
        <div className="mt-5">
          <Link href="/">
            <Button>Go to TripSplit Home</Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
