import React, { useMemo, useState } from 'react';
import { FolderOpen, Search, Trash2, Upload } from 'lucide-react';
import type { AnalysisSession } from '../types/cricket';

interface SessionVaultViewProps {
  sessions: AnalysisSession[];
  isLoading: boolean;
  isSignedIn: boolean;
  onSignIn: () => void;
  onOpenSession: (session: AnalysisSession) => void;
  onDeleteSession: (sessionId: string) => void;
  onGoToUpload: () => void;
}

export function SessionVaultView({
  sessions,
  isLoading,
  isSignedIn,
  onSignIn,
  onOpenSession,
  onDeleteSession,
  onGoToUpload,
}: SessionVaultViewProps) {
  const [filter, setFilter] = useState<'all' | 'batting' | 'bowling'>('all');
  const [queryText, setQueryText] = useState('');

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return sessions.filter((s) => {
      if (filter !== 'all' && s.discipline !== filter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.subType.toLowerCase().includes(q) ||
        s.primaryFocus.toLowerCase().includes(q)
      );
    });
  }, [sessions, filter, queryText]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Session Vault
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isSignedIn
              ? 'Your analyzed batting and bowling diagnostics synced across devices.'
              : 'Sign in with Google to save uploaded technique reports permanently across devices.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isSignedIn && (
            <button
              type="button"
              onClick={onSignIn}
              className="px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Sign in with Google
            </button>
          )}
          <button
            type="button"
            onClick={onGoToUpload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Analyze New Clip</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
              {tab === 'all' ? 'All Sessions' : tab}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search shots, bowling styles..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      </div>

      {/* States: Loading / Empty / Table */}
      {isLoading ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
          {[1, 2, 3].map((row) => (
            <div key={row} className="p-4 flex items-center justify-between gap-4 animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-16 h-10 bg-slate-200 dark:bg-slate-800 rounded-md" />
                <div className="space-y-1.5">
                  <div className="h-3.5 w-48 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-3 w-32 bg-slate-100 dark:bg-slate-800 rounded" />
                </div>
              </div>
              <div className="h-7 w-20 bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <div className="w-10 h-10 mx-auto rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500">
            <FolderOpen className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No saved sessions found
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Upload your first batting or bowling clip in the Analysis Studio to build your technique history and drill tracker.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToUpload}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Analyze First Clip</span>
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 font-medium">Session</th>
                  <th className="py-3 px-4 font-medium">Primary Focus</th>
                  <th className="py-3 px-4 font-medium text-right">Drills</th>
                  <th className="py-3 px-4 font-medium text-right">Date</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filtered.map((item) => {
                  const done = item.drills.filter((d) => d.completed).length;
                  const thumb = item.thumbnailDataUrl || item.sampleImageUrl;
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              className="w-16 h-10 object-cover rounded-md bg-slate-900 shrink-0"
                            />
                          ) : (
                            <div className="w-16 h-10 rounded-md bg-slate-100 dark:bg-slate-800 shrink-0" />
                          )}
                          <div>
                            <button
                              type="button"
                              onClick={() => onOpenSession(item)}
                              className="font-semibold text-slate-900 dark:text-slate-100 hover:text-emerald-700 dark:hover:text-emerald-400 text-left"
                            >
                              {item.title}
                            </button>
                            <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                              <span className="capitalize">{item.discipline}</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.subType}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {item.durationSec.toFixed(1)}s
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400 max-w-xs">
                        <p className="line-clamp-2">{item.primaryFocus}</p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {done}/{item.drills.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenSession(item)}
                            className="px-2.5 py-1.5 font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded-md transition-colors"
                          >
                            Open
                          </button>
                          {!item.isSample && (
                            <button
                              type="button"
                              onClick={() => onDeleteSession(item.id)}
                              className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors"
                              title="Delete session"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
