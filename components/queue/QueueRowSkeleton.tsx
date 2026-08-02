/**
 * Placeholder for a queue row while the seeded patients fetch is still in
 * flight. Same shape as QueueRow's compact button (so nothing reflows once
 * real rows swap in), pulsing rather than static text ("Waiting on...") -
 * a loading state should read as "loading," not as a sentence to parse.
 */
export function QueueRowSkeleton() {
  return (
    <div className="flex w-full animate-pulse items-center justify-between gap-3 rounded-photon border border-border bg-surface px-4 py-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="h-3.5 w-32 rounded-full bg-foreground/10" />
        <div className="h-3 w-24 rounded-full bg-foreground/[0.07]" />
      </div>
      <div className="h-5 w-24 shrink-0 rounded-full bg-foreground/[0.07]" />
    </div>
  );
}
