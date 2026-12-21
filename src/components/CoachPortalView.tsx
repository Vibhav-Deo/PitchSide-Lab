import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  DollarSign,
  Loader2,
  LogIn,
  Send,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { COACH_PLATFORM_FEE_PCT } from '../data/coachesCatalog';
import type { CoachProfileInput, CoachResponsePayload } from '../lib/firebase';
import type { CoachProfile, CoachingRequest, Discipline } from '../types/cricket';

export type CoachPortalTab = 'overview' | 'inbox' | 'profile';

interface CoachPortalViewProps {
  activeTab: CoachPortalTab;
  onChangeTab: (tab: CoachPortalTab) => void;
  isSignedIn: boolean;
  userDisplayName?: string | null;
  onRequestSignIn: () => void;
  coachProfile: CoachProfile | null;
  inboxRequests: CoachingRequest[];
  isLoadingInbox: boolean;
  onSaveCoachProfile: (input: CoachProfileInput) => Promise<void>;
  onRespondToRequest: (request: CoachingRequest, payload: CoachResponsePayload) => Promise<void>;
  onAddSimulatedInboxRequest: () => void;
}

export function CoachPortalView({
  activeTab,
  onChangeTab,
  isSignedIn,
  userDisplayName,
  onRequestSignIn,
  coachProfile,
  inboxRequests,
  isLoadingInbox,
  onSaveCoachProfile,
  onRespondToRequest,
  onAddSimulatedInboxRequest,
}: CoachPortalViewProps) {
  // Coach profile editor state
  const [displayName, setDisplayName] = useState(
    coachProfile?.displayName || userDisplayName || ''
  );
  const [credentialBadge, setCredentialBadge] = useState(
    coachProfile?.credentialBadge || 'ECB Level 2 Coach'
  );
  const [location, setLocation] = useState(coachProfile?.location || 'London · Remote');
  const [headline, setHeadline] = useState(
    coachProfile?.headline || 'Batting alignment & seam bowling video biomechanics coach'
  );
  const [bio, setBio] = useState(
    coachProfile?.bio ||
      'Helping club and academy cricketers translate frame-by-frame joint telemetry into repeatable net routines.'
  );
  const [disciplines, setDisciplines] = useState<Discipline[]>(
    coachProfile?.disciplines || ['batting', 'bowling']
  );
  const [specialtiesText, setSpecialtiesText] = useState(
    coachProfile?.specialties.join(', ') || 'Cover Drive, Front-Knee Brace, Head Stillness'
  );
  const [asyncReviewFeeUsd, setAsyncReviewFeeUsd] = useState(
    coachProfile?.asyncReviewFeeUsd ?? 29
  );
  const [monthlyCoachingFeeUsd, setMonthlyCoachingFeeUsd] = useState(
    coachProfile?.monthlyCoachingFeeUsd ?? 119
  );
  const [turnaroundHours, setTurnaroundHours] = useState(coachProfile?.turnaroundHours ?? 48);
  const [acceptingPlayers, setAcceptingPlayers] = useState(
    coachProfile?.acceptingPlayers ?? true
  );
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Inbox inspector state
  const [inboxFilter, setInboxFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(
    inboxRequests[0]?.id ?? null
  );
  const [feedbackDraft, setFeedbackDraft] = useState('');
  const [cueDraft, setCueDraft] = useState('');
  const [drillTitleDraft, setDrillTitleDraft] = useState('');
  const [drillStepsText, setDrillStepsText] = useState('');
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  const [replyNotice, setReplyNotice] = useState<string | null>(null);

  useEffect(() => {
    if (coachProfile) {
      setDisplayName(coachProfile.displayName);
      setCredentialBadge(coachProfile.credentialBadge);
      setLocation(coachProfile.location);
      setHeadline(coachProfile.headline);
      setBio(coachProfile.bio);
      setDisciplines(coachProfile.disciplines);
      setSpecialtiesText(coachProfile.specialties.join(', '));
      setAsyncReviewFeeUsd(coachProfile.asyncReviewFeeUsd);
      setMonthlyCoachingFeeUsd(coachProfile.monthlyCoachingFeeUsd);
      setTurnaroundHours(coachProfile.turnaroundHours);
      setAcceptingPlayers(coachProfile.acceptingPlayers);
    } else if (userDisplayName && !displayName) {
      setDisplayName(userDisplayName);
    }
  }, [coachProfile, userDisplayName]);

  useEffect(() => {
    if (!selectedRequestId && inboxRequests.length > 0) {
      setSelectedRequestId(inboxRequests[0].id);
    }
  }, [inboxRequests, selectedRequestId]);

  const selectedRequest =
    inboxRequests.find((r) => r.id === selectedRequestId) || inboxRequests[0] || null;

  useEffect(() => {
    if (!selectedRequest) return;
    setFeedbackDraft(selectedRequest.coachFeedback || '');
    setCueDraft(selectedRequest.coachCue || '');
    setDrillTitleDraft(selectedRequest.recommendedDrillTitle || '');
    setDrillStepsText(
      selectedRequest.recommendedDrillSteps ? selectedRequest.recommendedDrillSteps.join('\n') : ''
    );
    setReplyNotice(null);
  }, [selectedRequest?.id]);

  const pendingCount = inboxRequests.filter(
    (r) => r.status === 'pending' || r.status === 'in_review'
  ).length;
  const completedRequests = inboxRequests.filter((r) => r.status === 'completed');
  const activeRetainerPlayers = new Set(
    inboxRequests
      .filter((r) => r.engagementType === 'monthly_1on1' && r.status !== 'declined')
      .map((r) => r.playerId)
  ).size;
  const grossEarnedUsd = completedRequests.reduce((sum, r) => sum + r.priceUsd, 0);
  const netEarnedUsd = Math.round(grossEarnedUsd * (1 - COACH_PLATFORM_FEE_PCT / 100));

  const filteredInbox = inboxRequests.filter((r) => {
    if (inboxFilter === 'pending') return r.status === 'pending' || r.status === 'in_review';
    if (inboxFilter === 'completed') return r.status === 'completed';
    return true;
  });

  const handleToggleDiscipline = (d: Discipline) => {
    setDisciplines((prev) => {
      if (prev.includes(d)) {
        return prev.length > 1 ? prev.filter((item) => item !== d) : prev;
      }
      return [...prev, d];
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSignedIn) {
      onRequestSignIn();
      return;
    }
    setProfileNotice(null);
    setProfileError(null);
    setIsSavingProfile(true);
    try {
      const parsedSpecialties = specialtiesText
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .slice(0, 6);

      await onSaveCoachProfile({
        displayName,
        headline,
        bio,
        specialties: parsedSpecialties,
        disciplines,
        credentialBadge,
        location,
        asyncReviewFeeUsd,
        monthlyCoachingFeeUsd,
        turnaroundHours,
        acceptingPlayers,
      });
      setProfileNotice(
        acceptingPlayers
          ? 'Coach profile published. Players can now discover and book you in Find a Coach.'
          : 'Coach profile saved (currently hidden from marketplace listings).'
      );
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to save coach profile.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSendCoachReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest) return;
    if (!feedbackDraft.trim()) {
      setReplyNotice('Write your technical feedback before submitting.');
      return;
    }
    setIsSubmittingReply(true);
    setReplyNotice(null);
    try {
      const steps = drillStepsText
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .slice(0, 5);

      await onRespondToRequest(selectedRequest, {
        status: 'completed',
        coachFeedback: feedbackDraft.trim(),
        coachCue: cueDraft.trim() || undefined,
        recommendedDrillTitle: drillTitleDraft.trim() || undefined,
        recommendedDrillSteps: steps.length > 0 ? steps : undefined,
      });
      setReplyNotice('Feedback & assigned drill sent to player.');
    } finally {
      setIsSubmittingReply(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Coach Portal Sub-Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Coach Workspace
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Review incoming player clips, prescribe drills, and manage your public coaching rates.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'inbox', label: `Review Inbox (${pendingCount})` },
              { id: 'profile', label: 'Profile & Rates' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onChangeTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === t.id
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {!isSignedIn && (
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Sign in to publish your Coach Listing & receive live player requests
            </p>
            <p className="text-slate-500 dark:text-slate-400">
              You can also test the Review Inbox locally with a simulated player clip submission.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestSignIn}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign in with Google</span>
          </button>
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Pending Reviews</span>
                <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              </div>
              <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {pendingCount}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Target SLA: {coachProfile?.turnaroundHours ?? 48}h
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Active 1-on-1 Players</span>
                <UserCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {activeRetainerPlayers}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                ${coachProfile?.monthlyCoachingFeeUsd ?? 119}/mo retainer rate
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Completed Reviews</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {completedRequests.length}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {coachProfile?.ratingAvg.toFixed(1) ?? '5.0'} avg rating
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Est. Net Earnings</span>
                <DollarSign className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                ${netEarnedUsd}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                After {COACH_PLATFORM_FEE_PCT}% platform fee (${grossEarnedUsd} gross)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Player Submissions
                </h2>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={onAddSimulatedInboxRequest}
                    className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                  >
                    + Simulate Player Request
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTab('inbox')}
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    Open Inbox
                  </button>
                </div>
              </div>

              {inboxRequests.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  No player submissions yet. Publish your coach profile or click “Simulate Player Request” to test reviewing a player’s clip.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {inboxRequests.slice(0, 4).map((req) => (
                    <button
                      key={req.id}
                      type="button"
                      onClick={() => {
                        setSelectedRequestId(req.id);
                        onChangeTab('inbox');
                      }}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/60 dark:hover:bg-slate-800/30 px-2 rounded-lg transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {req.playerName} · {req.sessionTitle}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate capitalize">
                          {req.discipline} · {req.subType} ·{' '}
                          {req.engagementType === 'monthly_1on1' ? '1-on-1 Retainer' : 'Clip Review'}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-medium shrink-0 tabular-nums ${
                          req.status === 'completed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {req.status === 'completed' ? 'Completed' : `$${req.priceUsd} · Pending`}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Marketplace Listing Status
                </h2>
                {coachProfile ? (
                  <>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Listed as <strong className="text-slate-900 dark:text-slate-100">{coachProfile.displayName}</strong> ({coachProfile.acceptingPlayers ? 'Accepting new players' : 'Paused'}).
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Rates: ${coachProfile.asyncReviewFeeUsd} clip review · ${coachProfile.monthlyCoachingFeeUsd}/mo 1-on-1
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    You have not published your public coach card yet. Add your credentials and rates so players can find and book you.
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onChangeTab('profile')}
                className="w-full py-2 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
              >
                {coachProfile ? 'Edit Coach Profile & Rates' : 'Publish Coach Profile'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: REVIEW INBOX */}
      {activeTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Request List */}
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(['all', 'pending', 'completed'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setInboxFilter(f)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize ${
                      inboxFilter === f
                        ? 'bg-slate-900 dark:bg-slate-700 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onAddSimulatedInboxRequest}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                <Sparkles className="w-3 h-3" />
                <span>Simulate</span>
              </button>
            </div>

            {isLoadingInbox ? (
              <div className="py-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading inbox...</span>
              </div>
            ) : filteredInbox.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <ClipboardList className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No requests in this filter yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredInbox.map((req) => {
                  const active = selectedRequest?.id === req.id;
                  return (
                    <button
                      key={req.id}
                      type="button"
                      onClick={() => setSelectedRequestId(req.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors space-y-1 ${
                        active
                          ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/25'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {req.playerName}
                        </span>
                        <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                          ${req.priceUsd}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 truncate">
                        {req.sessionTitle}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                        {req.status === 'completed' ? 'Completed' : 'Pending review'} · {req.subType}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Detail & Feedback Editor */}
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            {!selectedRequest ? (
              <div className="py-12 text-center space-y-2">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Select a player submission to inspect
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Or click “Simulate” on the left to load a sample player clip and telemetry packet.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSendCoachReview} className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                      {selectedRequest.discipline} · {selectedRequest.subType} ·{' '}
                      {selectedRequest.handedness}-handed ·{' '}
                      {selectedRequest.engagementType === 'monthly_1on1'
                        ? 'Monthly 1-on-1'
                        : 'Async Clip Review'}
                    </p>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {selectedRequest.playerName} — {selectedRequest.sessionTitle}
                    </h2>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    Your Net: $
                    {Math.round(
                      selectedRequest.priceUsd * (1 - (selectedRequest.platformFeePct || 15) / 100)
                    )}
                  </span>
                </div>

                {/* Snapshot & Telemetry */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                  {selectedRequest.keyframeDataUrl && (
                    <div className="md:col-span-5 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 aspect-video">
                      <img
                        src={selectedRequest.keyframeDataUrl}
                        alt={selectedRequest.sessionTitle}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div
                    className={`${
                      selectedRequest.keyframeDataUrl ? 'md:col-span-7' : 'md:col-span-12'
                    } space-y-2.5 text-xs`}
                  >
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-1">
                      <p className="font-semibold text-slate-900 dark:text-slate-200">
                        Player Goal
                      </p>
                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                        {selectedRequest.playerGoal}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-1">
                      <p className="font-semibold text-slate-900 dark:text-slate-200">
                        AI Phase & Joint Telemetry Summary
                      </p>
                      <p className="text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-line">
                        {selectedRequest.phasesSummary}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Coach Reply Fields */}
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Coach Technical Feedback
                    </span>
                    <textarea
                      rows={4}
                      maxLength={2500}
                      value={feedbackDraft}
                      onChange={(e) => setFeedbackDraft(e.target.value)}
                      placeholder="Explain the root biomechanical cause, what holds up well, and how to sequence their next net..."
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Single Next-Net Cue
                      </span>
                      <input
                        type="text"
                        maxLength={240}
                        value={cueDraft}
                        onChange={(e) => setCueDraft(e.target.value)}
                        placeholder="e.g. Nose over front knee at contact"
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Assigned Drill Title
                      </span>
                      <input
                        type="text"
                        maxLength={120}
                        value={drillTitleDraft}
                        onChange={(e) => setDrillTitleDraft(e.target.value)}
                        placeholder="e.g. Drop-Feed Top-Hand Hold"
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Drill Execution Steps (one per line, up to 5)
                    </span>
                    <textarea
                      rows={3}
                      value={drillStepsText}
                      onChange={(e) => setDrillStepsText(e.target.value)}
                      placeholder={'Set a cone 12 inches outside off stump.\nPause for 1 second at impact to check head alignment.'}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </label>

                  {replyNotice && (
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      {replyNotice}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="submit"
                      disabled={isSubmittingReply}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors"
                    >
                      {isSubmittingReply ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {selectedRequest.status === 'completed'
                          ? 'Update Feedback'
                          : 'Complete & Send Feedback'}
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: COACH PROFILE & RATES */}
      {activeTab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Public Coach Profile & Marketplace Rates
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Zero monthly listing fee. PitchSide retains a {COACH_PLATFORM_FEE_PCT}% service fee per completed booking.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={acceptingPlayers}
                onChange={(e) => setAcceptingPlayers(e.target.checked)}
                className="accent-emerald-700 w-4 h-4"
              />
              <span>Accepting New Players</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Coach Display Name
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Coaching Credential
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={credentialBadge}
                onChange={(e) => setCredentialBadge(e.target.value)}
                placeholder="ECB Level 3 / CA Level 2"
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Location / Timezone
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="London · Remote"
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Specialty Headline
            </span>
            <input
              type="text"
              required
              minLength={5}
              maxLength={140}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Coaching Bio & Methodology
            </span>
            <textarea
              rows={3}
              required
              minLength={10}
              maxLength={800}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 block">
                Disciplines Coached
              </span>
              <div className="flex items-center gap-3 pt-1">
                {(['batting', 'bowling'] as const).map((d) => (
                  <label
                    key={d}
                    className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 capitalize cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={disciplines.includes(d)}
                      onChange={() => handleToggleDiscipline(d)}
                      className="accent-emerald-700 w-4 h-4"
                    />
                    <span>{d}</span>
                  </label>
                ))}
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Specialties (comma-separated, max 6)
              </span>
              <input
                type="text"
                value={specialtiesText}
                onChange={(e) => setSpecialtiesText(e.target.value)}
                placeholder="Cover Drive, Front-Knee Brace, Wrist Spin"
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Async Clip Review Fee (USD)
              </span>
              <input
                type="number"
                min={5}
                max={500}
                value={asyncReviewFeeUsd}
                onChange={(e) => setAsyncReviewFeeUsd(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                You earn ${Math.round(asyncReviewFeeUsd * (1 - COACH_PLATFORM_FEE_PCT / 100))} net
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Monthly 1-on-1 Retainer (USD)
              </span>
              <input
                type="number"
                min={20}
                max={1000}
                value={monthlyCoachingFeeUsd}
                onChange={(e) => setMonthlyCoachingFeeUsd(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                You earn ${Math.round(monthlyCoachingFeeUsd * (1 - COACH_PLATFORM_FEE_PCT / 100))} net/mo
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Turnaround SLA (hours)
              </span>
              <input
                type="number"
                min={12}
                max={168}
                step={12}
                value={turnaroundHours}
                onChange={(e) => setTurnaroundHours(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </label>
          </div>

          {profileError && (
            <p className="text-xs text-red-700 dark:text-red-400">{profileError}</p>
          )}
          {profileNotice && (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              {profileNotice}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="submit"
              disabled={isSavingProfile}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors"
            >
              {isSavingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isSignedIn ? 'Save & Publish Coach Profile' : 'Sign in to Publish'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
