export default function ActivityLoading() {
  return (
    <div className="mx-auto w-full max-w-7xl animate-pulse space-y-6 px-4 pt-6 pb-12 motion-reduce:animate-none sm:px-6">
      <div className="h-3 w-64 max-w-full rounded bg-muted" />
      <div className="grid gap-6 rounded-2xl border border-border bg-card p-4 sm:p-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-12">
        <div className="mx-auto w-full max-w-[440px]">
          <div className="aspect-square rounded-[8px] bg-muted" />
          <div className="mt-4 flex justify-center gap-2 lg:mt-5">
            {[0, 1, 2, 3].map((item) => <div key={item} className="size-12 rounded-full bg-muted" />)}
          </div>
        </div>
        <div className="space-y-6">
          <div className="h-9 w-3/4 rounded bg-muted" />
          <div className="h-5 w-40 rounded bg-muted" />
          <div className="h-9 w-36 rounded bg-muted" />
          <div className="h-28 rounded-[8px] bg-muted" />
          <div className="h-12 rounded-[8px] bg-muted" />
        </div>
      </div>
      <div className="h-24 rounded-2xl bg-muted" />
      <div className="h-32 rounded-2xl bg-muted" />
    </div>
  );
}
