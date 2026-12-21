import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { PosePoint, PoseSkeleton, PoseTimelineSample } from '../types/cricket';

let landmarkerPromise: Promise<PoseLandmarker> | null = null;

async function createPoseLandmarker(): Promise<PoseLandmarker> {
  const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
  try {
    return await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: '/mediapipe/pose_landmarker_full.task',
        delegate: 'GPU',
      },
      runningMode: 'IMAGE',
      numPoses: 2,
      minPoseDetectionConfidence: 0.4,
      minPosePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    });
  } catch {
    return await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: '/mediapipe/pose_landmarker_full.task',
        delegate: 'CPU',
      },
      runningMode: 'IMAGE',
      numPoses: 2,
      minPoseDetectionConfidence: 0.4,
      minPosePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    });
  }
}

export function getPoseLandmarker(): Promise<PoseLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = createPoseLandmarker().catch((err) => {
      landmarkerPromise = null;
      throw err;
    });
  }
  return landmarkerPromise;
}

function clamp1000(v: number): number {
  return Math.round(Math.min(1000, Math.max(0, v * 1000)));
}

function toPoint(lm: NormalizedLandmark | undefined, minVis = 0.25): PosePoint | undefined {
  if (!lm) return undefined;
  if (typeof lm.visibility === 'number' && lm.visibility < minVis) return undefined;
  if (!Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return undefined;
  return {
    x: clamp1000(lm.x),
    y: clamp1000(lm.y),
  };
}

function pickPrimarySubject(poses: NormalizedLandmark[][]): NormalizedLandmark[] | null {
  if (!poses || poses.length === 0) return null;
  if (poses.length === 1) return poses[0];

  let best = poses[0];
  let bestScore = -1;

  for (const landmarks of poses) {
    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;
    let visSum = 0;
    let count = 0;

    for (const idx of [0, 11, 12, 23, 24, 25, 26, 27, 28]) {
      const lm = landmarks[idx];
      if (!lm) continue;
      minX = Math.min(minX, lm.x);
      maxX = Math.max(maxX, lm.x);
      minY = Math.min(minY, lm.y);
      maxY = Math.max(maxY, lm.y);
      visSum += typeof lm.visibility === 'number' ? lm.visibility : 0.7;
      count += 1;
    }

    const area = Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
    const avgVis = count > 0 ? visSum / count : 0;
    const score = area * (0.5 + avgVis);
    if (score > bestScore) {
      bestScore = score;
      best = landmarks;
    }
  }

  return best;
}

export function landmarksToSkeleton(landmarks: NormalizedLandmark[]): PoseSkeleton | undefined {
  const leftEye = toPoint(landmarks[2], 0.2);
  const rightEye = toPoint(landmarks[5], 0.2);
  const nose = toPoint(landmarks[0], 0.2);

  const head =
    leftEye && rightEye
      ? { x: Math.round((leftEye.x + rightEye.x) / 2), y: Math.round((leftEye.y + rightEye.y) / 2) }
      : nose;

  const leftShoulder = toPoint(landmarks[11], 0.25);
  const rightShoulder = toPoint(landmarks[12], 0.25);

  let neck: PosePoint | undefined;
  if (leftShoulder && rightShoulder) {
    const midX = (leftShoulder.x + rightShoulder.x) / 2;
    const midY = (leftShoulder.y + rightShoulder.y) / 2;
    if (head) {
      neck = {
        x: Math.round(midX + (head.x - midX) * 0.22),
        y: Math.round(midY + (head.y - midY) * 0.22),
      };
    } else {
      neck = { x: Math.round(midX), y: Math.round(midY) };
    }
  }

  const skeleton: PoseSkeleton = {
    ...(head ? { head } : {}),
    ...(neck ? { neck } : {}),
    ...(leftShoulder ? { leftShoulder } : {}),
    ...(rightShoulder ? { rightShoulder } : {}),
    ...(toPoint(landmarks[13], 0.25) ? { leftElbow: toPoint(landmarks[13], 0.25) } : {}),
    ...(toPoint(landmarks[14], 0.25) ? { rightElbow: toPoint(landmarks[14], 0.25) } : {}),
    ...(toPoint(landmarks[15], 0.2) ? { leftWrist: toPoint(landmarks[15], 0.2) } : {}),
    ...(toPoint(landmarks[16], 0.2) ? { rightWrist: toPoint(landmarks[16], 0.2) } : {}),
    ...(toPoint(landmarks[23], 0.25) ? { leftHip: toPoint(landmarks[23], 0.25) } : {}),
    ...(toPoint(landmarks[24], 0.25) ? { rightHip: toPoint(landmarks[24], 0.25) } : {}),
    ...(toPoint(landmarks[25], 0.25) ? { leftKnee: toPoint(landmarks[25], 0.25) } : {}),
    ...(toPoint(landmarks[26], 0.25) ? { rightKnee: toPoint(landmarks[26], 0.25) } : {}),
    ...(toPoint(landmarks[27], 0.2) ? { leftAnkle: toPoint(landmarks[27], 0.2) } : {}),
    ...(toPoint(landmarks[28], 0.2) ? { rightAnkle: toPoint(landmarks[28], 0.2) } : {}),
  };

  // Require at least 4 detected joints so noisy false positives aren't rendered
  return Object.keys(skeleton).length >= 4 ? skeleton : undefined;
}

export async function detectPoseFromSource(
  source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement
): Promise<PoseSkeleton | undefined> {
  try {
    const landmarker = await getPoseLandmarker();
    const result = landmarker.detect(source);
    const primary = pickPrimarySubject(result.landmarks);
    if (!primary) return undefined;
    return landmarksToSkeleton(primary);
  } catch {
    return undefined;
  }
}

export function findNearestPose(
  timeline: PoseTimelineSample[],
  timestampSec: number
): PoseSkeleton | undefined {
  if (timeline.length === 0) return undefined;
  let closest = timeline[0];
  let minDiff = Math.abs(closest.timestampSec - timestampSec);
  for (const item of timeline) {
    const diff = Math.abs(item.timestampSec - timestampSec);
    if (diff < minDiff) {
      minDiff = diff;
      closest = item;
    }
  }
  return closest.pose;
}
