import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Search,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import { COACH_PLATFORM_FEE_PCT, SHOWCASE_COACHES } from '../data/coachesCatalog';
import type {
  AnalysisSession,
  CoachProfile,
  CoachingEngagementType,
  CoachingRequest,
  CoachingRequestStatus,
} from '../types/cricket';

interface FindCoachViewProps {
  liveCoaches: CoachProfile[];
  isLoadingCoaches: boolean;
  playerRequests: CoachingRequest[];
  availableSessions: AnalysisSession[];
  preselectedSession: AnalysisSession | null;
  activeCoachId?: string;
  isSignedIn: boolean;
  onRequestSignIn: () => void;
  onSubmitBooking: (payload: {
    coach: CoachProfile;
    session: AnalysisSession;
    engagementType: CoachingEngagementType;
    playerGoal: string;
  }) => Promise<void>;
  onCancelRequest: (request: CoachingRequest) => Promise<void>;
  onOpenSession: (session: AnalysisSession) => void;
  onClearPreselectedSession: () => void;
}

const STATUS_LABELS: Record<CoachingRequestStatus, { text: string; toneClass: string }> = {
  pending: {
    text: 'Awaiting Coach',
    toneClass: 'text-amber-700 dark:text-amber-400',
  },
  in_review: {
    text: 'In Review',
    toneClass: 'text-sky-700 dark:text-sky-400',
  },
  completed: {
    text: 'Feedback Ready',
    toneClass: 'text-emerald-700 dark:text-emerald-400',
  },
  declined: {
    text: 'Cancelled / Closed',
    toneClass: 'text-slate-500 dark:text-slate-400',
  },
};

export function FindCoachView({
  liveCoaches,
  isLoadingCoaches,
  playerRequests,
  availableSessions,
  preselectedSession,
  activeCoachId,
  isSignedIn,
  onRequestSignIn,
  onSubmitBooking,
  onCancelRequest,
  onOpenSession,
  onClearPreselectedSession,
}: FindCoachViewProps) {
  const [subTab, setSubTab] = useState<'directory' | 'requests'>('directory');
  const [searchQuery, setSearchQuery] = useState('');
  const [disciplineFilter, setDisciplineFilter] = useState<'all' | 'batting' | 'bowling'>('all');
  const [fastTurnaroundOnly, setFastTurnaroundOnly] = useState(false);

  const [bookingCoach, setBookingCoach] = useState<CoachProfile | null>(null);
  const [engagementType, setEngagementType] = useState<CoachingEngagementType>('async_review');
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    preselectedSession?.id || availableSessions[0]?.id || ''
  );
  const [playerGoal, setPlayerGoal] = useState('');
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bookingBanner, setBookingBanner] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedSession) {
      setSelectedSessionId(preselectedSession.id);
      setSubTab('directory');
    }
  }, [preselectedSession]);

  const combinedCoaches = useMemo(() => {
    const seen = new Set<string>();
    const list: CoachProfile[] = [];
    for (const c of [...liveCoaches, ...SHOWCASE_COACHES]) {
      if (!seen.has(c.coachId)) {
        seen.add(c.coachId);
        list.push(c);
      }
    }
    return list;
  }, [liveCoaches]);

  const filteredCoaches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedCoaches.filter((coach) => {
      if (disciplineFilter !== 'all' && !coach.disciplines.includes(disciplineFilter)) {
        return false;
      }
      if (fastTurnaroundOnly && coach.turnaroundHours > 24) {
        return false;
      }
      if (!q) return true;
      const hay = [
        coach.displayName,
        coach.headline,
        coach.location,
        coach.credentialBadge,
        ...coach.specialties,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [combinedCoaches, disciplineFilter, fastTurnaroundOnly, searchQuery]);

  const openBookingModal = (coach: CoachProfile, type: CoachingEngagementType) => {
    setBookingCoach(coach);
    setEngagementType(type);
    setBookingError(null);
    const defaultSession = preselectedSession || availableSessions[0];
    if (defaultSession) {
      setSelectedSessionId(defaultSession.id);
      setPlayerGoal(
        `Focus area: ${defaultSession.primaryFocus} Please check my ${defaultSession.subType.toLowerCase()} alignment and suggest one key net cue.`
      );
    }
  };

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingCoach) return;

    const chosenSession =
      availableSessions.find((s) => s.id === selectedSessionId) || availableSessions[0];
    if (!chosenSession) {
      setBookingError('Analyze or select a session clip first before sending to a coach.');
      return;
    }
    if (!bookingCoach.isShowcase && !isSignedIn) {
      setBookingError('Please sign in with Google to submit a request to a live coach.');
      return;
    }
    if (playerGoal.trim().length < 5) {
      setBookingError('Describe what you want the coach to look at (at least 5 characters).');
      return;
    }

    setBookingError(null);
    setIsSubmitting(true);
    try {
      await onSubmitBooking({
        coach: bookingCoach,
        session: chosenSession,
        engagementType,
        playerGoal: playerGoal.trim(),
      });
      setBookingBanner(
        engagementType === 'monthly_1on1'
          ? `1-on-1 monthly coaching request sent to ${bookingCoach.displayName}.`
          : `Async video review request sent to ${bookingCoach.displayName}.`
      );
      setBookingCoach(null);
      setPlayerGoal('');
      onClearPreselectedSession();
      setSubTab('requests');
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Unable to submit coaching request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const pendingOrActiveCount = playerRequests.filter(
    (r) => r.status === 'pending' || r.status === 'in_review' || r.status === 'completed'
  ).length;

  return (
    <div className="space-y-5">
      {/* Header & Sub-Tab Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Find a Specialist Cricket Coach
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Send your AI-tracked clip & joint telemetry for a 48h breakdown or ongoing 1-on-1 coaching.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('directory')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'directory'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Coach Directory ({combinedCoaches.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('requests')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              subTab === 'requests'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            My Coaching & Feedback ({pendingOrActiveCount})
          </button>
        </div>
      </div>

      {preselectedSession && subTab === 'directory' && (
        <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-semibold text-emerald-900 dark:text-emerald-300">
              Clip ready to attach: {preselectedSession.title}
            </p>
            <p className="text-emerald-800 dark:text-emerald-400">
              Pick a coach below to send your phase breakdown and joint metrics directly.
            </p>
          </div>
          <button
            type="button"
            onClick={onClearPreselectedSession}
            className="text-emerald-800 dark:text-emerald-300 font-medium underline"
          >
            Clear attachment
          </button>
        </div>
      )}

      {bookingBanner && (
        <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{bookingBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setBookingBanner(null)}
            className="font-medium underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {subTab === 'directory' && (
        <div className="space-y-5">
          {/* Search & Filter Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by specialty (cover drive, front-knee brace, leg spin) or city..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'batting', 'bowling'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDisciplineFilter(d)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors capitalize whitespace-nowrap shrink-0 ${
                    disciplineFilter === d
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {d === 'all' ? 'All Disciplines' : d}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setFastTurnaroundOnly((v) => !v)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  fastTurnaroundOnly
                    ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                24h Turnaround
              </button>
            </div>
          </div>

          {isLoadingCoaches ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading verified coach roster...</span>
            </div>
          ) : filteredCoaches.length === 0 ? (
            <div className="p-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-center space-y-2">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No coaches match those filters
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setDisciplineFilter('all');
                  setFastTurnaroundOnly(false);
                }}
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {filteredCoaches.map((coach) => {
                const isMyCoach = activeCoachId === coach.coachId;
                return (
                  <div
                    key={coach.coachId}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                              {coach.displayName}
                            </h2>
                            {isMyCoach && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                <UserCheck className="w-3.5 h-3.5" />
                                Active 1-on-1 Coach
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {coach.credentialBadge}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3 h-3" />
                              {coach.location}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{coach.isShowcase ? 'Sample Roster' : 'Live Verified Coach'}</span>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                            <span>{coach.ratingAvg.toFixed(1)}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {coach.completedReviewsCount} reviews
                          </p>
                        </div>
                      </div>

                      <p className="text-sm font-medium text-slate-800 dark:text-slate-200 leading-snug">
                        {coach.headline}
                      </p>

                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {coach.bio}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400 pt-1">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Specialties:
                        </span>
                        <span>{coach.specialties.join(' · ')}</span>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <Clock className="w-3.5 h-3.5" />
                        <span>{coach.turnaroundHours}h turnaround</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{coach.disciplines.join(' & ')}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openBookingModal(coach, 'async_review')}
                          className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors tabular-nums whitespace-nowrap shrink-0"
                        >
                          Clip Review ${coach.asyncReviewFeeUsd}
                        </button>
                        <button
                          type="button"
                          onClick={() => openBookingModal(coach, 'monthly_1on1')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors tabular-nums whitespace-nowrap shrink-0"
                        >
                          <span>1-on-1 ${coach.monthlyCoachingFeeUsd}/mo</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'requests' && (
        <div className="space-y-4">
          {!isSignedIn && (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-slate-600 dark:text-slate-400">
                Sign in with Google to save live coach reviews and receive feedback across sessions.
              </span>
              <button
                type="button"
                onClick={onRequestSignIn}
                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                Sign in with Google
              </button>
            </div>
          )}

          {playerRequests.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                No coaching requests yet
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Attach any analyzed batting or bowling session to get personalized drill plans and angle breakdowns from a human coach.
              </p>
              <button
                type="button"
                onClick={() => setSubTab('directory')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
              >
                Browse Coaches
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {playerRequests.map((req) => {
                const statusInfo = STATUS_LABELS[req.status] || STATUS_LABELS.pending;
                const matchedSession = availableSessions.find((s) => s.title === req.sessionTitle);
                return (
                  <div
                    key={req.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`font-semibold ${statusInfo.toneClass}`}>
                            {statusInfo.text}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {req.engagementType === 'monthly_1on1'
                              ? 'Monthly 1-on-1 Coaching'
                              : 'Async Clip Review'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            ${req.priceUsd}
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {req.coachName} — {req.sessionTitle}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                          {req.discipline} · {req.subType} · {req.handedness}-handed · Submitted{' '}
                          {new Date(req.createdAt).toLocaleDateString()}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {matchedSession && (
                          <button
                            type="button"
                            onClick={() => onOpenSession(matchedSession)}
                            className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            Open Clip
                          </button>
                        )}
                        {req.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => void onCancelRequest(req)}
                            className="px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:underline"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start text-xs">
                      {req.keyframeDataUrl && (
                        <div className="md:col-span-3 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 aspect-video">
                          <img
                            src={req.keyframeDataUrl}
                            alt={req.sessionTitle}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div
                        className={`${
                          req.keyframeDataUrl ? 'md:col-span-9' : 'md:col-span-12'
                        } space-y-2`}
                      >
                        <p className="text-slate-700 dark:text-slate-300">
                          <strong className="text-slate-900 dark:text-slate-100">Your Goal:</strong>{' '}
                          {req.playerGoal}
                        </p>
                        <p className="text-slate-500 dark:text-slate-400">
                          <strong className="text-slate-700 dark:text-slate-300">
                            Telemetry Sent:
                          </strong>{' '}
                          {req.phasesSummary}
                        </p>
                      </div>
                    </div>

                    {req.coachFeedback && (
                      <div className="p-4 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/70 space-y-2.5 text-xs">
                        <p className="font-semibold text-emerald-900 dark:text-emerald-300">
                          Coach Technical Breakdown
                        </p>
                        <p className="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                          {req.coachFeedback}
                        </p>
                        {req.coachCue && (
                          <p className="font-medium text-emerald-800 dark:text-emerald-400">
                            Next-Net Cue: “{req.coachCue}”
                          </p>
                        )}
                        {req.recommendedDrillTitle && (
                          <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50 space-y-1">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              Assigned Drill: {req.recommendedDrillTitle}
                            </p>
                            {req.recommendedDrillSteps && req.recommendedDrillSteps.length > 0 && (
                              <ol className="list-decimal list-inside space-y-0.5 text-slate-700 dark:text-slate-300">
                                {req.recommendedDrillSteps.map((step, i) => (
                                  <li key={i}>{step}</li>
                                ))}
                              </ol>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Booking Modal */}
      {bookingCoach && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="book-coach-modal-title"
        >
          <form
            onSubmit={handleConfirmBooking}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-lg overflow-hidden my-auto"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h2
                  id="book-coach-modal-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  Book {bookingCoach.displayName}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {bookingCoach.credentialBadge} · {bookingCoach.turnaroundHours}h turnaround
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBookingCoach(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setEngagementType('async_review')}
                  className={`p-3 rounded-lg border text-left space-y-1 transition-colors ${
                    engagementType === 'async_review'
                      ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/25'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Async Clip Review
                  </p>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    ${bookingCoach.asyncReviewFeeUsd} one-time
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Single video breakdown + drill plan
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setEngagementType('monthly_1on1')}
                  className={`p-3 rounded-lg border text-left space-y-1 transition-colors ${
                    engagementType === 'monthly_1on1'
                      ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/25'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    1-on-1 Monthly
                  </p>
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    ${bookingCoach.monthlyCoachingFeeUsd}/mo
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Weekly net check-ins & ongoing drills
                  </p>
                </button>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Attach Analyzed Session Clip
                </span>
                <select
                  value={selectedSessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  {availableSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.discipline} · {s.subType})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  What would you like {bookingCoach.displayName.split(' ')[0]} to focus on?
                </span>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={playerGoal}
                  onChange={(e) => setPlayerGoal(e.target.value)}
                  placeholder="Example: Losing balance to the off-side on half-volleys against 75mph pace."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </label>

              {bookingCoach.isShowcase && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Note: Showcase coaches run an instant interactive demo booking in your browser. Real coaches you publish in Coach Portal save directly to Firestore.
                </p>
              )}

              {!bookingCoach.isShowcase && !isSignedIn && (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
                  <span>Sign in with Google to send a live request to this coach.</span>
                  <button
                    type="button"
                    onClick={onRequestSignIn}
                    className="font-semibold underline shrink-0"
                  >
                    Sign in
                  </button>
                </div>
              )}

              {bookingError && (
                <p className="text-xs text-red-700 dark:text-red-400">{bookingError}</p>
              )}

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Total:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    $
                    {engagementType === 'monthly_1on1'
                      ? bookingCoach.monthlyCoachingFeeUsd
                      : bookingCoach.asyncReviewFeeUsd}
                  </strong>{' '}
                  · {COACH_PLATFORM_FEE_PCT}% platform fee included
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBookingCoach(null)}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors"
                  >
                    {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Send Clip & Book</span>
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
