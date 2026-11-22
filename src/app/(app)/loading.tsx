export default function AppLoading() {
  return (
    <div className="flex flex-col gap-6 animate-pulse" aria-busy="true" aria-label="Loading page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="h-8 w-52 rounded-control border-2 border-line bg-bg-2" />
          <div className="h-4 w-72 rounded-control bg-bg-2" />
        </div>
        <div className="flex gap-2">
          <div className="h-10 w-32 rounded-control border-2 border-line bg-card shadow-hard-xs" />
          <div className="h-10 w-36 rounded-control border-2 border-line bg-card shadow-hard-xs" />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="h-9 w-20 rounded-control border-2 border-hair bg-card" />
        <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
        <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
        <div className="h-9 w-24 rounded-control border-2 border-hair bg-card" />
      </div>

      <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-md space-y-3">
        <div className="h-10 w-full rounded-control bg-bg-2" />
        <div className="h-14 w-full rounded-control bg-bg-2/70" />
        <div className="h-14 w-full rounded-control bg-bg-2/70" />
        <div className="h-14 w-full rounded-control bg-bg-2/70" />
        <div className="h-14 w-full rounded-control bg-bg-2/70" />
      </div>
    </div>
  );
}
