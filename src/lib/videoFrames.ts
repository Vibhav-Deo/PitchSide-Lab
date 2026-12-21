import { detectPoseFromSource, getPoseLandmarker } from './poseTracker';
import type {
  Handedness,
  JointKey,
  PosePoint,
  PoseSkeleton,
  PoseTimelineSample,
} from '../types/cricket';

export interface ExtractedFrame {
  timestampSec: number;
  dataUrl: string;
}

export interface VideoExtractionResult {
  frames: ExtractedFrame[];
  poseTimeline: PoseTimelineSample[];
  contactSheetDataUrl: string;
  durationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  thumbnailDataUrl: string;
  videoWidth: number;
  videoHeight: number;
}

export const SKELETON_BONES: Array<[JointKey, JointKey]> = [
  ['head', 'neck'],
  ['neck', 'leftShoulder'],
  ['neck', 'rightShoulder'],
  ['leftShoulder', 'rightShoulder'],
  ['leftShoulder', 'leftElbow'],
  ['leftElbow', 'leftWrist'],
  ['rightShoulder', 'rightElbow'],
  ['rightElbow', 'rightWrist'],
  ['leftShoulder', 'leftHip'],
  ['rightShoulder', 'rightHip'],
  ['leftHip', 'rightHip'],
  ['leftHip', 'leftKnee'],
  ['leftKnee', 'leftAnkle'],
  ['rightHip', 'rightKnee'],
  ['rightKnee', 'rightAnkle'],
];

export const JOINT_LABELS: Record<JointKey, string> = {
  head: 'Head',
  neck: 'Neck',
  leftShoulder: 'L Shoulder',
  rightShoulder: 'R Shoulder',
  leftElbow: 'L Elbow',
  rightElbow: 'R Elbow',
  leftWrist: 'L Wrist',
  rightWrist: 'R Wrist',
  leftHip: 'L Hip',
  rightHip: 'R Hip',
  leftKnee: 'L Knee',
  rightKnee: 'R Knee',
  leftAnkle: 'L Ankle',
  rightAnkle: 'R Ankle',
};

export function computeAngleDeg(a: PosePoint, vertex: PosePoint, b: PosePoint): number {
  const v1x = a.x - vertex.x;
  const v1y = a.y - vertex.y;
  const v2x = b.x - vertex.x;
  const v2y = b.y - vertex.y;
  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 === 0 || mag2 === 0) return 0;
  const cos = Math.min(1, Math.max(-1, (v1x * v2x + v1y * v2y) / (mag1 * mag2)));
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}

export interface FrontKneeAnalysis {
  side: 'left' | 'right';
  angleDeg: number;
  status: 'Braced' | 'Flexed' | 'Collapsed';
  hip: PosePoint;
  knee: PosePoint;
  ankle: PosePoint;
}

export function computeFrontKneeAngle(
  pose: PoseSkeleton | undefined,
  handedness: Handedness
): FrontKneeAnalysis | null {
  if (!pose) return null;
  // Right-handed batters & right-arm bowlers plant on their left front leg; left-handed on their right front leg.
  const frontSide: 'left' | 'right' = handedness === 'left' ? 'right' : 'left';
  const hip = frontSide === 'left' ? pose.leftHip : pose.rightHip;
  const knee = frontSide === 'left' ? pose.leftKnee : pose.rightKnee;
  const ankle = frontSide === 'left' ? pose.leftAnkle : pose.rightAnkle;
  if (!hip || !knee || !ankle) return null;

  const angleDeg = computeAngleDeg(hip, knee, ankle);
  const status: FrontKneeAnalysis['status'] =
    angleDeg >= 162 ? 'Braced' : angleDeg >= 145 ? 'Flexed' : 'Collapsed';
  return { side: frontSide, angleDeg, status, hip, knee, ankle };
}

export function computeHipShoulderSeparationDeg(pose?: PoseSkeleton): number | null {
  if (!pose?.leftShoulder || !pose?.rightShoulder || !pose?.leftHip || !pose?.rightHip) {
    return null;
  }
  const sx = pose.rightShoulder.x - pose.leftShoulder.x;
  const sy = pose.rightShoulder.y - pose.leftShoulder.y;
  const hx = pose.rightHip.x - pose.leftHip.x;
  const hy = pose.rightHip.y - pose.leftHip.y;
  const magS = Math.hypot(sx, sy);
  const magH = Math.hypot(hx, hy);
  if (magS < 14 || magH < 14) return null;

  const cos = Math.min(1, Math.max(-1, (sx * hx + sy * hy) / (magS * magH)));
  const rawDeg = Math.round((Math.acos(cos) * 180) / Math.PI);
  return Math.min(rawDeg, 180 - rawDeg);
}

export function deriveKinematicMetrics(pose?: PoseSkeleton): Array<{ label: string; value: string }> {
  if (!pose) return [];
  const metrics: Array<{ label: string; value: string }> = [];

  if (pose.leftHip && pose.leftKnee && pose.leftAnkle) {
    metrics.push({
      label: 'Left Knee Angle',
      value: `${computeAngleDeg(pose.leftHip, pose.leftKnee, pose.leftAnkle)}°`,
    });
  }
  if (pose.rightHip && pose.rightKnee && pose.rightAnkle) {
    metrics.push({
      label: 'Right Knee Angle',
      value: `${computeAngleDeg(pose.rightHip, pose.rightKnee, pose.rightAnkle)}°`,
    });
  }
  if (pose.leftShoulder && pose.leftElbow && pose.leftWrist) {
    metrics.push({
      label: 'Left Elbow',
      value: `${computeAngleDeg(pose.leftShoulder, pose.leftElbow, pose.leftWrist)}°`,
    });
  }
  if (pose.rightShoulder && pose.rightElbow && pose.rightWrist) {
    metrics.push({
      label: 'Right Elbow',
      value: `${computeAngleDeg(pose.rightShoulder, pose.rightElbow, pose.rightWrist)}°`,
    });
  }
  if (pose.neck && pose.leftHip && pose.rightHip) {
    const midHipX = (pose.leftHip.x + pose.rightHip.x) / 2;
    const midHipY = (pose.leftHip.y + pose.rightHip.y) / 2;
    const dx = pose.neck.x - midHipX;
    const dy = midHipY - pose.neck.y;
    const leanDeg = Math.round(Math.abs((Math.atan2(dx, dy || 1) * 180) / Math.PI));
    metrics.push({ label: 'Trunk Lean', value: `${leanDeg}°` });
  }
  const sepDeg = computeHipShoulderSeparationDeg(pose);
  if (sepDeg !== null) {
    metrics.push({ label: 'Hip-Shoulder Sep', value: `${sepDeg}°` });
  }
  return metrics;
}

export function interpolatePoseForTime(
  samples: Array<{ timestampSec: number; pose?: PoseSkeleton }>,
  currentTimeSec: number
): PoseSkeleton | undefined {
  const valid = samples
    .filter((p) => p.pose && Object.keys(p.pose).length > 0)
    .sort((a, b) => a.timestampSec - b.timestampSec);

  if (valid.length === 0) return undefined;
  if (currentTimeSec <= valid[0].timestampSec) {
    return valid[0].timestampSec - currentTimeSec <= 0.45 ? valid[0].pose : undefined;
  }
  if (currentTimeSec >= valid[valid.length - 1].timestampSec) {
    return currentTimeSec - valid[valid.length - 1].timestampSec <= 0.45
      ? valid[valid.length - 1].pose
      : undefined;
  }

  for (let i = 0; i < valid.length - 1; i++) {
    const a = valid[i];
    const b = valid[i + 1];
    if (currentTimeSec >= a.timestampSec && currentTimeSec <= b.timestampSec) {
      const span = b.timestampSec - a.timestampSec || 1;
      const t = (currentTimeSec - a.timestampSec) / span;
      const blended: PoseSkeleton = {};
      const keys = Object.keys(JOINT_LABELS) as JointKey[];
      for (const k of keys) {
        const pa = a.pose?.[k];
        const pb = b.pose?.[k];
        if (pa && pb) {
          blended[k] = {
            x: pa.x + (pb.x - pa.x) * t,
            y: pa.y + (pb.y - pa.y) * t,
          };
        } else if (pa || pb) {
          blended[k] = pa || pb;
        }
      }
      return blended;
    }
  }
  return valid[0].pose;
}

export async function extractVideoKeyframes(
  file: File,
  targetFrames = 6,
  trimRange?: { startSec: number; endSec: number }
): Promise<VideoExtractionResult> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    // Preload MediaPipe Pose Landmarker in parallel with video metadata loading
    const poseReadyPromise = getPoseLandmarker().catch(() => null);

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Timed out reading video metadata. Try converting to standard MP4 (H.264).')),
        12000
      );
      const cleanup = () => {
        window.clearTimeout(timer);
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('loadedmetadata', onMetadata);
        video.removeEventListener('error', onError);
      };
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onMetadata = () => {
        if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
          cleanup();
          resolve();
        }
      };
      const onError = () => {
        cleanup();
        reject(new Error('Could not decode this video file. Try standard MP4 (H.264) or WebM.'));
      };
      video.addEventListener('loadeddata', onReady);
      video.addEventListener('loadedmetadata', onMetadata);
      video.addEventListener('error', onError);
    });

    if (video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error(
        'Your browser cannot decode this video codec (such as iPhone HEVC/H.265 .mov). Please export or convert it to standard MP4 (H.264) or WebM.'
      );
    }

    const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const aspect = video.videoWidth / video.videoHeight;
    let tileW = 320;
    let tileH = Math.round(tileW / aspect);
    if (tileH > 260) {
      tileH = 260;
      tileW = Math.max(144, Math.round(tileH * aspect));
    }
    tileH = Math.max(144, tileH);

    const tileCanvas = document.createElement('canvas');
    tileCanvas.width = tileW;
    tileCanvas.height = tileH;
    const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
    if (!tileCtx) {
      throw new Error('Browser canvas rendering is unavailable.');
    }

    const seekTo = (t: number) =>
      new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('error', onError);
          resolve();
        }, 4000);

        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('error', onError);
          resolve();
        };
        const onError = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('error', onError);
          reject(new Error('Failed seeking video frames for analysis.'));
        };
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('error', onError);
        video.currentTime = t;
      });

    const frames: ExtractedFrame[] = [];
    const poseTimeline: PoseTimelineSample[] = [];
    const count = Math.max(4, Math.min(6, targetFrames));

    const safeMaxEnd = Math.max(0.4, durationSec - 0.05);
    const trimStart = trimRange
      ? Math.min(Math.max(0, trimRange.startSec), Math.max(0, safeMaxEnd - 0.3))
      : 0;
    const trimEnd = trimRange
      ? Math.min(safeMaxEnd, Math.max(trimStart + 0.3, trimRange.endSec))
      : safeMaxEnd;
    const span = Math.max(0.3, trimEnd - trimStart);

    const startFrac = span > 0.8 ? 0.04 : 0;
    const endFrac = span > 0.8 ? 0.96 : 0.92;

    const keyframeTimes: number[] = [];
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? 0.5 : startFrac + ((endFrac - startFrac) * i) / (count - 1);
      const t = trimStart + span * frac;
      keyframeTimes.push(Number(Math.min(safeMaxEnd, Math.max(0, t)).toFixed(2)));
    }

    // Build dense timeline (~18-24 timestamps) across the trimmed window including all keyframes
    const denseCount = Math.min(24, Math.max(10, Math.round(span * 2.2)));
    const allTimesSet = new Set<number>(keyframeTimes);
    for (let i = 0; i < denseCount; i++) {
      const frac = denseCount === 1 ? 0.5 : i / (denseCount - 1);
      const t = Number(Math.min(safeMaxEnd, Math.max(0, trimStart + span * frac)).toFixed(2));
      allTimesSet.add(t);
    }
    const allTimes = Array.from(allTimesSet).sort((a, b) => a - b);
    const keyframeSet = new Set(keyframeTimes);

    const cols = 3;
    const rows = 2;
    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = tileW * cols;
    sheetCanvas.height = tileH * rows;
    const sheetCtx = sheetCanvas.getContext('2d');

    let nonBlankFrameCount = 0;
    const landmarker = await poseReadyPromise;
    let keyframeIdx = 0;

    for (const t of allTimes) {
      await seekTo(t);
      tileCtx.clearRect(0, 0, tileW, tileH);
      tileCtx.drawImage(video, 0, 0, tileW, tileH);

      const isKeyframe = keyframeSet.has(t) && keyframeIdx < count;
      if (isKeyframe) {
        const pixels = tileCtx.getImageData(0, 0, tileW, tileH).data;
        let frameHasPixels = false;
        const stride = Math.max(4, Math.floor((tileW * tileH) / 120)) * 4;
        for (let p = 0; p < pixels.length; p += stride) {
          const r = pixels[p];
          const g = pixels[p + 1];
          const b = pixels[p + 2];
          const a = pixels[p + 3];
          if (a > 0 && (r > 2 || g > 2 || b > 2)) {
            frameHasPixels = true;
            break;
          }
        }
        if (frameHasPixels) {
          nonBlankFrameCount += 1;
        }

        const dataUrl = tileCanvas.toDataURL('image/jpeg', 0.72);
        frames.push({ timestampSec: t, dataUrl });

        if (sheetCtx) {
          const col = keyframeIdx % cols;
          const row = Math.floor(keyframeIdx / cols);
          const ox = col * tileW;
          const oy = row * tileH;
          sheetCtx.drawImage(tileCanvas, ox, oy, tileW, tileH);
          sheetCtx.fillStyle = 'rgba(15, 23, 42, 0.82)';
          sheetCtx.fillRect(ox + 6, oy + 6, 104, 22);
          sheetCtx.fillStyle = '#34D399';
          sheetCtx.font = '600 12px monospace';
          sheetCtx.fillText(`#${keyframeIdx + 1} t=${t.toFixed(2)}s`, ox + 12, oy + 21);
        }
        keyframeIdx += 1;
      }

      if (landmarker) {
        const detected = await detectPoseFromSource(tileCanvas);
        if (detected) {
          poseTimeline.push({ timestampSec: t, pose: detected });
        }
      }
    }

    if (nonBlankFrameCount === 0) {
      throw new Error(
        'Decoded frames appeared blank in this browser (often caused by HEVC/H.265 video). Please convert the clip to standard MP4 (H.264) or try Chrome/Safari.'
      );
    }

    const contactSheetDataUrl = sheetCanvas.toDataURL('image/jpeg', 0.78);
    const thumbnailDataUrl = frames[Math.floor(frames.length / 2)]?.dataUrl || contactSheetDataUrl;

    return {
      frames,
      poseTimeline,
      contactSheetDataUrl,
      durationSec: Number(durationSec.toFixed(2)),
      trimStartSec: Number(trimStart.toFixed(2)),
      trimEndSec: Number(trimEnd.toFixed(2)),
      thumbnailDataUrl,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function imageUrlToFrameDataUrl(imageUrl: string): Promise<string> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = imageUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed loading sample image frame.'));
  });
  const width = Math.min(720, img.naturalWidth || 720);
  const height = Math.round((width / (img.naturalWidth || 16)) * (img.naturalHeight || 9));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.8);
}
