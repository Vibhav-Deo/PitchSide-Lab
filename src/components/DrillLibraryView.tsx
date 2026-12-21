import React, { useState } from 'react';
import { CURATED_DRILL_CATALOG } from '../data/samplesAndDrills';

export function DrillLibraryView() {
  const [filter, setFilter] = useState<'all' | 'batting' | 'bowling'>('all');

  const items = CURATED_DRILL_CATALOG.filter((d) =>
    filter === 'all' ? true : d.discipline === filter
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Solo Net Drill Library
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Practical corrective drills designed for self-coached club cricketers with cones, a tee, or a single partner.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(['all', 'batting', 'bowling'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 ${
                filter === tab
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab === 'all' ? 'All Drills' : tab}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {items.map((drill) => (
          <div
            key={drill.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 flex flex-col justify-between"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="capitalize font-medium text-emerald-700 dark:text-emerald-400">
                  {drill.discipline} · {drill.focusArea}
                </span>
                <span className="font-mono tabular-nums">{drill.setsReps}</span>
              </div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {drill.title}
              </h2>
              <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                {drill.steps.map((step, i) => (
                  <li key={i} className="leading-relaxed">
                    {step}
                  </li>
                ))}
              </ol>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200">
              Cue: “{drill.cue}”
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
