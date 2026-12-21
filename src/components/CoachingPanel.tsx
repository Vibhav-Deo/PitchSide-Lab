import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  Loader2,
  MessageSquare,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { exportDrillCardPng } from '../lib/exportSnapshot';
import type { AnalysisSession, CoachMessage, PhaseStatus } from '../types/cricket';

interface CoachingPanelProps {
  session: AnalysisSession;
  activePhaseId: string | null;
  onSelectPhase: (phaseId: string, timestampSec: number) => void;
  onToggleDrill: (drillId: string) => void;
  messages: CoachMessage[];
  onSendCoachQuestion: (question: string) => Promise<void>;
  isSignedIn: boolean;
  onRequestSignIn: () => void;
  onSendToCoach?: (session: AnalysisSession) => void;
}

type PanelTab = 'phases' | 'faults' | 'qa';

const STATUS_META: Record<PhaseStatus, { label: string; colorClass: string }> = {
  solid: {
    label: 'Solid Mechanics',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
  },
  refine: {
    label: 'Needs Refinement',
    colorClass: 'text-amber-700 dark:text-amber-400',
  },
  priority: {
    label: 'Priority Fix',
    colorClass: 'text-red-700 dark:text-red-400',
  },
};

export function CoachingPanel({
  session,
  activePhaseId,
  onSelectPhase,
  onToggleDrill,
  messages,
  onSendCoachQuestion,
  isSignedIn,
  onRequestSignIn,
  onSendToCoach,
}: CoachingPanelProps) {
  const [activeTab, setActiveTab] = useState<PanelTab>('phases');
  const [questionInput, setQuestionInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [isExportingCard, setIsExportingCard] = useState(false);

  const completedDrills = session.drills.filter((d) => d.completed).length;

  const handleExportDrillCard = async () => {
    if (isExportingCard) return;
    setIsExportingCard(true);
    try {
      await exportDrillCardPng(session);
    } finally {
      setIsExportingCard(false);
    }
  };

  const submitQuestion = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;
    setChatError(null);
    setIsSending(true);
    setQuestionInput('');
    try {
      await onSendCoachQuestion(trimmed);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to get coaching reply.');
    } finally {
      setIsSending(false);
    }
  };

  const starterPrompts =
    session.discipline === 'batting'
      ? [
          'How do I feel proper head-over-pad balance in solo nets?',
          'Which drill fixes early hand movement first?',
        ]
      : [
          'How does my front-arm pull affect pace and swing?',
          'What warm-up cue keeps my front knee braced?',
        ];

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden">
      {/* Report Summary Header */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="capitalize font-medium text-slate-700 dark:text-slate-300">
              {session.discipline}
            </span>
            <span aria-hidden="true">·</span>
            <span>{session.subType}</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">{session.handedness}-handed</span>
            <span aria-hidden="true">·</span>
            <span>
              {session.cameraAngle === 'side_on'
                ? 'Side-on'
                : session.cameraAngle === 'front_view'
                ? 'Front view'
                : 'Behind stumps'}
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {!isSignedIn && !session.isSample && (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
              >
                Sign in to save to vault
              </button>
            )}
            <button
              type="button"
              onClick={handleExportDrillCard}
              disabled={isExportingCard}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              title="Download printable next-net drill card as PNG"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExportingCard ? 'Exporting...' : 'Export Drill Card'}</span>
            </button>
          </div>
        </div>

        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug">
            {session.summaryHeadline}
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
          <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-lg p-3 space-y-1">
            <p className="font-semibold text-emerald-800 dark:text-emerald-400">Working Well</p>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              {session.strengthNote}
            </p>
          </div>
          <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 rounded-lg p-3 space-y-1">
            <p className="font-semibold text-slate-900 dark:text-slate-200">Next-Net Priority</p>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              {session.primaryFocus}
            </p>
          </div>
        </div>

        {onSendToCoach && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              Want a human specialist to verify this clip & prescribe drills?
            </span>
            <button
              type="button"
              onClick={() => onSendToCoach(session)}
              className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
            >
              Send Clip to a Coach
            </button>
          </div>
        )}
      </div>

      {/* Segmented Tab Switcher */}
      <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 bg-slate-50/70 dark:bg-slate-950/40">
        <button
          type="button"
          onClick={() => setActiveTab('phases')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'phases'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          Phases ({session.phases.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('faults')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'faults'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          Faults & Drills ({completedDrills}/{session.drills.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('qa')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'qa'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          Coach Q&A
        </button>
      </div>

      {/* Tab Body */}
      <div className="p-5 flex-1 overflow-y-auto max-h-[600px] space-y-4">
        {activeTab === 'phases' && (
          <div className="space-y-3">
            {session.phases.map((phase, idx) => {
              const isSelected = phase.id === activePhaseId;
              const statusInfo = STATUS_META[phase.status] || STATUS_META.refine;
              return (
                <button
                  key={phase.id}
                  type="button"
                  onClick={() => onSelectPhase(phase.id, phase.timestampSec)}
                  className={`w-full text-left p-4 rounded-lg border transition-colors space-y-2.5 ${
                    isSelected
                      ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {phase.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-xs font-medium ${statusInfo.colorClass}`}>
                        {statusInfo.label}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <Clock className="w-3 h-3" />
                        {phase.timestampSec.toFixed(2)}s
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {phase.observation}
                  </p>

                  {phase.keyMetrics && phase.keyMetrics.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                      {phase.keyMetrics.map((km) => (
                        <div key={km.label} className="flex items-baseline gap-1.5 text-xs">
                          <span className="text-slate-500 dark:text-slate-400">{km.label}:</span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {km.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {activeTab === 'faults' && (
          <div className="space-y-5">
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tracking-wide">
                Prioritized Biomechanical Faults
              </h3>
              {session.faults.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No major faults flagged in this clip. Continue reinforcing your baseline rhythm.
                </p>
              ) : (
                session.faults.map((fault) => (
                  <div
                    key={fault.id}
                    className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        {fault.severity === 'high' ? (
                          <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {fault.title}
                          </h4>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Phase: {fault.phaseName} ·{' '}
                            <span
                              className={
                                fault.severity === 'high'
                                  ? 'text-red-700 dark:text-red-400 font-medium'
                                  : fault.severity === 'medium'
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : 'text-slate-600 dark:text-slate-400 font-medium'
                              }
                            >
                              {fault.severity === 'high'
                                ? 'High Priority'
                                : fault.severity === 'medium'
                                ? 'Moderate Priority'
                                : 'Minor Refinement'}
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 pl-6">
                      <p>
                        <strong className="text-slate-800 dark:text-slate-200">Cause:</strong>{' '}
                        {fault.cause}
                      </p>
                      <p>
                        <strong className="text-slate-800 dark:text-slate-200">Match Impact:</strong>{' '}
                        {fault.impact}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tracking-wide">
                Corrective Net Drills
              </h3>
              {session.drills.map((drill) => (
                <div
                  key={drill.id}
                  className={`p-4 rounded-lg border space-y-3 transition-colors ${
                    drill.completed
                      ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50/30 dark:bg-emerald-950/15'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {drill.title}
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {drill.focusArea} ·{' '}
                        <span className="font-mono tabular-nums">{drill.setsReps}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleDrill(drill.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                        drill.completed
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{drill.completed ? 'Practiced' : 'Mark Practiced'}</span>
                    </button>
                  </div>

                  <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600 dark:text-slate-400">
                    {drill.steps.map((step, i) => (
                      <li key={i} className="leading-relaxed">
                        {step}
                      </li>
                    ))}
                  </ol>

                  <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                    Coaching Cue: “{drill.cue}”
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'qa' && (
          <div className="flex flex-col h-full space-y-4">
            {messages.length === 0 ? (
              <div className="space-y-3 py-2">
                <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
                  <MessageSquare className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <p>
                    Ask follow-up questions about this clip’s alignment, how to adjust a drill for solo practice, or what to film next.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => submitQuestion(prompt)}
                      className="text-left px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-lg text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 ml-6'
                        : 'bg-emerald-50/50 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/60 text-slate-800 dark:text-slate-200 mr-4'
                    }`}
                  >
                    <p className="font-semibold mb-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {m.role === 'user' ? 'You' : 'PitchSide Coach'}
                    </p>
                    <p className="whitespace-pre-wrap">{m.text}</p>
                  </div>
                ))}
              </div>
            )}

            {chatError && (
              <p className="text-xs text-red-700 dark:text-red-400">{chatError}</p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(questionInput);
              }}
              className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 mt-auto"
            >
              <input
                type="text"
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                placeholder="Ask about a phase, joint angle, or drill..."
                className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <button
                type="submit"
                disabled={!questionInput.trim() || isSending}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {isSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>Ask</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
