import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Activity,
  BookOpen,
  ClipboardList,
  Columns2,
  FolderArchive,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  Plus,
  Sun,
  TrendingUp,
  UserCheck,
  UserCog,
  Video,
} from 'lucide-react';
import { CoachingPanel } from './components/CoachingPanel';
import { CoachPortalView, type CoachPortalTab } from './components/CoachPortalView';
import { CompareStageView } from './components/CompareStageView';
import { DrillLibraryView } from './components/DrillLibraryView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FindCoachView } from './components/FindCoachView';
import { IntakeUploader } from './components/IntakeUploader';
import { PricingModal } from './components/PricingModal';
import { ProgressTrendsView } from './components/ProgressTrendsView';
import { SessionVaultView } from './components/SessionVaultView';
import { VideoPoseStage } from './components/VideoPoseStage';
import { COACH_PLATFORM_FEE_PCT, FREE_MONTHLY_ANALYSIS_LIMIT } from './data/coachesCatalog';
import { SAMPLE_SESSIONS } from './data/samplesAndDrills';
import {
  auth,
  cancelPendingCoachingRequest,
  createCoachingRequest,
  deleteAnalysisSession,
  ensureUserProfile,
  getMyCoachProfile,
  listAnalysisSessions,
  listCoachInboxRequests,
  listCoachMessages,
  listPlayerCoachingRequests,
  listPublicCoaches,
  recordPlayerAnalysisUsage,
  respondToCoachingRequest,
  sanitizeId,
  saveAnalysisSession,
  saveCoachMessage,
  signInWithGoogle,
  signOutUser,
  updateSessionDrills,
  updateUserPreferencesAndPlan,
  upsertCoachProfile,
  type CoachProfileInput,
  type CoachResponsePayload,
} from './lib/firebase';
import type { ExtractedFrame } from './lib/videoFrames';
import type {
  AccountMode,
  AnalysisSession,
  CoachMessage,
  CoachProfile,
  CoachingEngagementType,
  CoachingRequest,
  PlanTier,
  PoseTimelineSample,
  UserProfile,
} from './types/cricket';

type NavView = 'studio' | 'compare' | 'coaches' | 'vault' | 'drills' | 'trends';

const PLAYER_VIEW_LABELS: Record<NavView, string> = {
  studio: 'Analysis Studio',
  compare: 'Compare Clips',
  coaches: 'Find a Coach',
  vault: 'Session Vault',
  drills: 'Drill Library',
  trends: 'Progress Trends',
};

const COACH_TAB_LABELS: Record<CoachPortalTab, string> = {
  overview: 'Coach Overview',
  inbox: 'Review Inbox',
  profile: 'Coach Profile & Rates',
};

const EMPTY_FRAMES: ExtractedFrame[] = [];
const EMPTY_POSE_TIMELINE: PoseTimelineSample[] = [];

function buildPhasesSummary(session: AnalysisSession): string {
  const lines = session.phases.slice(0, 5).map((p) => {
    const metrics = (p.keyMetrics || []).map((m) => `${m.label}: ${m.value}`).join(', ');
    return `${p.name} (${p.timestampSec.toFixed(2)}s, ${p.status}): ${p.observation}${
      metrics ? ` [${metrics}]` : ''
    }`;
  });
  return lines.join(' | ').slice(0, 1180) || session.summaryHeadline;
}

function PitchSideApp() {
  const [navView, setNavView] = useState<NavView>('studio');
  const [coachTab, setCoachTab] = useState<CoachPortalTab>('overview');
  const [isDark, setIsDark] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Guest / fallback plan & mode state before sign-in
  const [guestAccountMode, setGuestAccountMode] = useState<AccountMode>('player');
  const [guestPlanTier, setGuestPlanTier] = useState<PlanTier>('free');
  const [guestUsageCount, setGuestUsageCount] = useState(0);
  const [isPricingOpen, setIsPricingOpen] = useState(false);

  const [savedSessions, setSavedSessions] = useState<AnalysisSession[]>([]);
  const [isLoadingVault, setIsLoadingVault] = useState(false);

  // Marketplace & Coach Portal state
  const [liveCoaches, setLiveCoaches] = useState<CoachProfile[]>([]);
  const [isLoadingCoaches, setIsLoadingCoaches] = useState(false);
  const [playerRequests, setPlayerRequests] = useState<CoachingRequest[]>([]);
  const [preselectedCoachSession, setPreselectedCoachSession] = useState<AnalysisSession | null>(
    null
  );

  const [coachProfile, setCoachProfile] = useState<CoachProfile | null>(null);
  const [coachInboxRequests, setCoachInboxRequests] = useState<CoachingRequest[]>([]);
  const [isLoadingCoachInbox, setIsLoadingCoachInbox] = useState(false);

  const [activeSession, setActiveSession] = useState<AnalysisSession | null>(null);
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);
  const [activePhaseId, setActivePhaseId] = useState<string | null>(null);
  const [seekTrigger, setSeekTrigger] = useState<{ timestampSec: number; nonce: number } | null>(
    null
  );
  const [framesBySession, setFramesBySession] = useState<Record<string, ExtractedFrame[]>>({});
  const [poseTimelineBySession, setPoseTimelineBySession] = useState<
    Record<string, PoseTimelineSample[]>
  >({});
  const [trimRangeBySession, setTrimRangeBySession] = useState<
    Record<string, { startSec: number; endSec: number }>
  >({});
  const [messagesBySession, setMessagesBySession] = useState<Record<string, CoachMessage[]>>({});

  const accountMode: AccountMode = userProfile?.accountMode ?? guestAccountMode;
  const planTier: PlanTier = userProfile?.planTier ?? guestPlanTier;
  const monthlyUsed: number = userProfile?.monthlyAnalysisCount ?? guestUsageCount;

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  // Revoke object URL on unmount or video replacement
  useEffect(() => {
    return () => {
      if (activeVideoUrl) {
        URL.revokeObjectURL(activeVideoUrl);
      }
    };
  }, [activeVideoUrl]);

  // Load public coach directory for marketplace browsing
  useEffect(() => {
    setIsLoadingCoaches(true);
    listPublicCoaches()
      .then((coaches) => setLiveCoaches(coaches))
      .catch(() => {
        // Non-blocking fallback to showcase catalog
      })
      .finally(() => setIsLoadingCoaches(false));
  }, []);

  // Auth listener & cloud session/marketplace loader
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);

      if (!fbUser) {
        setUserProfile(null);
        setSavedSessions([]);
        setCoachProfile(null);
        setCoachInboxRequests([]);
        setPlayerRequests((prev) => prev.filter((r) => r.playerId === 'guest'));
        return;
      }

      setIsLoadingVault(true);
      setIsLoadingCoachInbox(true);
      try {
        const profile = await ensureUserProfile({
          uid: fbUser.uid,
          displayName: fbUser.displayName,
          email: fbUser.email,
        });
        setUserProfile(profile);

        const [items, myRequests, myCoachDoc, myInbox] = await Promise.all([
          listAnalysisSessions(fbUser.uid),
          listPlayerCoachingRequests(fbUser.uid).catch(() => []),
          getMyCoachProfile(fbUser.uid).catch(() => null),
          listCoachInboxRequests(fbUser.uid).catch(() => []),
        ]);
        setSavedSessions(items);
        setPlayerRequests(myRequests);
        setCoachProfile(myCoachDoc);
        setCoachInboxRequests(myInbox);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to sync session vault.');
      } finally {
        setIsLoadingVault(false);
        setIsLoadingCoachInbox(false);
      }
    });
    return unsub;
  }, []);

  // Load persisted Q&A messages when opening a saved session
  useEffect(() => {
    if (!authReady || !user || !activeSession || activeSession.isSample) return;
    const sessionId = activeSession.id;
    if (messagesBySession[sessionId]) return;

    listCoachMessages(user.uid, sessionId)
      .then((msgs) => {
        setMessagesBySession((prev) => ({ ...prev, [sessionId]: msgs }));
      })
      .catch(() => {
        // Non-blocking: leave chat empty on transient read failure
      });
  }, [authReady, user, activeSession, messagesBySession]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    try {
      await signOutUser();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    }
  };

  const handleSwitchAccountMode = async (mode: AccountMode) => {
    setGuestAccountMode(mode);
    if (userProfile) {
      setUserProfile((prev) => (prev ? { ...prev, accountMode: mode } : prev));
    }
    if (user) {
      void updateUserPreferencesAndPlan(user.uid, { accountMode: mode }).catch(() => {});
    }
  };

  const handleSelectPlan = async (tier: PlanTier) => {
    setGuestPlanTier(tier);
    if (userProfile) {
      setUserProfile((prev) => (prev ? { ...prev, planTier: tier } : prev));
    }
    if (user) {
      try {
        await updateUserPreferencesAndPlan(user.uid, { planTier: tier });
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to save subscription tier.');
      }
    }
  };

  const openSessionInStudio = useCallback(
    (session: AnalysisSession, videoUrl: string | null = null) => {
      setActiveVideoUrl(videoUrl);
      setActiveSession(session);
      const firstPhase = session.phases[0];
      setActivePhaseId(firstPhase?.id ?? null);
      if (firstPhase) {
        setSeekTrigger({ timestampSec: firstPhase.timestampSec, nonce: Date.now() });
      }
      setGuestAccountMode('player');
      setUserProfile((prev) => (prev ? { ...prev, accountMode: 'player' } : prev));
      setNavView('studio');
    },
    []
  );

  const handleAnalysisComplete = async (
    result: Omit<AnalysisSession, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
    videoObjectUrl: string | null,
    extractedFrames?: ExtractedFrame[],
    poseTimeline?: PoseTimelineSample[],
    trimRange?: { startSec: number; endSec: number }
  ) => {
    const newId = sanitizeId(`session_${Date.now()}`);
    const nowIso = new Date().toISOString();

    let createdSession: AnalysisSession = {
      ...result,
      id: newId,
      ownerId: user?.uid || 'guest',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (user) {
      try {
        createdSession = await saveAnalysisSession(user.uid, {
          ...result,
          id: newId,
        });
        const usage = await recordPlayerAnalysisUsage(
          user.uid,
          userProfile?.monthlyAnalysisCount ?? 0,
          userProfile?.usageMonth
        );
        setUserProfile((prev) =>
          prev
            ? {
                ...prev,
                usageMonth: usage.usageMonth,
                monthlyAnalysisCount: usage.monthlyAnalysisCount,
              }
            : prev
        );
      } catch (err) {
        setAuthError(
          err instanceof Error ? err.message : 'Analyzed clip, but cloud save failed.'
        );
      }
    } else {
      setGuestUsageCount((c) => c + 1);
    }

    if (extractedFrames && extractedFrames.length > 0) {
      setFramesBySession((prev) => ({ ...prev, [createdSession.id]: extractedFrames }));
    }
    if (poseTimeline && poseTimeline.length > 0) {
      setPoseTimelineBySession((prev) => ({ ...prev, [createdSession.id]: poseTimeline }));
    }
    if (trimRange) {
      setTrimRangeBySession((prev) => ({ ...prev, [createdSession.id]: trimRange }));
    }
    setSavedSessions((prev) => [createdSession, ...prev]);
    openSessionInStudio(createdSession, videoObjectUrl);
  };

  const handleStartNewAnalysis = () => {
    setActiveVideoUrl(null);
    setActiveSession(null);
    setActivePhaseId(null);
    if (accountMode !== 'player') {
      void handleSwitchAccountMode('player');
    }
    setNavView('studio');
  };

  const handleSelectPhase = (phaseId: string, timestampSec: number) => {
    setActivePhaseId(phaseId);
    setSeekTrigger({ timestampSec, nonce: Date.now() });
  };

  const handleToggleDrill = async (drillId: string) => {
    if (!activeSession) return;
    const updatedDrills = activeSession.drills.map((d) =>
      d.id === drillId ? { ...d, completed: !d.completed } : d
    );
    const updatedSession: AnalysisSession = {
      ...activeSession,
      drills: updatedDrills,
      updatedAt: new Date().toISOString(),
    };

    setActiveSession(updatedSession);
    setSavedSessions((prev) =>
      prev.map((s) => (s.id === updatedSession.id ? updatedSession : s))
    );

    if (user && !updatedSession.isSample) {
      try {
        await updateSessionDrills(user.uid, updatedSession.id, updatedDrills);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed updating drill status.');
      }
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setSavedSessions((prev) => prev.filter((s) => s.id !== sessionId));
    if (activeSession?.id === sessionId) {
      setActiveSession(null);
    }
    if (user) {
      try {
        await deleteAnalysisSession(user.uid, sessionId);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed deleting session.');
      }
    }
  };

  const handleSendCoachQuestion = async (question: string) => {
    if (!activeSession) return;
    const sessionId = activeSession.id;
    const existingMsgs = messagesBySession[sessionId] || [];

    const userMsg: CoachMessage = {
      id: sanitizeId(`msg_u_${Date.now()}`),
      ownerId: user?.uid || 'guest',
      sessionId,
      role: 'user',
      text: question,
      createdAt: new Date().toISOString(),
    };

    const withUser = [...existingMsgs, userMsg];
    setMessagesBySession((prev) => ({ ...prev, [sessionId]: withUser }));

    if (user && !activeSession.isSample) {
      void saveCoachMessage(user.uid, sessionId, {
        id: userMsg.id,
        role: 'user',
        text: userMsg.text,
      }).catch(() => {});
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 30000);

    let res: Response;
    try {
      res = await fetch('/api/coach-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          sessionContext: activeSession,
          history: existingMsgs.map((m) => ({ role: m.role, text: m.text })),
          question,
        }),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Coach Q&A timed out. Please try asking again.');
      }
      throw err;
    } finally {
      window.clearTimeout(timeoutId);
    }

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Coach response failed.');
    }

    const aiMsg: CoachMessage = {
      id: sanitizeId(`msg_a_${Date.now()}`),
      ownerId: user?.uid || 'guest',
      sessionId,
      role: 'assistant',
      text: data.reply,
      createdAt: new Date().toISOString(),
    };

    setMessagesBySession((prev) => ({
      ...prev,
      [sessionId]: [...(prev[sessionId] || withUser), aiMsg],
    }));

    if (user && !activeSession.isSample) {
      void saveCoachMessage(user.uid, sessionId, {
        id: aiMsg.id,
        role: 'assistant',
        text: aiMsg.text,
      }).catch(() => {});
    }
  };

  const handleSendSessionToCoach = (session: AnalysisSession) => {
    setPreselectedCoachSession(session);
    void handleSwitchAccountMode('player');
    setNavView('coaches');
  };

  const handleSubmitCoachBooking = async ({
    coach,
    session,
    engagementType,
    playerGoal,
  }: {
    coach: CoachProfile;
    session: AnalysisSession;
    engagementType: CoachingEngagementType;
    playerGoal: string;
  }) => {
    const priceUsd =
      engagementType === 'monthly_1on1' ? coach.monthlyCoachingFeeUsd : coach.asyncReviewFeeUsd;
    const keyframeCandidate =
      session.thumbnailDataUrl && session.thumbnailDataUrl.length <= 150000
        ? session.thumbnailDataUrl
        : session.sampleImageUrl && session.sampleImageUrl.length <= 150000
        ? session.sampleImageUrl
        : undefined;
    const phasesSummary = buildPhasesSummary(session);

    if (coach.isShowcase || !user) {
      const nowIso = new Date().toISOString();
      const demoRequest: CoachingRequest = {
        id: sanitizeId(`demo_req_${Date.now()}`),
        playerId: user?.uid || 'guest',
        playerName: userProfile?.displayName || user?.displayName || 'Club Player',
        coachId: coach.coachId,
        coachName: coach.displayName,
        engagementType,
        priceUsd,
        platformFeePct: COACH_PLATFORM_FEE_PCT,
        status: 'pending',
        sessionTitle: session.title,
        discipline: session.discipline,
        subType: session.subType,
        handedness: session.handedness,
        cameraAngle: session.cameraAngle,
        primaryFocus: session.primaryFocus,
        playerGoal,
        keyframeDataUrl: keyframeCandidate,
        phasesSummary,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setPlayerRequests((prev) => [demoRequest, ...prev]);
      return;
    }

    const created = await createCoachingRequest(user.uid, {
      playerName: userProfile?.displayName || user.displayName || 'Club Player',
      coachId: coach.coachId,
      coachName: coach.displayName,
      engagementType,
      priceUsd,
      platformFeePct: COACH_PLATFORM_FEE_PCT,
      sessionTitle: session.title,
      discipline: session.discipline,
      subType: session.subType,
      handedness: session.handedness,
      cameraAngle: session.cameraAngle,
      primaryFocus: session.primaryFocus,
      playerGoal,
      keyframeDataUrl: keyframeCandidate,
      phasesSummary,
    });
    setPlayerRequests((prev) => [created, ...prev]);

    if (coach.coachId === user.uid) {
      setCoachInboxRequests((prev) => [created, ...prev]);
    }

    if (engagementType === 'monthly_1on1') {
      setUserProfile((prev) => (prev ? { ...prev, activeCoachId: coach.coachId } : prev));
      void updateUserPreferencesAndPlan(user.uid, { activeCoachId: coach.coachId }).catch(() => {});
    }
  };

  const handleCancelCoachingRequest = async (req: CoachingRequest) => {
    setPlayerRequests((prev) =>
      prev.map((r) => (r.id === req.id ? { ...r, status: 'declined' } : r))
    );
    if (!req.id.startsWith('demo_req_') && user) {
      await cancelPendingCoachingRequest(req.id);
    }
  };

  const handleSaveCoachProfile = async (input: CoachProfileInput) => {
    if (!user) return;
    const saved = await upsertCoachProfile(user.uid, input);
    setCoachProfile(saved);
    setLiveCoaches((prev) => {
      const others = prev.filter((c) => c.coachId !== saved.coachId);
      return saved.acceptingPlayers ? [saved, ...others] : others;
    });
  };

  const handleRespondToCoachRequest = async (
    req: CoachingRequest,
    payload: CoachResponsePayload
  ) => {
    const nowIso = new Date().toISOString();
    if (!req.id.startsWith('sim_') && user) {
      await respondToCoachingRequest(req.id, payload);
    }
    const patch = (r: CoachingRequest): CoachingRequest =>
      r.id === req.id
        ? {
            ...r,
            status: payload.status,
            coachFeedback: payload.coachFeedback ?? r.coachFeedback,
            coachCue: payload.coachCue ?? r.coachCue,
            recommendedDrillTitle: payload.recommendedDrillTitle ?? r.recommendedDrillTitle,
            recommendedDrillSteps: payload.recommendedDrillSteps ?? r.recommendedDrillSteps,
            respondedAt: nowIso,
            updatedAt: nowIso,
          }
        : r;

    setCoachInboxRequests((prev) => prev.map(patch));
    setPlayerRequests((prev) => prev.map(patch));
  };

  const handleAddSimulatedInboxRequest = () => {
    const sample = SAMPLE_SESSIONS[0];
    const nowIso = new Date().toISOString();
    const simReq: CoachingRequest = {
      id: sanitizeId(`sim_${Date.now()}`),
      playerId: 'sim_player_rohan',
      playerName: 'Rohan Sharma (Sample Player)',
      coachId: user?.uid || 'local_coach',
      coachName: coachProfile?.displayName || user?.displayName || 'PitchSide Coach',
      engagementType: 'async_review',
      priceUsd: coachProfile?.asyncReviewFeeUsd ?? 29,
      platformFeePct: COACH_PLATFORM_FEE_PCT,
      status: 'pending',
      sessionTitle: sample.title,
      discipline: sample.discipline,
      subType: sample.subType,
      handedness: sample.handedness,
      cameraAngle: sample.cameraAngle,
      primaryFocus: sample.primaryFocus,
      playerGoal:
        'Struggling with losing front-shoulder alignment when driving full deliveries outside off stump.',
      keyframeDataUrl: sample.sampleImageUrl,
      phasesSummary: buildPhasesSummary(sample),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    setCoachInboxRequests((prev) => [simReq, ...prev]);
    setCoachTab('inbox');
  };

  const combinedVaultSessions =
    savedSessions.length > 0 ? savedSessions : SAMPLE_SESSIONS;

  const allCompareSessions = [
    ...(activeSession &&
    !savedSessions.some((s) => s.id === activeSession.id) &&
    !SAMPLE_SESSIONS.some((s) => s.id === activeSession.id)
      ? [activeSession]
      : []),
    ...savedSessions,
    ...SAMPLE_SESSIONS.filter((sample) => !savedSessions.some((s) => s.id === sample.id)),
  ];

  const remainingFreeAnalyses = Math.max(0, FREE_MONTHLY_ANALYSIS_LIMIT - monthlyUsed);
  const currentBreadcrumb =
    accountMode === 'coach' ? COACH_TAB_LABELS[coachTab] : PLAYER_VIEW_LABELS[navView];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col md:flex-row">
      {/* Sidebar Navigation Rail */}
      <aside className="w-full md:w-64 bg-white dark:bg-slate-900 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 shrink-0 flex flex-col justify-between">
        <div className="p-4 space-y-5">
          <div className="flex items-center justify-between md:justify-start gap-2.5 px-2 pt-1">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                <Activity className="w-4 h-4" />
              </div>
              <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
                PitchSide Lab
              </span>
            </div>
          </div>

          {/* Portal Switcher: Player vs Coach */}
          <div className="p-1 bg-slate-100 dark:bg-slate-800 rounded-lg grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => void handleSwitchAccountMode('player')}
              className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                accountMode === 'player'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Player Portal
            </button>
            <button
              type="button"
              onClick={() => void handleSwitchAccountMode('coach')}
              className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                accountMode === 'coach'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Coach Portal
            </button>
          </div>

          {accountMode === 'player' ? (
            <nav className="flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
              <button
                type="button"
                onClick={() => setNavView('studio')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  navView === 'studio'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Video className="w-4 h-4 shrink-0" />
                <span>Analysis Studio</span>
              </button>

              <button
                type="button"
                onClick={() => setNavView('compare')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  navView === 'compare'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Columns2 className="w-4 h-4 shrink-0" />
                <span>Compare Clips</span>
              </button>

              <button
                type="button"
                onClick={() => setNavView('coaches')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  navView === 'coaches'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <UserCheck className="w-4 h-4 shrink-0" />
                <span>Find a Coach</span>
              </button>

              <button
                type="button"
                onClick={() => setNavView('vault')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  navView === 'vault'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <FolderArchive className="w-4 h-4 shrink-0" />
                <span>Session Vault</span>
              </button>

              <button
                type="button"
                onClick={() => setNavView('drills')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  navView === 'drills'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <BookOpen className="w-4 h-4 shrink-0" />
                <span>Drill Library</span>
              </button>

              <button
                type="button"
                onClick={() => setNavView('trends')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  navView === 'trends'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <TrendingUp className="w-4 h-4 shrink-0" />
                <span>Progress Trends</span>
              </button>
            </nav>
          ) : (
            <nav className="flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
              <button
                type="button"
                onClick={() => setCoachTab('overview')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  coachTab === 'overview'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                <span>Coach Overview</span>
              </button>

              <button
                type="button"
                onClick={() => setCoachTab('inbox')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  coachTab === 'inbox'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <ClipboardList className="w-4 h-4 shrink-0" />
                <span>Review Inbox</span>
              </button>

              <button
                type="button"
                onClick={() => setCoachTab('profile')}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  coachTab === 'profile'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <UserCog className="w-4 h-4 shrink-0" />
                <span>Coach Profile & Rates</span>
              </button>
            </nav>
          )}
        </div>

        {/* Sidebar Footer: Plan Quota, Theme & Auth */}
        <div className="hidden md:block p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          {/* Subscription Plan Card */}
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {planTier === 'player_pro' ? 'Player Pro' : 'Club Free'}
              </span>
              <button
                type="button"
                onClick={() => setIsPricingOpen(true)}
                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
              >
                {planTier === 'player_pro' ? 'Manage' : 'Upgrade'}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {planTier === 'player_pro'
                ? 'Unlimited monthly clip analyses'
                : `${remainingFreeAnalyses} of ${FREE_MONTHLY_ANALYSIS_LIMIT} free analyses left`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <span>{isDark ? 'Film Room Dark' : 'Daylight Lab'}</span>
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          {user ? (
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {user.displayName || 'Club Player'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {user.email}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 rounded-md"
                title="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSignIn}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign in with Google</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="h-14 px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0">
            <span className="font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {currentBreadcrumb}
            </span>
            {accountMode === 'player' && navView === 'studio' && activeSession && (
              <>
                <span aria-hidden="true">/</span>
                <span className="truncate">{activeSession.title}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleStartNewAnalysis}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Analysis</span>
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-5 md:p-6 max-w-[1360px] w-full mx-auto space-y-5">
          {authError && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-4">
              <span>{authError}</span>
              <button
                type="button"
                onClick={() => setAuthError(null)}
                className="font-medium underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {accountMode === 'coach' ? (
            <CoachPortalView
              activeTab={coachTab}
              onChangeTab={setCoachTab}
              isSignedIn={Boolean(user)}
              userDisplayName={user?.displayName}
              onRequestSignIn={handleSignIn}
              coachProfile={coachProfile}
              inboxRequests={coachInboxRequests}
              isLoadingInbox={isLoadingCoachInbox}
              onSaveCoachProfile={handleSaveCoachProfile}
              onRespondToRequest={handleRespondToCoachRequest}
              onAddSimulatedInboxRequest={handleAddSimulatedInboxRequest}
            />
          ) : (
            <>
              {navView === 'studio' && !activeSession && (
                <IntakeUploader
                  onAnalysisComplete={handleAnalysisComplete}
                  onLoadSample={(sample) => openSessionInStudio(sample, null)}
                  planTier={planTier}
                  monthlyUsed={monthlyUsed}
                  monthlyLimit={FREE_MONTHLY_ANALYSIS_LIMIT}
                  onOpenPricing={() => setIsPricingOpen(true)}
                />
              )}

              {navView === 'studio' && activeSession && (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                  <div className="xl:col-span-7">
                    <VideoPoseStage
                      session={activeSession}
                      videoUrl={activeVideoUrl}
                      extractedFrames={framesBySession[activeSession.id] || EMPTY_FRAMES}
                      poseTimeline={poseTimelineBySession[activeSession.id] || EMPTY_POSE_TIMELINE}
                      trimRange={trimRangeBySession[activeSession.id]}
                      activePhaseId={activePhaseId}
                      seekTrigger={seekTrigger}
                      onPhaseSelect={handleSelectPhase}
                      onReplaceVideo={handleStartNewAnalysis}
                    />
                  </div>
                  <div className="xl:col-span-5">
                    <CoachingPanel
                      session={activeSession}
                      activePhaseId={activePhaseId}
                      onSelectPhase={handleSelectPhase}
                      onToggleDrill={handleToggleDrill}
                      messages={messagesBySession[activeSession.id] || []}
                      onSendCoachQuestion={handleSendCoachQuestion}
                      isSignedIn={Boolean(user)}
                      onRequestSignIn={handleSignIn}
                      onSendToCoach={handleSendSessionToCoach}
                    />
                  </div>
                </div>
              )}

              {navView === 'compare' && (
                <CompareStageView
                  sessions={allCompareSessions}
                  activeSessionId={activeSession?.id ?? null}
                  activeVideoUrl={activeVideoUrl}
                  framesBySession={framesBySession}
                  poseTimelineBySession={poseTimelineBySession}
                  trimRangeBySession={trimRangeBySession}
                  onOpenInStudio={(s) =>
                    openSessionInStudio(s, s.id === activeSession?.id ? activeVideoUrl : null)
                  }
                  onGoToUpload={handleStartNewAnalysis}
                />
              )}

              {navView === 'coaches' && (
                <FindCoachView
                  liveCoaches={liveCoaches}
                  isLoadingCoaches={isLoadingCoaches}
                  playerRequests={playerRequests}
                  availableSessions={allCompareSessions}
                  preselectedSession={preselectedCoachSession}
                  activeCoachId={userProfile?.activeCoachId}
                  isSignedIn={Boolean(user)}
                  onRequestSignIn={handleSignIn}
                  onSubmitBooking={handleSubmitCoachBooking}
                  onCancelRequest={handleCancelCoachingRequest}
                  onOpenSession={(s) => openSessionInStudio(s, null)}
                  onClearPreselectedSession={() => setPreselectedCoachSession(null)}
                />
              )}

              {navView === 'vault' && (
                <SessionVaultView
                  sessions={combinedVaultSessions}
                  isLoading={isLoadingVault}
                  isSignedIn={Boolean(user)}
                  onSignIn={handleSignIn}
                  onOpenSession={(s) => openSessionInStudio(s, null)}
                  onDeleteSession={handleDeleteSession}
                  onGoToUpload={handleStartNewAnalysis}
                />
              )}

              {navView === 'drills' && <DrillLibraryView />}

              {navView === 'trends' && (
                <ProgressTrendsView
                  sessions={combinedVaultSessions}
                  onOpenSession={(s) => openSessionInStudio(s, null)}
                  onGoToUpload={handleStartNewAnalysis}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Pricing & Plan Modal */}
      <PricingModal
        isOpen={isPricingOpen}
        onClose={() => setIsPricingOpen(false)}
        currentPlan={planTier}
        monthlyUsed={monthlyUsed}
        isSignedIn={Boolean(user)}
        onSelectPlan={handleSelectPlan}
        onRequestSignIn={handleSignIn}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PitchSideApp />
    </ErrorBoundary>
  );
}
