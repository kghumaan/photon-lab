import type { ReactNode } from "react";

/**
 * "What is this, who's it for" - spelled out in plain terms rather than left
 * to a one-line subtitle. Also where the technical trace lives now: it used
 * to be its own separate box, but that meant two boxes competing for the
 * same sidebar space, one of them often empty (the trace before a request
 * is selected, or this explainer once one is). One box, two sections -
 * the who/what content up top (fixed height, it doesn't grow), the trace
 * below it getting whatever vertical room is left over, which is most of
 * the box once there's real trace content to show.
 */
export function ExplainerPanel({
  title,
  who,
  what,
  trace,
}: {
  title: string;
  who: ReactNode;
  what: ReactNode;
  trace: ReactNode;
}) {
  return (
    <div className="flex h-[75vh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm lg:h-[min(46rem,100vh-4rem)] lg:w-[20rem]">
      <header className="shrink-0 border-b border-border bg-surface px-4 py-3">
        <p
          className="text-[0.6875rem] font-semibold uppercase text-foreground/50"
          style={{ letterSpacing: "0.06em" }}
        >
          {title}
        </p>
      </header>
      <div className="shrink-0 px-4 py-4">
        <dl className="space-y-4">
          <div>
            <dt
              className="text-[0.625rem] font-semibold uppercase text-foreground/40"
              style={{ letterSpacing: "0.06em" }}
            >
              Who this is for
            </dt>
            <dd className="mt-1 text-[0.8125rem] leading-relaxed text-foreground/70">{who}</dd>
          </div>
          <div>
            <dt
              className="text-[0.625rem] font-semibold uppercase text-foreground/40"
              style={{ letterSpacing: "0.06em" }}
            >
              What you&apos;re doing here
            </dt>
            <dd className="mt-1 text-[0.8125rem] leading-relaxed text-foreground/70">{what}</dd>
          </div>
        </dl>
      </div>
      {trace}
    </div>
  );
}
