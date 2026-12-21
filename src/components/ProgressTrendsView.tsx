import React, { useMemo } from 'react';
import { Upload } from 'lucide-react';
import type { AnalysisSession } from '../types/cricket';

interface ProgressTrendsViewProps {
  sessions: AnalysisSession[];
  onOpenSession: (session: AnalysisSession) => void;
  onGoToUpload: () => void;
}

export function ProgressTrendsView({
  sessions,
  onOpenSession,
  onGoToUpload,
}: ProgressTrendsViewProps) {
  const stats = useMemo(() => {
    const realSessions = sessions.filter((s) => !s.isSample);
    const source = realSessions.length > 0 ? realSessions : sessions;
    const battingCount = source.filter((s) => s.discipline === 'batting').length;
    const bowlingCount = source.filter((s) => s.discipline === 'bowling').length;
    const totalDrills = source.reduce((acc, s) => acc + s.drills.length, 0);
    const completedDrills = source.reduce(
      (acc, s) => acc + s.drills.filter((d) => d.completed).length,
      0
    );

    const faultCounts = new Map<string, { count: number; discipline: string }>();
    for (const s of source) {
      for (const f of s.faults) {
        const key = f.phaseName || f.title;
        const existing = faultCounts.get(key);
        faultCounts.set(key, {
          count: (existing?.count || 0) + 1,
          discipline: s.discipline,
        });
      }
    }

    const recurringPhases = Array.from(faultCounts.entries())
      .map(([phase, info]) => ({ phase, ...info }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      isUsingSamplesOnly: realSessions.length === 0,
      totalCount: source.length,
      battingCount,
      bowlingCount,
      totalDrills,
      completedDrills,
      recurringPhases,
      timeline: source.slice(0, 10),
    };
  }, [sessions]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Progress Trends
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {stats.isUsingSamplesOnly
              ? 'Showing baseline reference data. Upload your own clips to track personal progression.'
              : 'Aggregated from your analyzed batting and bowling sessions.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onGoToUpload}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Log New Clip</span>
        </button>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Sessions Analyzed</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {stats.totalCount}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Batting / Bowling Split</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {stats.battingCount} / {stats.bowlingCount}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Drills Practiced</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats.completedDrills}/{stats.totalDrills}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">Drill Completion</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {stats.totalDrills > 0
              ? `${Math.round((stats.completedDrills / stats.totalDrills) * 100)}%`
              : '0%'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recurring Phase Hotspots */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Most Flagged Action Phases
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Phases where mechanical refinements appear most frequently.
            </p>
          </div>
          {stats.recurringPhases.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Analyze more sessions to identify recurring phase patterns.
            </p>
          ) : (
            <div className="space-y-3">
              {stats.recurringPhases.map((item) => (
                <div key={item.phase} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {item.phase}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {item.count} {item.count === 1 ? 'flag' : 'flags'}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full"
                      style={{
                        width: `${Math.min(100, (item.count / Math.max(1, stats.totalCount)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Chronological Diagnostic Log */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Diagnostic Log
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Click any entry to inspect frames and review its drill checklist.
            </p>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {stats.timeline.map((s) => {
              const solidCount = s.phases.filter((p) => p.status === 'solid').length;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onOpenSession(s)}
                  className="w-full py-3 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-lg transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {s.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {s.primaryFocus}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <p className="text-xs font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                      {solidCount}/{s.phases.length} solid phases
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-slate-400">
                      {new Date(s.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
