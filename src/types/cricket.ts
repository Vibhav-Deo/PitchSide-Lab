export type Discipline = 'batting' | 'bowling';
export type Handedness = 'right' | 'left';
export type CameraAngle = 'side_on' | 'behind_stumps' | 'front_view';
export type PhaseStatus = 'solid' | 'refine' | 'priority';
export type FaultSeverity = 'high' | 'medium' | 'low';

export type JointKey =
  | 'head'
  | 'neck'
  | 'leftShoulder'
  | 'rightShoulder'
  | 'leftElbow'
  | 'rightElbow'
  | 'leftWrist'
  | 'rightWrist'
  | 'leftHip'
  | 'rightHip'
  | 'leftKnee'
  | 'rightKnee'
  | 'leftAnkle'
  | 'rightAnkle';

export interface PosePoint {
  x: number; // 0..1000 normalized horizontal coordinate
  y: number; // 0..1000 normalized vertical coordinate
}

export type PoseSkeleton = Partial<Record<JointKey, PosePoint>>;

export interface PoseTimelineSample {
  timestampSec: number;
  pose: PoseSkeleton;
}

export interface PhaseMetric {
  label: string;
  value: string;
}

export interface TechniquePhase {
  id: string;
  name: string;
  timestampSec: number;
  status: PhaseStatus;
  observation: string;
  keyMetrics: PhaseMetric[];
  pose?: PoseSkeleton;
}

export interface TechniqueFault {
  id: string;
  title: string;
  severity: FaultSeverity;
  phaseName: string;
  cause: string;
  impact: string;
}

export interface CorrectiveDrill {
  id: string;
  title: string;
  faultId: string;
  focusArea: string;
  steps: string[];
  cue: string;
  setsReps: string;
  completed: boolean;
}

export interface AnalysisSession {
  id: string;
  ownerId: string;
  title: string;
  discipline: Discipline;
  subType: string;
  handedness: Handedness;
  cameraAngle: CameraAngle;
  durationSec: number;
  summaryHeadline: string;
  strengthNote: string;
  primaryFocus: string;
  phases: TechniquePhase[];
  faults: TechniqueFault[];
  drills: CorrectiveDrill[];
  thumbnailDataUrl?: string;
  createdAt: string;
  updatedAt: string;
  isSample?: boolean;
  sampleImageUrl?: string;
}

export type PlanTier = 'free' | 'player_pro';
export type AccountMode = 'player' | 'coach';
export type CoachingEngagementType = 'async_review' | 'monthly_1on1';
export type CoachingRequestStatus = 'pending' | 'in_review' | 'completed' | 'declined';

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  primaryRole: 'batter' | 'bowler' | 'allrounder';
  battingHand?: Handedness;
  bowlingStyle?: 'pace' | 'spin' | 'none';
  accountMode?: AccountMode;
  planTier?: PlanTier;
  usageMonth?: string;
  monthlyAnalysisCount?: number;
  activeCoachId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CoachProfile {
  coachId: string;
  ownerId: string;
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
  ratingAvg: number;
  completedReviewsCount: number;
  isShowcase?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CoachingRequest {
  id: string;
  playerId: string;
  playerName: string;
  coachId: string;
  coachName: string;
  engagementType: CoachingEngagementType;
  priceUsd: number;
  platformFeePct: number;
  status: CoachingRequestStatus;
  sessionTitle: string;
  discipline: Discipline;
  subType: string;
  handedness: Handedness;
  cameraAngle: CameraAngle;
  primaryFocus: string;
  playerGoal: string;
  keyframeDataUrl?: string;
  phasesSummary: string;
  coachFeedback?: string;
  coachCue?: string;
  recommendedDrillTitle?: string;
  recommendedDrillSteps?: string[];
  respondedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CoachMessage {
  id: string;
  ownerId: string;
  sessionId: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

export interface TelestrationShape {
  id: string;
  kind: 'line' | 'angle' | 'circle';
  points: PosePoint[]; // 2 points for line/circle, 3 points for angle (vertex is points[1])
  color: string;
}
