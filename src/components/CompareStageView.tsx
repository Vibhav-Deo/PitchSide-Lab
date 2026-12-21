import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Eye,
  EyeOff,
  Link2,
  Maximize2,
  Minimize2,
  Pause,
  Pin,
  Play,
  SkipBack,
  SkipForward,
  Upload,
} from 'lucide-react';
import { detectPoseFromSource } from '../lib/poseTracker';
import {
  computeAngleDeg,
  computeFrontKneeAngle,
  computeHipShoulderSeparationDeg,
  interpolatePoseForTime,
  JOINT_LABELS,
  SKELETON_BONES,
  type ExtractedFrame,
} from '../lib/videoFrames';
import type {
  AnalysisSession,
  JointKey,
  PosePoint,
  PoseSkeleton,
  PoseTimelineSample,
} from '../types/cricket';

const EMPTY_FRAMES: ExtractedFrame[] = [];
const EMPTY_POSE_TIMELINE: PoseTimelineSample[] = [];

interface CompareStageViewProps {
  sessions: AnalysisSession[];
  activeSessionId: string | null;
  activeVideoUrl: string | null;
  framesBySession: Record<string, ExtractedFrame[]>;
  poseTimelineBySession: Record<string, PoseTimelineSample[]>;
  trimRangeBySession: Record<string, { startSec: number; endSec: number }>;
  onOpenInStudio: (session: AnalysisSession) => void;
  onGoToUpload: () => void;
}

interface PaneOverlaySettings {
  showPose: boolean;
  showKneeBrace: boolean;
  showHeadTrail: boolean;
  showTorsoBars: boolean;
}

interface PaneTelemetry {
  frontKneeDeg: number | null;
  frontKneeStatus: string | null;
  leftElbowDeg: number | null;
  rightElbowDeg: number | null;
  trunkLeanDeg: number | null;
  hipShoulderSepDeg: number | null;
  headDriftLabel: string | null;
  headDriftPct: number | null;
}

interface ComparePaneProps {
  slotLabel: string;
  sessions: AnalysisSession[];
  selectedSessionId: string;
  onSelectSession: (id: string) => void;
  videoUrl: string | null;
  onAttachVideoFile: (file: File) => void;
  extractedFrames: ExtractedFrame[];
  poseTimeline: PoseTimelineSample[];
  trimRange?: { startSec: number; endSec: number };
  currentTime: number;
  onTimeChange: (t: number) => void;
  syncPinSec: number;
  onSetSyncPin: (t: number) => void;
  playbackRate: 0.25 | 0.5 | 1;
  isPlaying: boolean;
  onPlayingChange: (playing: boolean) => void;
  overlays: PaneOverlaySettings;
  onTelemetryChange: (telemetry: PaneTelemetry) => void;
  onOpenInStudio: (session: AnalysisSession) => void;
}

function computePaneTelemetry(
  pose: PoseSkeleton | undefined,
  session: AnalysisSession,
  headOrigin: PosePoint | null
): PaneTelemetry {
  if (!pose) {
    return {
      frontKneeDeg: null,
      frontKneeStatus: null,
      leftElbowDeg: null,
      rightElbowDeg: null,
      trunkLeanDeg: null,
      hipShoulderSepDeg: null,
      headDriftLabel: null,
      headDriftPct: null,
    };
  }

  const fk = computeFrontKneeAngle(pose, session.handedness);
  const leftElbowDeg =
    pose.leftShoulder && pose.leftElbow && pose.leftWrist
      ? computeAngleDeg(pose.leftShoulder, pose.leftElbow, pose.leftWrist)
      : null;
  const rightElbowDeg =
    pose.rightShoulder && pose.rightElbow && pose.rightWrist
      ? computeAngleDeg(pose.rightShoulder, pose.rightElbow, pose.rightWrist)
      : null;

  let trunkLeanDeg: number | null = null;
  if (pose.neck && pose.leftHip && pose.rightHip) {
    const midHipX = (pose.leftHip.x + pose.rightHip.x) / 2;
    const midHipY = (pose.leftHip.y + pose.rightHip.y) / 2;
    const dx = pose.neck.x - midHipX;
    const dy = midHipY - pose.neck.y;
    trunkLeanDeg = Math.round(Math.abs((Math.atan2(dx, dy || 1) * 180) / Math.PI));
  }

  const hipShoulderSepDeg = computeHipShoulderSeparationDeg(pose);

  let headDriftLabel: string | null = null;
  let headDriftPct: number | null = null;
  if (headOrigin && pose.head) {
    const dx = pose.head.x - headOrigin.x;
    const pct = Number(Math.abs(dx / 10).toFixed(1));
    headDriftPct = pct;
    headDriftLabel = Math.abs(dx) < 8 ? 'Steady' : `${dx > 0 ? '→' : '←'} ${pct.toFixed(1)}%`;
  }

  return {
    frontKneeDeg: fk?.angleDeg ?? null,
    frontKneeStatus: fk?.status ?? null,
    leftElbowDeg,
    rightElbowDeg,
    trunkLeanDeg,
    hipShoulderSepDeg,
    headDriftLabel,
    headDriftPct,
  };
}

function ComparePane({
  slotLabel,
  sessions,
  selectedSessionId,
  onSelectSession,
  videoUrl,
  onAttachVideoFile,
  extractedFrames,
  poseTimeline,
  trimRange,
  currentTime,
  onTimeChange,
  syncPinSec,
  onSetSyncPin,
  playbackRate,
  isPlaying,
  onPlayingChange,
  overlays,
  onTelemetryChange,
  onOpenInStudio,
}: ComparePaneProps) {
  const session = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) || sessions[0],
    [sessions, selectedSessionId]
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const detectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDetectingRef = useRef(false);
  const lastDetectAtRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [duration, setDuration] = useState(session?.durationSec || 2.5);
  const [stageSize, setStageSize] = useState({ width: 560, height: 315 });
  const [mediaSize, setMediaSize] = useState({ width: 0, height: 0 });
  const [videoDecodeFailed, setVideoDecodeFailed] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [liveDetectedPose, setLiveDetectedPose] = useState<{
    timeSec: number;
    pose: PoseSkeleton;
  } | null>(null);

  const windowStart = trimRange ? Math.max(0, trimRange.startSec) : 0;
  const windowEnd =
    trimRange && trimRange.endSec > windowStart + 0.2
      ? Math.min(duration, trimRange.endSec)
      : duration;

  useEffect(() => {
    setDuration(session?.durationSec || 2.5);
    setMediaSize({ width: 0, height: 0 });
    setVideoDecodeFailed(false);
    setImageError(false);
    setLiveDetectedPose(null);
  }, [session?.id, session?.durationSec, videoUrl]);

  // Observe stage size for crisp canvas & letterbox math
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onTimeChangeRef = useRef(onTimeChange);
  onTimeChangeRef.current = onTimeChange;
  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;

  // Keep <video> playbackRate & play/pause synced to parent state
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoUrl || videoDecodeFailed) return;
    v.playbackRate = playbackRate;
    if (isPlaying) {
      if (v.ended || v.currentTime >= windowEnd - 0.05) {
        v.currentTime = windowStart;
        onTimeChangeRef.current(windowStart);
      }
      if (v.paused) {
        void v.play().catch(() => {
          onPlayingChangeRef.current(false);
        });
      }
    } else if (!v.paused) {
      v.pause();
    }
  }, [isPlaying, playbackRate, videoUrl, videoDecodeFailed, windowStart, windowEnd]);

  // Seek <video> when parent updates currentTime while paused/scrubbing
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !videoUrl || videoDecodeFailed || isPlaying) return;
    if (v.readyState >= 1 && Math.abs(v.currentTime - currentTime) > 0.025) {
      const safeMax = Math.max(windowStart, Math.min(windowEnd, (v.duration || duration) - 0.04));
      v.currentTime = Math.min(safeMax, Math.max(windowStart, currentTime));
    }
  }, [currentTime, videoUrl, videoDecodeFailed, isPlaying, windowStart, windowEnd, duration]);

  // Fallback slideshow playback when no playable <video> is attached
  useEffect(() => {
    if (!isPlaying || (videoUrl && !videoDecodeFailed)) return;
    const pool =
      extractedFrames.length > 0
        ? extractedFrames.map((f) => f.timestampSec)
        : session?.phases.map((p) => p.timestampSec) || [];
    if (pool.length === 0) return;

    const intervalMs = Math.max(260, Math.round(750 / playbackRate));
    const timer = window.setInterval(() => {
      const curIdx = pool.findIndex((t) => t >= currentTime - 0.05);
      const nextIdx = curIdx === -1 ? 0 : (curIdx + 1) % pool.length;
      if (nextIdx === 0 && curIdx === pool.length - 1) {
        onPlayingChange(false);
        onTimeChange(pool[0]);
      } else {
        onTimeChange(pool[nextIdx]);
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [isPlaying, videoUrl, videoDecodeFailed, extractedFrames, session?.phases, playbackRate, currentTime, onPlayingChange, onTimeChange]);

  const detectCurrentVideoFrame = useCallback(async () => {
    const v = videoRef.current;
    if (
      !v ||
      !videoUrl ||
      videoDecodeFailed ||
      v.readyState < 2 ||
      v.videoWidth === 0 ||
      v.videoHeight === 0
    ) {
      return;
    }
    if (isDetectingRef.current) return;
    isDetectingRef.current = true;
    lastDetectAtRef.current = performance.now();

    try {
      const maxW = 300;
      const scale = Math.min(1, maxW / v.videoWidth);
      const dw = Math.max(64, Math.round(v.videoWidth * scale));
      const dh = Math.max(64, Math.round(v.videoHeight * scale));
      if (!detectCanvasRef.current) {
        detectCanvasRef.current = document.createElement('canvas');
      }
      const c = detectCanvasRef.current;
      if (c.width !== dw || c.height !== dh) {
        c.width = dw;
        c.height = dh;
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, dw, dh);
      const pose = await detectPoseFromSource(c);
      if (pose) {
        setLiveDetectedPose({ timeSec: v.currentTime, pose });
      }
    } finally {
      isDetectingRef.current = false;
    }
  }, [videoUrl, videoDecodeFailed]);

  useEffect(() => {
    if (!isPlaying || !videoUrl || videoDecodeFailed) return;
    let rafId = 0;
    const tick = () => {
      const now = performance.now();
      if (now - lastDetectAtRef.current >= 110 && !isDetectingRef.current) {
        void detectCurrentVideoFrame();
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, videoUrl, videoDecodeFailed, detectCurrentVideoFrame]);

  const contentRect = useMemo(() => {
    const { width: cw, height: ch } = stageSize;
    const { width: mw, height: mh } = mediaSize;
    if (!mw || !mh || !cw || !ch) {
      return { x: 0, y: 0, width: cw, height: ch };
    }
    const containerAspect = cw / ch;
    const mediaAspect = mw / mh;
    if (mediaAspect > containerAspect) {
      const renderW = cw;
      const renderH = cw / mediaAspect;
      return { x: 0, y: (ch - renderH) / 2, width: renderW, height: renderH };
    }
    const renderH = ch;
    const renderW = ch * mediaAspect;
    return { x: (cw - renderW) / 2, y: 0, width: renderW, height: renderH };
  }, [stageSize, mediaSize]);

  const activeExtractedFrame = useMemo(() => {
    if (extractedFrames.length === 0) return null;
    let closest = extractedFrames[0];
    let minDiff = Math.abs(closest.timestampSec - currentTime);
    for (const f of extractedFrames) {
      const diff = Math.abs(f.timestampSec - currentTime);
      if (diff < minDiff) {
        minDiff = diff;
        closest = f;
      }
    }
    return closest;
  }, [extractedFrames, currentTime]);

  const activePhase = useMemo(() => {
    if (!session || session.phases.length === 0) return undefined;
    let closest = session.phases[0];
    let minDiff = Math.abs(closest.timestampSec - currentTime);
    for (const p of session.phases) {
      const diff = Math.abs(p.timestampSec - currentTime);
      if (diff < minDiff) {
        minDiff = diff;
        closest = p;
      }
    }
    return closest;
  }, [session, currentTime]);

  const activePose = useMemo(() => {
    const freshLivePose =
      liveDetectedPose && Math.abs(liveDetectedPose.timeSec - currentTime) < 0.28
        ? liveDetectedPose.pose
        : undefined;
    if (videoUrl && !videoDecodeFailed && freshLivePose) {
      return freshLivePose;
    }
    if (poseTimeline.length > 0) {
      return interpolatePoseForTime(poseTimeline, currentTime) || freshLivePose || activePhase?.pose;
    }
    if (!session) return undefined;
    return interpolatePoseForTime(session.phases, currentTime) || activePhase?.pose;
  }, [liveDetectedPose, currentTime, videoUrl, videoDecodeFailed, poseTimeline, session, activePhase]);

  const headTrajectory = useMemo(() => {
    if (!session) return [];
    const source = poseTimeline.length > 0 ? poseTimeline : session.phases;
    return source
      .filter((item) => item.pose?.head)
      .map((item) => ({ timestampSec: item.timestampSec, pt: item.pose!.head! }))
      .sort((a, b) => a.timestampSec - b.timestampSec);
  }, [poseTimeline, session]);

  const telemetry = useMemo(
    () =>
      session
        ? computePaneTelemetry(activePose, session, headTrajectory[0]?.pt ?? null)
        : computePaneTelemetry(undefined, sessions[0], null),
    [activePose, session, headTrajectory, sessions]
  );

  const telemetryKey = useMemo(
    () =>
      [
        telemetry.frontKneeDeg,
        telemetry.frontKneeStatus,
        telemetry.leftElbowDeg,
        telemetry.rightElbowDeg,
        telemetry.trunkLeanDeg,
        telemetry.hipShoulderSepDeg,
        telemetry.headDriftLabel,
        telemetry.headDriftPct,
      ].join('|'),
    [telemetry]
  );

  const lastTelemetryKeyRef = useRef<string>('');
  const latestTelemetryRef = useRef<PaneTelemetry>(telemetry);
  latestTelemetryRef.current = telemetry;

  useEffect(() => {
    if (lastTelemetryKeyRef.current === telemetryKey) return;
    lastTelemetryKeyRef.current = telemetryKey;
    onTelemetryChange(latestTelemetryRef.current);
  }, [telemetryKey, onTelemetryChange]);

  const frontKneeInfo = useMemo(
    () => (session ? computeFrontKneeAngle(activePose, session.handedness) : null),
    [activePose, session]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = stageSize;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);

    const toPx = (pt: PosePoint) => ({
      x: contentRect.x + (pt.x / 1000) * contentRect.width,
      y: contentRect.y + (pt.y / 1000) * contentRect.height,
    });

    if (overlays.showPose && activePose) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [j1, j2] of SKELETON_BONES) {
        const p1 = activePose[j1];
        const p2 = activePose[j2];
        if (!p1 || !p2) continue;
        const px1 = toPx(p1);
        const px2 = toPx(p2);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(px1.x, px1.y);
        ctx.lineTo(px2.x, px2.y);
        ctx.stroke();

        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(px1.x, px1.y);
        ctx.lineTo(px2.x, px2.y);
        ctx.stroke();
      }

      (Object.keys(JOINT_LABELS) as JointKey[]).forEach((jointKey) => {
        const pt = activePose[jointKey];
        if (!pt) return;
        const px = toPx(pt);
        ctx.beginPath();
        ctx.arc(px.x, px.y, 4.2, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#065F46';
        ctx.stroke();
      });
      ctx.restore();
    }

    if (overlays.showHeadTrail && headTrajectory.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      const originPx = toPx(headTrajectory[0].pt);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(originPx.x, Math.max(contentRect.y + 8, originPx.y - 18));
      ctx.lineTo(originPx.x, contentRect.y + contentRect.height * 0.9);
      ctx.stroke();
      ctx.restore();

      const progressed = headTrajectory.filter((s) => s.timestampSec <= currentTime + 0.05);
      const pts = progressed.map((s) => toPx(s.pt));
      if (activePose?.head) pts.push(toPx(activePose.head));
      if (pts.length >= 2) {
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
      }
      ctx.restore();
    }

    if (
      overlays.showTorsoBars &&
      activePose?.leftShoulder &&
      activePose?.rightShoulder &&
      activePose?.leftHip &&
      activePose?.rightHip
    ) {
      ctx.save();
      ctx.lineCap = 'round';
      const drawBar = (a: PosePoint, b: PosePoint, color: string) => {
        const pa = toPx(a);
        const pb = toPx(b);
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        if (Math.hypot(dx, dy) < 6) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(pa.x - dx * 0.2, pa.y - dy * 0.2);
        ctx.lineTo(pb.x + dx * 0.2, pb.y + dy * 0.2);
        ctx.stroke();
      };
      drawBar(activePose.leftShoulder, activePose.rightShoulder, '#38BDF8');
      drawBar(activePose.leftHip, activePose.rightHip, '#F59E0B');
      ctx.restore();
    }

    if (overlays.showKneeBrace && frontKneeInfo) {
      ctx.save();
      const hipPx = toPx(frontKneeInfo.hip);
      const kneePx = toPx(frontKneeInfo.knee);
      const anklePx = toPx(frontKneeInfo.ankle);
      const accent =
        frontKneeInfo.status === 'Braced'
          ? '#10B981'
          : frontKneeInfo.status === 'Flexed'
          ? '#F59E0B'
          : '#F43F5E';

      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(hipPx.x, hipPx.y);
      ctx.lineTo(kneePx.x, kneePx.y);
      ctx.lineTo(anklePx.x, anklePx.y);
      ctx.stroke();

      const label = `${frontKneeInfo.angleDeg}°`;
      ctx.font = '600 11px "JetBrains Mono", monospace';
      const tw = ctx.measureText(label).width;
      const boxW = tw + 12;
      const boxH = 20;
      const boxX = Math.min(
        Math.max(contentRect.x + 6, kneePx.x + 10),
        Math.max(contentRect.x + 6, contentRect.x + contentRect.width - boxW - 6)
      );
      const boxY = Math.min(
        Math.max(contentRect.y + 6, kneePx.y - 10),
        Math.max(contentRect.y + 6, contentRect.y + contentRect.height - boxH - 6)
      );
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(label, boxX + 6, boxY + 14);
      ctx.restore();
    }
  }, [stageSize, contentRect, overlays, activePose, headTrajectory, currentTime, frontKneeInfo]);

  if (!session) return null;

  const previewImgSrc =
    activeExtractedFrame?.dataUrl || session.sampleImageUrl || session.thumbnailDataUrl;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
      {/* Pane Header & Session Selector */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {slotLabel}
          </span>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onAttachVideoFile(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="Attach a local video file to scrub in this pane"
            >
              <Upload className="w-3 h-3" />
              <span>{videoUrl ? 'Swap Video' : 'Attach Video'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenInStudio(session)}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0"
            >
              Open in Studio
            </button>
          </div>
        </div>

        <select
          value={session.id}
          onChange={(e) => onSelectSession(e.target.value)}
          aria-label={`${slotLabel} session selector`}
          className="w-full px-3 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
        >
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title} ({s.discipline} · {s.handedness}-hand)
            </option>
          ))}
        </select>
      </div>

      {/* Video / Reference Frame + Canvas */}
      <div
        ref={containerRef}
        className="relative w-full aspect-video bg-slate-950 select-none overflow-hidden"
      >
        {videoUrl && !videoDecodeFailed ? (
          <video
            key={videoUrl}
            ref={videoRef}
            src={videoUrl}
            poster={extractedFrames[0]?.dataUrl || session.thumbnailDataUrl}
            preload="auto"
            playsInline
            muted
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setMediaSize({ width: v.videoWidth, height: v.videoHeight });
              }
            }}
            onLoadedData={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth === 0 || v.videoHeight === 0) {
                setVideoDecodeFailed(true);
                return;
              }
              setMediaSize({ width: v.videoWidth, height: v.videoHeight });
              void detectCurrentVideoFrame();
            }}
            onSeeked={() => void detectCurrentVideoFrame()}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              onTimeChange(v.currentTime);
              if (trimRange && v.currentTime >= windowEnd && !v.paused) {
                v.pause();
                onPlayingChange(false);
              }
            }}
            onPause={() => {
              onPlayingChange(false);
              void detectCurrentVideoFrame();
            }}
            onEnded={() => onPlayingChange(false)}
            onError={() => {
              onPlayingChange(false);
              if (extractedFrames.length > 0) setVideoDecodeFailed(true);
            }}
            className="w-full h-full object-contain"
          />
        ) : previewImgSrc && !imageError ? (
          <img
            src={previewImgSrc}
            alt={session.title}
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setMediaSize({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
            onError={() => setImageError(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 p-4 text-center gap-2">
            <p className="text-xs font-medium text-slate-200">No frame preview loaded</p>
            <p className="text-[11px] text-slate-400 max-w-xs">
              Attach the local video clip to scrub real frames side-by-side.
            </p>
          </div>
        )}

        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />
      </div>

      {/* Scrub & Sync Pin Footer */}
      <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex items-center gap-2.5">
          <div className="relative flex-1 flex items-center">
            {windowEnd > windowStart && (
              <div
                className="absolute w-0.5 h-3.5 bg-amber-500 pointer-events-none"
                style={{
                  left: `${Math.min(100, Math.max(0, ((syncPinSec - windowStart) / (windowEnd - windowStart)) * 100))}%`,
                }}
              />
            )}
            <input
              type="range"
              min={windowStart}
              max={Math.max(windowStart + 0.4, windowEnd)}
              step={0.01}
              value={Math.min(Math.max(windowStart, currentTime), windowEnd)}
              onChange={(e) => {
                onPlayingChange(false);
                onTimeChange(Number(e.target.value));
              }}
              aria-label={`${slotLabel} timeline`}
              className="relative z-10 w-full accent-emerald-700 cursor-pointer"
            />
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
            {currentTime.toFixed(2)}s / {windowEnd.toFixed(2)}s
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {session.phases.map((phase) => {
              const isNearest = activePhase?.id === phase.id;
              return (
                <button
                  key={phase.id}
                  type="button"
                  onClick={() => {
                    onPlayingChange(false);
                    onTimeChange(phase.timestampSec);
                  }}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    isNearest
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-600/40 text-emerald-800 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {phase.name.split(' ')[0]} ·{' '}
                  <span className="font-mono tabular-nums">{phase.timestampSec.toFixed(2)}s</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onSetSyncPin(Number(currentTime.toFixed(2)))}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            title="Mark this frame as the release/impact sync reference"
          >
            <Pin className="w-3 h-3 text-amber-600 dark:text-amber-400" />
            <span className="font-mono tabular-nums">Sync @ {syncPinSec.toFixed(2)}s</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function getSuggestedSyncTime(session: AnalysisSession | undefined): number {
  if (!session || session.phases.length === 0) return 0;
  const match = session.phases.find((p) => /release|impact|contact/i.test(p.name));
  return (match || session.phases[Math.floor(session.phases.length / 2)]).timestampSec;
}

export function CompareStageView({
  sessions,
  activeSessionId,
  activeVideoUrl,
  framesBySession,
  poseTimelineBySession,
  trimRangeBySession,
  onOpenInStudio,
  onGoToUpload,
}: CompareStageViewProps) {
  const defaultLeftId = activeSessionId && sessions.some((s) => s.id === activeSessionId)
    ? activeSessionId
    : sessions[0]?.id || '';

  const defaultRightId = useMemo(() => {
    const left = sessions.find((s) => s.id === defaultLeftId);
    const sameDiscipline = sessions.find(
      (s) => s.id !== defaultLeftId && s.discipline === left?.discipline
    );
    return sameDiscipline?.id || sessions.find((s) => s.id !== defaultLeftId)?.id || defaultLeftId;
  }, [sessions, defaultLeftId]);

  const [leftId, setLeftId] = useState(defaultLeftId);
  const [rightId, setRightId] = useState(defaultRightId);

  const leftSession = useMemo(
    () => sessions.find((s) => s.id === leftId) || sessions[0],
    [sessions, leftId]
  );
  const rightSession = useMemo(
    () => sessions.find((s) => s.id === rightId) || sessions[1] || sessions[0],
    [sessions, rightId]
  );

  const [leftTime, setLeftTime] = useState(() => getSuggestedSyncTime(leftSession));
  const [rightTime, setRightTime] = useState(() => getSuggestedSyncTime(rightSession));
  const [leftPinSec, setLeftPinSec] = useState(() => getSuggestedSyncTime(leftSession));
  const [rightPinSec, setRightPinSec] = useState(() => getSuggestedSyncTime(rightSession));

  const [isPlayingLeft, setIsPlayingLeft] = useState(false);
  const [isPlayingRight, setIsPlayingRight] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<0.25 | 0.5 | 1>(0.5);
  const [syncLock, setSyncLock] = useState(true);

  const [overlays, setOverlays] = useState<PaneOverlaySettings>({
    showPose: true,
    showKneeBrace: true,
    showHeadTrail: true,
    showTorsoBars: true,
  });

  const [attachedVideos, setAttachedVideos] = useState<Record<string, string>>({});
  const attachedUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      attachedUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const [leftTelemetry, setLeftTelemetry] = useState<PaneTelemetry | null>(null);
  const [rightTelemetry, setRightTelemetry] = useState<PaneTelemetry | null>(null);
  const compareRootRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setIsFullscreen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen && !document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  const toggleFullscreen = async () => {
    if (isFullscreen) {
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      setIsFullscreen(false);
      return;
    }
    setIsFullscreen(true);
    const el = compareRootRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
      } catch {
        // Iframe fallback: fixed inset-0 theater mode stays active
      }
    }
  };

  const handleSelectLeft = (id: string) => {
    setLeftId(id);
    setIsPlayingLeft(false);
    const s = sessions.find((item) => item.id === id);
    const t = getSuggestedSyncTime(s);
    setLeftTime(t);
    setLeftPinSec(t);
  };

  const handleSelectRight = (id: string) => {
    setRightId(id);
    setIsPlayingRight(false);
    const s = sessions.find((item) => item.id === id);
    const t = getSuggestedSyncTime(s);
    setRightTime(t);
    setRightPinSec(t);
  };

  const handleAttachVideo = (slotKey: 'left' | 'right', sessionId: string, file: File) => {
    const url = URL.createObjectURL(file);
    attachedUrlsRef.current.push(url);
    setAttachedVideos((prev) => ({ ...prev, [`${slotKey}_${sessionId}`]: url }));
  };

  const getVideoUrlForSlot = (slotKey: 'left' | 'right', sessionId: string) => {
    if (attachedVideos[`${slotKey}_${sessionId}`]) {
      return attachedVideos[`${slotKey}_${sessionId}`];
    }
    if (activeSessionId === sessionId && activeVideoUrl) {
      return activeVideoUrl;
    }
    return null;
  };

  const handleLeftTimeChange = useCallback(
    (nextT: number) => {
      setLeftTime(nextT);
      if (syncLock && !isPlayingLeft) {
        const offset = nextT - leftPinSec;
        const maxR = rightSession?.durationSec || 10;
        setRightTime(Math.min(maxR, Math.max(0, Number((rightPinSec + offset).toFixed(2)))));
      }
    },
    [syncLock, isPlayingLeft, leftPinSec, rightPinSec, rightSession?.durationSec]
  );

  const handleRightTimeChange = useCallback(
    (nextT: number) => {
      setRightTime(nextT);
      if (syncLock && !isPlayingRight) {
        const offset = nextT - rightPinSec;
        const maxL = leftSession?.durationSec || 10;
        setLeftTime(Math.min(maxL, Math.max(0, Number((leftPinSec + offset).toFixed(2)))));
      }
    },
    [syncLock, isPlayingRight, rightPinSec, leftPinSec, leftSession?.durationSec]
  );

  const handleAlignSyncPins = () => {
    setIsPlayingLeft(false);
    setIsPlayingRight(false);
    setLeftTime(leftPinSec);
    setRightTime(rightPinSec);
  };

  const handleTogglePlayBoth = () => {
    const anyPlaying = isPlayingLeft || isPlayingRight;
    if (anyPlaying) {
      setIsPlayingLeft(false);
      setIsPlayingRight(false);
    } else {
      if (syncLock) {
        const offset = leftTime - leftPinSec;
        const maxR = rightSession?.durationSec || 10;
        setRightTime(Math.min(maxR, Math.max(0, Number((rightPinSec + offset).toFixed(2)))));
      }
      setIsPlayingLeft(true);
      setIsPlayingRight(true);
    }
  };

  const handleStepBoth = (deltaFrames: number) => {
    setIsPlayingLeft(false);
    setIsPlayingRight(false);
    const step = deltaFrames * (1 / 30);
    const maxL = leftSession?.durationSec || 10;
    const maxR = rightSession?.durationSec || 10;
    setLeftTime((t) => Math.min(maxL, Math.max(0, Number((t + step).toFixed(2)))));
    setRightTime((t) => Math.min(maxR, Math.max(0, Number((t + step).toFixed(2)))));
  };

  const handleSwapSides = () => {
    setIsPlayingLeft(false);
    setIsPlayingRight(false);
    setLeftId(rightId);
    setRightId(leftId);
    setLeftTime(rightTime);
    setRightTime(leftTime);
    setLeftPinSec(rightPinSec);
    setRightPinSec(leftPinSec);
  };

  if (sessions.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          No sessions available to compare
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Analyze a batting or bowling clip first to compare biomechanics side-by-side.
        </p>
        <button
          type="button"
          onClick={onGoToUpload}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Analyze Clip</span>
        </button>
      </div>
    );
  }

  const metricRows = [
    {
      label: 'Front Knee Brace',
      aVal:
        leftTelemetry?.frontKneeDeg !== null && leftTelemetry?.frontKneeDeg !== undefined
          ? `${leftTelemetry.frontKneeDeg}° (${leftTelemetry.frontKneeStatus})`
          : '—',
      bVal:
        rightTelemetry?.frontKneeDeg !== null && rightTelemetry?.frontKneeDeg !== undefined
          ? `${rightTelemetry.frontKneeDeg}° (${rightTelemetry.frontKneeStatus})`
          : '—',
      delta:
        leftTelemetry?.frontKneeDeg !== null &&
        leftTelemetry?.frontKneeDeg !== undefined &&
        rightTelemetry?.frontKneeDeg !== null &&
        rightTelemetry?.frontKneeDeg !== undefined
          ? `${leftTelemetry.frontKneeDeg - rightTelemetry.frontKneeDeg >= 0 ? '+' : ''}${
              leftTelemetry.frontKneeDeg - rightTelemetry.frontKneeDeg
            }°`
          : '—',
    },
    {
      label: 'Hip-Shoulder Separation',
      aVal:
        leftTelemetry?.hipShoulderSepDeg !== null && leftTelemetry?.hipShoulderSepDeg !== undefined
          ? `${leftTelemetry.hipShoulderSepDeg}°`
          : '—',
      bVal:
        rightTelemetry?.hipShoulderSepDeg !== null &&
        rightTelemetry?.hipShoulderSepDeg !== undefined
          ? `${rightTelemetry.hipShoulderSepDeg}°`
          : '—',
      delta:
        leftTelemetry?.hipShoulderSepDeg !== null &&
        leftTelemetry?.hipShoulderSepDeg !== undefined &&
        rightTelemetry?.hipShoulderSepDeg !== null &&
        rightTelemetry?.hipShoulderSepDeg !== undefined
          ? `${leftTelemetry.hipShoulderSepDeg - rightTelemetry.hipShoulderSepDeg >= 0 ? '+' : ''}${
              leftTelemetry.hipShoulderSepDeg - rightTelemetry.hipShoulderSepDeg
            }°`
          : '—',
    },
    {
      label: 'Trunk Lean',
      aVal:
        leftTelemetry?.trunkLeanDeg !== null && leftTelemetry?.trunkLeanDeg !== undefined
          ? `${leftTelemetry.trunkLeanDeg}°`
          : '—',
      bVal:
        rightTelemetry?.trunkLeanDeg !== null && rightTelemetry?.trunkLeanDeg !== undefined
          ? `${rightTelemetry.trunkLeanDeg}°`
          : '—',
      delta:
        leftTelemetry?.trunkLeanDeg !== null &&
        leftTelemetry?.trunkLeanDeg !== undefined &&
        rightTelemetry?.trunkLeanDeg !== null &&
        rightTelemetry?.trunkLeanDeg !== undefined
          ? `${leftTelemetry.trunkLeanDeg - rightTelemetry.trunkLeanDeg >= 0 ? '+' : ''}${
              leftTelemetry.trunkLeanDeg - rightTelemetry.trunkLeanDeg
            }°`
          : '—',
    },
    {
      label: 'Left Elbow Angle',
      aVal:
        leftTelemetry?.leftElbowDeg !== null && leftTelemetry?.leftElbowDeg !== undefined
          ? `${leftTelemetry.leftElbowDeg}°`
          : '—',
      bVal:
        rightTelemetry?.leftElbowDeg !== null && rightTelemetry?.leftElbowDeg !== undefined
          ? `${rightTelemetry.leftElbowDeg}°`
          : '—',
      delta:
        leftTelemetry?.leftElbowDeg !== null &&
        leftTelemetry?.leftElbowDeg !== undefined &&
        rightTelemetry?.leftElbowDeg !== null &&
        rightTelemetry?.leftElbowDeg !== undefined
          ? `${leftTelemetry.leftElbowDeg - rightTelemetry.leftElbowDeg >= 0 ? '+' : ''}${
              leftTelemetry.leftElbowDeg - rightTelemetry.leftElbowDeg
            }°`
          : '—',
    },
    {
      label: 'Right Elbow Angle',
      aVal:
        leftTelemetry?.rightElbowDeg !== null && leftTelemetry?.rightElbowDeg !== undefined
          ? `${leftTelemetry.rightElbowDeg}°`
          : '—',
      bVal:
        rightTelemetry?.rightElbowDeg !== null && rightTelemetry?.rightElbowDeg !== undefined
          ? `${rightTelemetry.rightElbowDeg}°`
          : '—',
      delta:
        leftTelemetry?.rightElbowDeg !== null &&
        leftTelemetry?.rightElbowDeg !== undefined &&
        rightTelemetry?.rightElbowDeg !== null &&
        rightTelemetry?.rightElbowDeg !== undefined
          ? `${leftTelemetry.rightElbowDeg - rightTelemetry.rightElbowDeg >= 0 ? '+' : ''}${
              leftTelemetry.rightElbowDeg - rightTelemetry.rightElbowDeg
            }°`
          : '—',
    },
    {
      label: 'Lateral Head Drift',
      aVal: leftTelemetry?.headDriftLabel || '—',
      bVal: rightTelemetry?.headDriftLabel || '—',
      delta:
        leftTelemetry?.headDriftPct !== null &&
        leftTelemetry?.headDriftPct !== undefined &&
        rightTelemetry?.headDriftPct !== null &&
        rightTelemetry?.headDriftPct !== undefined
          ? `${(leftTelemetry.headDriftPct - rightTelemetry.headDriftPct >= 0 ? '+' : '')}${(
              leftTelemetry.headDriftPct - rightTelemetry.headDriftPct
            ).toFixed(1)}%`
          : '—',
    },
  ];

  const anyPlaying = isPlayingLeft || isPlayingRight;

  return (
    <div
      ref={compareRootRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 p-4 md:p-6 overflow-y-auto space-y-4'
          : 'space-y-5'
      }
    >
      {/* Header & Synchronized Controls Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Side-by-Side Comparison Stage
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Align release or impact pins across any two clips to compare posture and joint angles frame-for-frame.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleStepBoth(-1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <SkipBack className="w-3.5 h-3.5" />
            <span>-1f Both</span>
          </button>

          <button
            type="button"
            onClick={handleTogglePlayBoth}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {anyPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{anyPlaying ? 'Pause Both' : 'Play Both'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleStepBoth(1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <span>+1f Both</span>
            <SkipForward className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
            {([0.25, 0.5, 1] as const).map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`px-2 py-1 text-xs font-mono tabular-nums font-medium rounded-md transition-colors ${
                  playbackRate === rate
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleAlignSyncPins}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Pin className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Snap to Sync Pins</span>
          </button>

          <button
            type="button"
            onClick={() => setSyncLock((v) => !v)}
            aria-pressed={syncLock}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              syncLock
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-600/40 text-emerald-800 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{syncLock ? 'Scrub Synced' : 'Independent'}</span>
          </button>

          <button
            type="button"
            onClick={handleSwapSides}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            title="Swap Left and Right sessions"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Swap</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand comparison stage to fullscreen'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
          </button>
        </div>
      </div>

      {/* Shared Overlay Toggle Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Shared Overlays
          </span>
          <button
            type="button"
            onClick={() => setOverlays((o) => ({ ...o, showPose: !o.showPose }))}
            aria-pressed={overlays.showPose}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              overlays.showPose
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-600/40 text-emerald-800 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
            }`}
          >
            {overlays.showPose ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            <span>Skeleton</span>
          </button>
          <button
            type="button"
            onClick={() => setOverlays((o) => ({ ...o, showKneeBrace: !o.showKneeBrace }))}
            aria-pressed={overlays.showKneeBrace}
            className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              overlays.showKneeBrace
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-600/40 text-emerald-800 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
            }`}
          >
            Front Knee Brace
          </button>
          <button
            type="button"
            onClick={() => setOverlays((o) => ({ ...o, showHeadTrail: !o.showHeadTrail }))}
            aria-pressed={overlays.showHeadTrail}
            className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              overlays.showHeadTrail
                ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-600/40 text-sky-800 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
            }`}
          >
            Head-Drift Trail
          </button>
          <button
            type="button"
            onClick={() => setOverlays((o) => ({ ...o, showTorsoBars: !o.showTorsoBars }))}
            aria-pressed={overlays.showTorsoBars}
            className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              overlays.showTorsoBars
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-600/40 text-amber-800 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
            }`}
          >
            Hip-Shoulder Bars
          </button>
        </div>

        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          Offset Δ {(leftTime - leftPinSec - (rightTime - rightPinSec)).toFixed(2)}s
        </span>
      </div>

      {/* Dual Video & Pose Stages */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        <ComparePane
          slotLabel="Clip A (Primary)"
          sessions={sessions}
          selectedSessionId={leftSession?.id || ''}
          onSelectSession={handleSelectLeft}
          videoUrl={leftSession ? getVideoUrlForSlot('left', leftSession.id) : null}
          onAttachVideoFile={(f) => leftSession && handleAttachVideo('left', leftSession.id, f)}
          extractedFrames={leftSession ? framesBySession[leftSession.id] || EMPTY_FRAMES : EMPTY_FRAMES}
          poseTimeline={
            leftSession ? poseTimelineBySession[leftSession.id] || EMPTY_POSE_TIMELINE : EMPTY_POSE_TIMELINE
          }
          trimRange={leftSession ? trimRangeBySession[leftSession.id] : undefined}
          currentTime={leftTime}
          onTimeChange={handleLeftTimeChange}
          syncPinSec={leftPinSec}
          onSetSyncPin={setLeftPinSec}
          playbackRate={playbackRate}
          isPlaying={isPlayingLeft}
          onPlayingChange={setIsPlayingLeft}
          overlays={overlays}
          onTelemetryChange={setLeftTelemetry}
          onOpenInStudio={onOpenInStudio}
        />

        <ComparePane
          slotLabel="Clip B (Reference)"
          sessions={sessions}
          selectedSessionId={rightSession?.id || ''}
          onSelectSession={handleSelectRight}
          videoUrl={rightSession ? getVideoUrlForSlot('right', rightSession.id) : null}
          onAttachVideoFile={(f) => rightSession && handleAttachVideo('right', rightSession.id, f)}
          extractedFrames={
            rightSession ? framesBySession[rightSession.id] || EMPTY_FRAMES : EMPTY_FRAMES
          }
          poseTimeline={
            rightSession ? poseTimelineBySession[rightSession.id] || EMPTY_POSE_TIMELINE : EMPTY_POSE_TIMELINE
          }
          trimRange={rightSession ? trimRangeBySession[rightSession.id] : undefined}
          currentTime={rightTime}
          onTimeChange={handleRightTimeChange}
          syncPinSec={rightPinSec}
          onSetSyncPin={setRightPinSec}
          playbackRate={playbackRate}
          isPlaying={isPlayingRight}
          onPlayingChange={setIsPlayingRight}
          overlays={overlays}
          onTelemetryChange={setRightTelemetry}
          onOpenInStudio={onOpenInStudio}
        />
      </div>

      {/* Live Biomechanical Delta Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Frame-by-Frame Joint Comparison
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Delta shows Clip A minus Clip B at the current scrub positions
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Biomechanical Metric</th>
                <th className="py-2.5 px-4 font-medium text-right">
                  Clip A ({leftSession?.title.slice(0, 26)}
                  {(leftSession?.title.length || 0) > 26 ? '…' : ''})
                </th>
                <th className="py-2.5 px-4 font-medium text-right">
                  Clip B ({rightSession?.title.slice(0, 26)}
                  {(rightSession?.title.length || 0) > 26 ? '…' : ''})
                </th>
                <th className="py-2.5 px-4 font-medium text-right">Delta (A − B)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {metricRows.map((row) => (
                <tr key={row.label} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 font-medium text-slate-800 dark:text-slate-200">
                    {row.label}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {row.aVal}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {row.bVal}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                    {row.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Coaching Cues Summary */}
        {leftSession && rightSession && (
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div className="p-4 space-y-1">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Clip A Focus · {leftSession.subType}
              </span>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {leftSession.primaryFocus}
              </p>
            </div>
            <div className="p-4 space-y-1">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Clip B Focus · {rightSession.subType}
              </span>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                {rightSession.primaryFocus}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
