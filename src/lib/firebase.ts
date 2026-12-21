import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AccountMode,
  AnalysisSession,
  CameraAngle,
  CoachMessage,
  CoachProfile,
  CoachingEngagementType,
  CoachingRequest,
  CoachingRequestStatus,
  CorrectiveDrill,
  Discipline,
  Handedness,
  PlanTier,
  UserProfile,
} from '../types/cricket';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64);
  return cleaned || `id_${Date.now()}`;
}

function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

function ensureMinLength(val: string, minLen: number, maxLen: number, fallback: string): string {
  const cleaned = clampString(val, maxLen);
  if (cleaned.length >= minLen) return cleaned;
  return clampString(fallback, maxLen);
}

function toIsoString(ts: unknown): string {
  if (ts instanceof Timestamp) {
    return ts.toDate().toISOString();
  }
  if (typeof ts === 'string') {
    return ts;
  }
  return new Date().toISOString();
}

export function getCurrentUsageMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}

export async function ensureUserProfile(user: {
  uid: string;
  displayName: string | null;
  email: string | null;
}): Promise<UserProfile> {
  if (!ID_PATTERN.test(user.uid)) {
    throw new Error('Invalid user UID format.');
  }
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const currentMonth = getCurrentUsageMonth();
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      const storedMonth = typeof data.usageMonth === 'string' ? data.usageMonth : currentMonth;
      const storedCount =
        typeof data.monthlyAnalysisCount === 'number' && storedMonth === currentMonth
          ? data.monthlyAnalysisCount
          : 0;
      return {
        uid: data.uid,
        displayName: data.displayName,
        email: data.email,
        primaryRole: data.primaryRole,
        battingHand: data.battingHand,
        bowlingStyle: data.bowlingStyle,
        accountMode: (data.accountMode as AccountMode) || 'player',
        planTier: (data.planTier as PlanTier) || 'free',
        usageMonth: currentMonth,
        monthlyAnalysisCount: storedCount,
        activeCoachId: data.activeCoachId,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    }
    const displayName = clampString(user.displayName || 'Club Cricketer', 80) || 'Club Cricketer';
    const profilePayload: Record<string, unknown> = {
      uid: user.uid,
      displayName,
      primaryRole: 'allrounder',
      battingHand: 'right',
      bowlingStyle: 'pace',
      accountMode: 'player',
      planTier: 'free',
      usageMonth: currentMonth,
      monthlyAnalysisCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (user.email) {
      profilePayload.email = clampString(user.email, 160);
    }
    await setDoc(ref, profilePayload);
    return {
      uid: user.uid,
      displayName,
      email: user.email || undefined,
      primaryRole: 'allrounder',
      battingHand: 'right',
      bowlingStyle: 'pace',
      accountMode: 'player',
      planTier: 'free',
      usageMonth: currentMonth,
      monthlyAnalysisCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: Pick<UserProfile, 'displayName' | 'primaryRole' | 'battingHand' | 'bowlingStyle'>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampString(updates.displayName, 80) || 'Club Cricketer',
      primaryRole: updates.primaryRole,
      battingHand: updates.battingHand || 'right',
      bowlingStyle: updates.bowlingStyle || 'pace',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserPreferencesAndPlan(
  uid: string,
  updates: Partial<
    Pick<
      UserProfile,
      | 'displayName'
      | 'primaryRole'
      | 'battingHand'
      | 'bowlingStyle'
      | 'accountMode'
      | 'planTier'
      | 'usageMonth'
      | 'monthlyAnalysisCount'
      | 'activeCoachId'
    >
  >
): Promise<void> {
  const path = `users/${uid}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.displayName !== undefined) {
    payload.displayName = clampString(updates.displayName, 80) || 'Club Cricketer';
  }
  if (updates.primaryRole !== undefined) {
    payload.primaryRole = updates.primaryRole;
  }
  if (updates.battingHand !== undefined) {
    payload.battingHand = updates.battingHand;
  }
  if (updates.bowlingStyle !== undefined) {
    payload.bowlingStyle = updates.bowlingStyle;
  }
  if (updates.accountMode !== undefined) {
    payload.accountMode = updates.accountMode;
  }
  if (updates.planTier !== undefined) {
    payload.planTier = updates.planTier;
  }
  if (updates.usageMonth !== undefined && /^[0-9]{4}-[0-9]{2}$/.test(updates.usageMonth)) {
    payload.usageMonth = updates.usageMonth;
  }
  if (updates.monthlyAnalysisCount !== undefined) {
    payload.monthlyAnalysisCount = Math.min(
      1000,
      Math.max(0, Math.round(updates.monthlyAnalysisCount))
    );
  }
  if (updates.activeCoachId !== undefined && updates.activeCoachId.trim().length > 0) {
    payload.activeCoachId = sanitizeId(updates.activeCoachId);
  }

  try {
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordPlayerAnalysisUsage(
  uid: string,
  currentCount: number,
  usageMonth?: string
): Promise<{ usageMonth: string; monthlyAnalysisCount: number }> {
  const thisMonth = getCurrentUsageMonth();
  const nextCount = usageMonth === thisMonth ? Math.min(1000, currentCount + 1) : 1;
  await updateUserPreferencesAndPlan(uid, {
    usageMonth: thisMonth,
    monthlyAnalysisCount: nextCount,
  });
  return { usageMonth: thisMonth, monthlyAnalysisCount: nextCount };
}

export async function saveAnalysisSession(
  uid: string,
  session: Omit<AnalysisSession, 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<AnalysisSession> {
  const sessionId = sanitizeId(session.id);
  const path = `users/${uid}/sessions/${sessionId}`;

  const boundedPhases = session.phases.slice(0, 10);
  const boundedFaults = session.faults.slice(0, 6);
  const boundedDrills = session.drills.slice(0, 8);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: clampString(session.title, 120) || 'Technique Session',
    discipline: session.discipline,
    subType: clampString(session.subType, 64) || 'General',
    handedness: session.handedness,
    cameraAngle: session.cameraAngle,
    durationSec: Math.min(600, Math.max(0, Number(session.durationSec) || 0)),
    summaryHeadline: clampString(session.summaryHeadline, 240) || 'Technique analysis complete.',
    strengthNote:
      clampString(session.strengthNote, 500) || 'Consistent alignment through base posture.',
    primaryFocus: clampString(session.primaryFocus, 300) || 'Maintain balanced head position.',
    phases: boundedPhases,
    faults: boundedFaults,
    drills: boundedDrills,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (session.thumbnailDataUrl && session.thumbnailDataUrl.length <= 150000) {
    payload.thumbnailDataUrl = session.thumbnailDataUrl;
  }

  try {
    await setDoc(doc(db, 'users', uid, 'sessions', sessionId), payload);
    const nowIso = new Date().toISOString();
    return {
      ...session,
      id: sessionId,
      ownerId: uid,
      phases: boundedPhases,
      faults: boundedFaults,
      drills: boundedDrills,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listAnalysisSessions(uid: string): Promise<AnalysisSession[]> {
  const path = `users/${uid}/sessions`;
  try {
    const q = query(collection(db, 'users', uid, 'sessions'), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: data.ownerId,
        title: data.title,
        discipline: data.discipline,
        subType: data.subType,
        handedness: data.handedness,
        cameraAngle: data.cameraAngle,
        durationSec: data.durationSec,
        summaryHeadline: data.summaryHeadline,
        strengthNote: data.strengthNote,
        primaryFocus: data.primaryFocus,
        phases: data.phases || [],
        faults: data.faults || [],
        drills: data.drills || [],
        thumbnailDataUrl: data.thumbnailDataUrl,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      } as AnalysisSession;
    });
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateSessionDrills(
  uid: string,
  sessionId: string,
  drills: CorrectiveDrill[]
): Promise<void> {
  const path = `users/${uid}/sessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'sessions', sessionId), {
      drills: drills.slice(0, 8),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAnalysisSession(uid: string, sessionId: string): Promise<void> {
  const path = `users/${uid}/sessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listCoachMessages(uid: string, sessionId: string): Promise<CoachMessage[]> {
  const path = `users/${uid}/sessions/${sessionId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'sessions', sessionId, 'messages'),
      where('ownerId', '==', uid),
      limit(40)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: data.ownerId,
        sessionId: data.sessionId,
        role: data.role,
        text: data.text,
        createdAt: toIsoString(data.createdAt),
      } as CoachMessage;
    });
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCoachMessage(
  uid: string,
  sessionId: string,
  msg: Omit<CoachMessage, 'ownerId' | 'sessionId' | 'createdAt'>
): Promise<CoachMessage> {
  const messageId = sanitizeId(msg.id);
  const path = `users/${uid}/sessions/${sessionId}/messages/${messageId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'sessions', sessionId, 'messages', messageId), {
      ownerId: uid,
      sessionId,
      role: msg.role,
      text: clampString(msg.text, 4000),
      createdAt: serverTimestamp(),
    });
    return {
      ...msg,
      id: messageId,
      ownerId: uid,
      sessionId,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

function mapCoachDoc(id: string, data: Record<string, unknown>): CoachProfile {
  return {
    coachId: (data.coachId as string) || id,
    ownerId: (data.ownerId as string) || id,
    displayName: (data.displayName as string) || 'Cricket Coach',
    headline: (data.headline as string) || '',
    bio: (data.bio as string) || '',
    specialties: Array.isArray(data.specialties) ? (data.specialties as string[]) : [],
    disciplines: Array.isArray(data.disciplines)
      ? (data.disciplines as Discipline[])
      : ['batting'],
    credentialBadge: (data.credentialBadge as string) || 'Club Level Coach',
    location: (data.location as string) || 'Remote',
    asyncReviewFeeUsd: Number(data.asyncReviewFeeUsd) || 25,
    monthlyCoachingFeeUsd: Number(data.monthlyCoachingFeeUsd) || 95,
    turnaroundHours: Number(data.turnaroundHours) || 48,
    acceptingPlayers: Boolean(data.acceptingPlayers),
    ratingAvg: Number(data.ratingAvg) || 5.0,
    completedReviewsCount: Number(data.completedReviewsCount) || 0,
    isShowcase: false,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export async function listPublicCoaches(): Promise<CoachProfile[]> {
  const path = 'coaches';
  try {
    const q = query(collection(db, 'coaches'), where('acceptingPlayers', '==', true), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapCoachDoc(d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getMyCoachProfile(uid: string): Promise<CoachProfile | null> {
  if (!ID_PATTERN.test(uid)) return null;
  const path = `coaches/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'coaches', uid));
    if (!snap.exists()) return null;
    return mapCoachDoc(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface CoachProfileInput {
  displayName: string;
  headline: string;
  bio: string;
  specialties: string[];
  disciplines: Discipline[];
  credentialBadge: string;
  location: string;
  asyncReviewFeeUsd: number;
  monthlyCoachingFeeUsd: number;
  turnaroundHours: number;
  acceptingPlayers: boolean;
}

export async function upsertCoachProfile(
  uid: string,
  input: CoachProfileInput
): Promise<CoachProfile> {
  if (!ID_PATTERN.test(uid)) {
    throw new Error('Invalid coach UID format.');
  }
  const path = `coaches/${uid}`;
  const ref = doc(db, 'coaches', uid);

  const boundedSpecialties = input.specialties
    .map((s) => clampString(s, 48))
    .filter((s) => s.length >= 1)
    .slice(0, 6);
  const safeSpecialties =
    boundedSpecialties.length > 0 ? boundedSpecialties : ['Technique Mechanics'];

  const safeDisciplines: Discipline[] =
    input.disciplines.length > 0 ? Array.from(new Set(input.disciplines)).slice(0, 2) : ['batting'];

  const editableFields = {
    displayName: ensureMinLength(input.displayName, 2, 80, 'Cricket Coach'),
    headline: ensureMinLength(input.headline, 5, 140, 'Cricket Technique & Video Analysis Coach'),
    bio: ensureMinLength(
      input.bio,
      10,
      800,
      'Video-led cricket technique coaching for club and pathway players.'
    ),
    specialties: safeSpecialties,
    disciplines: safeDisciplines,
    credentialBadge: ensureMinLength(input.credentialBadge, 2, 80, 'Level 2 Certified Coach'),
    location: ensureMinLength(input.location, 2, 80, 'Remote Worldwide'),
    asyncReviewFeeUsd: Math.min(500, Math.max(5, Math.round(Number(input.asyncReviewFeeUsd) || 25))),
    monthlyCoachingFeeUsd: Math.min(
      1000,
      Math.max(20, Math.round(Number(input.monthlyCoachingFeeUsd) || 95))
    ),
    turnaroundHours: Math.min(168, Math.max(12, Math.round(Number(input.turnaroundHours) || 48))),
    acceptingPlayers: Boolean(input.acceptingPlayers),
  };

  try {
    const existingSnap = await getDoc(ref);
    const nowIso = new Date().toISOString();

    if (existingSnap.exists()) {
      await updateDoc(ref, {
        ...editableFields,
        updatedAt: serverTimestamp(),
      });
      const existingData = existingSnap.data();
      return {
        coachId: uid,
        ownerId: uid,
        ...editableFields,
        ratingAvg: Number(existingData.ratingAvg) || 5.0,
        completedReviewsCount: Number(existingData.completedReviewsCount) || 0,
        isShowcase: false,
        createdAt: toIsoString(existingData.createdAt),
        updatedAt: nowIso,
      };
    }

    const createPayload = {
      coachId: uid,
      ownerId: uid,
      ...editableFields,
      ratingAvg: 5.0,
      completedReviewsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, createPayload);
    return {
      coachId: uid,
      ownerId: uid,
      ...editableFields,
      ratingAvg: 5.0,
      completedReviewsCount: 0,
      isShowcase: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CreateCoachingRequestInput {
  playerName: string;
  coachId: string;
  coachName: string;
  engagementType: CoachingEngagementType;
  priceUsd: number;
  platformFeePct?: number;
  sessionTitle: string;
  discipline: Discipline;
  subType: string;
  handedness: Handedness;
  cameraAngle: CameraAngle;
  primaryFocus: string;
  playerGoal: string;
  keyframeDataUrl?: string;
  phasesSummary: string;
}

function mapCoachingRequestDoc(id: string, data: Record<string, unknown>): CoachingRequest {
  return {
    id,
    playerId: (data.playerId as string) || '',
    playerName: (data.playerName as string) || 'Player',
    coachId: (data.coachId as string) || '',
    coachName: (data.coachName as string) || 'Coach',
    engagementType: (data.engagementType as CoachingEngagementType) || 'async_review',
    priceUsd: Number(data.priceUsd) || 25,
    platformFeePct: Number(data.platformFeePct) ?? 15,
    status: (data.status as CoachingRequestStatus) || 'pending',
    sessionTitle: (data.sessionTitle as string) || 'Technique Session',
    discipline: (data.discipline as Discipline) || 'batting',
    subType: (data.subType as string) || 'General',
    handedness: (data.handedness as Handedness) || 'right',
    cameraAngle: (data.cameraAngle as CameraAngle) || 'side_on',
    primaryFocus: (data.primaryFocus as string) || '',
    playerGoal: (data.playerGoal as string) || '',
    keyframeDataUrl: data.keyframeDataUrl as string | undefined,
    phasesSummary: (data.phasesSummary as string) || '',
    coachFeedback: data.coachFeedback as string | undefined,
    coachCue: data.coachCue as string | undefined,
    recommendedDrillTitle: data.recommendedDrillTitle as string | undefined,
    recommendedDrillSteps: Array.isArray(data.recommendedDrillSteps)
      ? (data.recommendedDrillSteps as string[])
      : undefined,
    respondedAt: data.respondedAt ? toIsoString(data.respondedAt) : undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export async function createCoachingRequest(
  playerId: string,
  input: CreateCoachingRequestInput
): Promise<CoachingRequest> {
  if (!ID_PATTERN.test(playerId) || !ID_PATTERN.test(input.coachId)) {
    throw new Error('Invalid player or coach identifier.');
  }
  const requestId = sanitizeId(`req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const path = `coachingRequests/${requestId}`;

  const payload: Record<string, unknown> = {
    playerId,
    playerName: ensureMinLength(input.playerName, 1, 80, 'Club Cricketer'),
    coachId: input.coachId,
    coachName: ensureMinLength(input.coachName, 1, 80, 'PitchSide Coach'),
    engagementType: input.engagementType,
    priceUsd: Math.min(1000, Math.max(5, Math.round(Number(input.priceUsd) || 25))),
    platformFeePct: Math.min(30, Math.max(0, Math.round(Number(input.platformFeePct ?? 15)))),
    status: 'pending',
    sessionTitle: ensureMinLength(input.sessionTitle, 1, 120, 'Technique Session'),
    discipline: input.discipline,
    subType: ensureMinLength(input.subType, 1, 64, 'General'),
    handedness: input.handedness,
    cameraAngle: input.cameraAngle,
    primaryFocus: ensureMinLength(input.primaryFocus, 1, 300, 'Maintain balanced alignment.'),
    playerGoal: ensureMinLength(input.playerGoal, 1, 600, 'Please review my technique phases.'),
    phasesSummary: ensureMinLength(input.phasesSummary, 1, 1200, 'Session telemetry attached.'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.keyframeDataUrl && input.keyframeDataUrl.length <= 150000) {
    payload.keyframeDataUrl = input.keyframeDataUrl;
  }

  try {
    await setDoc(doc(db, 'coachingRequests', requestId), payload);
    const nowIso = new Date().toISOString();
    return {
      id: requestId,
      playerId,
      playerName: payload.playerName as string,
      coachId: input.coachId,
      coachName: payload.coachName as string,
      engagementType: input.engagementType,
      priceUsd: payload.priceUsd as number,
      platformFeePct: payload.platformFeePct as number,
      status: 'pending',
      sessionTitle: payload.sessionTitle as string,
      discipline: input.discipline,
      subType: payload.subType as string,
      handedness: input.handedness,
      cameraAngle: input.cameraAngle,
      primaryFocus: payload.primaryFocus as string,
      playerGoal: payload.playerGoal as string,
      keyframeDataUrl: payload.keyframeDataUrl as string | undefined,
      phasesSummary: payload.phasesSummary as string,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listPlayerCoachingRequests(playerId: string): Promise<CoachingRequest[]> {
  const path = 'coachingRequests';
  try {
    const q = query(
      collection(db, 'coachingRequests'),
      where('playerId', '==', playerId),
      limit(30)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => mapCoachingRequestDoc(d.id, d.data()));
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listCoachInboxRequests(coachId: string): Promise<CoachingRequest[]> {
  const path = 'coachingRequests';
  try {
    const q = query(
      collection(db, 'coachingRequests'),
      where('coachId', '==', coachId),
      limit(30)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => mapCoachingRequestDoc(d.id, d.data()));
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface CoachResponsePayload {
  status: 'in_review' | 'completed' | 'declined';
  coachFeedback?: string;
  coachCue?: string;
  recommendedDrillTitle?: string;
  recommendedDrillSteps?: string[];
}

export async function respondToCoachingRequest(
  requestId: string,
  payload: CoachResponsePayload
): Promise<void> {
  const path = `coachingRequests/${requestId}`;
  const updateBody: Record<string, unknown> = {
    status: payload.status,
    updatedAt: serverTimestamp(),
  };

  if (payload.coachFeedback !== undefined) {
    updateBody.coachFeedback = clampString(payload.coachFeedback, 2500);
  }
  if (payload.coachCue !== undefined) {
    updateBody.coachCue = clampString(payload.coachCue, 240);
  }
  if (payload.recommendedDrillTitle !== undefined) {
    updateBody.recommendedDrillTitle = clampString(payload.recommendedDrillTitle, 120);
  }
  if (payload.recommendedDrillSteps !== undefined) {
    updateBody.recommendedDrillSteps = payload.recommendedDrillSteps
      .map((s) => clampString(s, 240))
      .filter((s) => s.length > 0)
      .slice(0, 5);
  }
  if (payload.status === 'completed' || payload.status === 'declined') {
    updateBody.respondedAt = serverTimestamp();
  }

  try {
    await updateDoc(doc(db, 'coachingRequests', requestId), updateBody);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function cancelPendingCoachingRequest(requestId: string): Promise<void> {
  const path = `coachingRequests/${requestId}`;
  try {
    await updateDoc(doc(db, 'coachingRequests', requestId), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
