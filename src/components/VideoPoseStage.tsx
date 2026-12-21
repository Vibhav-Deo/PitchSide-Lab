import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Circle,
  Compass,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer,
  Pause,
  Pin,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
} from 'lucide-react';
import { exportAnnotatedSnapshotPng } from '../lib/exportSnapshot';
import { detectPoseFromSource } from '../lib/poseTracker';
import {
  computeAngleDeg,
  computeFrontKneeAngle,
  computeHipShoulderSeparationDeg,
  deriveKinematicMetrics,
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
  TelestrationShape,
} from '../types/cricket';

type ToolMode = 'select' | 'line' | 'angle' | 'circle';

interface VideoPoseStageProps {
  session: AnalysisSession;
  videoUrl: string | null;
  extractedFrames?: ExtractedFrame[];
  poseTimeline?: PoseTimelineSample[];
  trimRange?: { startSec: number; endSec: number };
  activePhaseId: string | null;
  seekTrigger: { timestampSec: number; nonce: number } | null;
  onPhaseSelect: (phaseId: string, timestampSec: number) => void;
  onReplaceVideo: () => void;
}

export function VideoPoseStage({
  session,
  videoUrl,
  extractedFrames = [],
  poseTimeline = [],
  trimRange,
  activePhaseId,
  seekTrigger,
  onPhaseSelect,
  onReplaceVideo,
}: VideoPoseStageProps) {
  const stageRootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const playAttemptTimeRef = useRef<number | null>(null);
  const detectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDetectingRef = useRef(false);
  const lastDetectAtRef = useRef(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<0.25 | 0.5 | 1>(0.5);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(session.durationSec || 2.5);
  const [showPose, setShowPose] = useState(true);
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [shapes, setShapes] = useState<TelestrationShape[]>([]);
  const [draftPoints, setDraftPoints] = useState<PosePoint[]>([]);
  const [poseOverrides, setPoseOverrides] = useState<Record<string, PoseSkeleton>>({});
  const [draggingJoint, setDraggingJoint] = useState<JointKey | null>(null);
  const [stageSize, setStageSize] = useState({ width: 720, height: 405 });
  const [mediaSize, setMediaSize] = useState({ width: 0, height: 0 });
  const [liveDetectedPose, setLiveDetectedPose] = useState<{
    timeSec: number;
    pose: PoseSkeleton;
  } | null>(null);
  const [imageError, setImageError] = useState(false);
  const [videoDecodeFailed, setVideoDecodeFailed] = useState(false);
  const [markerTimeSec, setMarkerTimeSec] = useState<number | null>(null);
  const [isLoopingWindow, setIsLoopingWindow] = useState(false);
  const [showKneeBrace, setShowKneeBrace] = useState(true);
  const [showHeadTrail, setShowHeadTrail] = useState(true);
  const [showTorsoBars, setShowTorsoBars] = useState(true);
  const [isExportingSnapshot, setIsExportingSnapshot] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const windowStart = trimRange ? Math.max(0, trimRange.startSec) : 0;
  const windowEnd =
    trimRange && trimRange.endSec > windowStart + 0.2
      ? Math.min(duration, trimRange.endSec)
      : duration;

  const loopBounds = useMemo(() => {
    if (markerTimeSec === null) return null;
    const start = Math.max(windowStart, Number((markerTimeSec - 0.5).toFixed(2)));
    const end = Math.min(windowEnd, Number((markerTimeSec + 0.5).toFixed(2)));
    return end > start + 0.15 ? { start, end } : null;
  }, [markerTimeSec, windowStart, windowEnd]);

  const applyVideoSeek = useCallback(
    (v: HTMLVideoElement, rawTime: number) => {
      const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
      const minBound = trimRange ? Math.max(0, trimRange.startSec) : 0;
      const endBound =
        trimRange && trimRange.endSec > minBound + 0.2 ? Math.min(d, trimRange.endSec) : d;
      const maxTime = endBound > 0.1 ? Math.min(endBound, d - 0.05) : endBound;
      const clamped = Math.min(Math.max(minBound, maxTime), Math.max(minBound, rawTime));
      if (v.readyState >= 1) {
        v.currentTime = clamped;
        pendingSeekRef.current = null;
      } else {
        pendingSeekRef.current = rawTime;
      }
      setCurrentTime(clamped);
    },
    [duration, trimRange]
  );

  // Reset overrides and player state when session or video source changes
  useEffect(() => {
    setPoseOverrides({});
    setShapes([]);
    setDraftPoints([]);
    setIsPlaying(false);
    setIsLoopingWindow(false);
    const initialTime = session.phases[0]?.timestampSec ?? 0;
    const suggestedMarker = session.phases.find((p) =>
      /release|impact|contact/i.test(p.name)
    )?.timestampSec;
    setMarkerTimeSec(typeof suggestedMarker === 'number' ? suggestedMarker : null);
    setCurrentTime(initialTime);
    setDuration(session.durationSec || 2.5);
    setMediaSize({ width: 0, height: 0 });
    setLiveDetectedPose(null);
    setImageError(false);
    setVideoDecodeFailed(false);
    pendingSeekRef.current = initialTime;
  }, [session.id, session.durationSec, session.phases, videoUrl]);

  // Apply external phase seek triggers
  useEffect(() => {
    if (!seekTrigger) return;
    const t = seekTrigger.timestampSec;
    const v = videoRef.current;
    if (v && videoUrl && !videoDecodeFailed) {
      v.pause();
      setIsPlaying(false);
      applyVideoSeek(v, t);
    } else {
      setCurrentTime(t);
    }
  }, [seekTrigger, videoUrl, videoDecodeFailed, applyVideoSeek]);

  // Fallback slideshow playback when native <video> decoding is unavailable
  useEffect(() => {
    if (!isPlaying || (videoUrl && !videoDecodeFailed) || extractedFrames.length === 0) {
      return;
    }
    const scopedFrames =
      isLoopingWindow && loopBounds
        ? extractedFrames.filter(
            (f) => f.timestampSec >= loopBounds.start - 0.4 && f.timestampSec <= loopBounds.end + 0.4
          )
        : extractedFrames;
    const pool = scopedFrames.length > 0 ? scopedFrames : extractedFrames;
    const intervalMs = Math.max(250, Math.round(800 / playbackRate));
    const timer = window.setInterval(() => {
      setCurrentTime((prev) => {
        const currentIdx = pool.findIndex((f) => f.timestampSec >= prev - 0.05);
        const nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % pool.length;
        if (!isLoopingWindow && nextIdx === 0 && currentIdx === pool.length - 1) {
          setIsPlaying(false);
          return pool[0].timestampSec;
        }
        return pool[nextIdx].timestampSec;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, videoUrl, videoDecodeFailed, extractedFrames, playbackRate, isLoopingWindow, loopBounds]);

  // Precision RAF loop enforcement for native <video> release/impact slow-mo window
  useEffect(() => {
    if (!isPlaying || !isLoopingWindow || !loopBounds || !videoUrl || videoDecodeFailed) {
      return;
    }
    let rafId = 0;
    const checkLoop = () => {
      const v = videoRef.current;
      if (v && !v.paused) {
        if (v.currentTime >= loopBounds.end - 0.02 || v.currentTime < loopBounds.start - 0.1) {
          v.currentTime = loopBounds.start;
          setCurrentTime(loopBounds.start);
        }
      }
      rafId = window.requestAnimationFrame(checkLoop);
    };
    rafId = window.requestAnimationFrame(checkLoop);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, isLoopingWindow, loopBounds, videoUrl, videoDecodeFailed]);

  // Keep video playback rate synced
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, videoUrl]);

  // Observe container resize so canvas stays crisp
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

  // Detect real player pose directly from the current video frame
  const detectCurrentVideoFrame = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !videoUrl || videoDecodeFailed || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) {
      return;
    }
    if (isDetectingRef.current) return;
    isDetectingRef.current = true;
    lastDetectAtRef.current = performance.now();

    try {
      const maxW = 320;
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

  // Run smooth throttled live pose detection while the video plays
  useEffect(() => {
    if (!isPlaying || !videoUrl || videoDecodeFailed) return;
    let rafId = 0;
    const tick = () => {
      const now = performance.now();
      if (now - lastDetectAtRef.current >= 90 && !isDetectingRef.current) {
        void detectCurrentVideoFrame();
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, videoUrl, videoDecodeFailed, detectCurrentVideoFrame]);

  // Compute exact rendered video/image bounds inside the object-contain stage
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

  // Merge user-adjusted joint landmarks into phases
  const effectivePhases = useMemo(() => {
    return session.phases.map((p) => {
      const override = poseOverrides[p.id];
      return override ? { ...p, pose: { ...p.pose, ...override } } : p;
    });
  }, [session.phases, poseOverrides]);

  const activePhase = useMemo(() => {
    if (activePhaseId) {
      return effectivePhases.find((p) => p.id === activePhaseId) || effectivePhases[0];
    }
    return effectivePhases[0];
  }, [effectivePhases, activePhaseId]);

  const activeExtractedFrame = useMemo(() => {
    if (extractedFrames.length === 0) return null;
    let closest = extractedFrames[0];
    let minDiff = Math.abs(closest.timestampSec - currentTime);
    for (const frame of extractedFrames) {
      const diff = Math.abs(frame.timestampSec - currentTime);
      if (diff < minDiff) {
        minDiff = diff;
        closest = frame;
      }
    }
    return closest;
  }, [extractedFrames, currentTime]);

  const activePose = useMemo(() => {
    const freshLivePose =
      liveDetectedPose && Math.abs(liveDetectedPose.timeSec - currentTime) < 0.28
        ? liveDetectedPose.pose
        : undefined;
    const manualOverride = activePhase ? poseOverrides[activePhase.id] : undefined;
    if (manualOverride && activePhase && Math.abs(currentTime - activePhase.timestampSec) < 0.35) {
      return { ...(freshLivePose || activePhase.pose || {}), ...manualOverride };
    }
    if (videoUrl && !videoDecodeFailed && freshLivePose) {
      return freshLivePose;
    }
    if (poseTimeline.length > 0) {
      return interpolatePoseForTime(poseTimeline, currentTime) || freshLivePose || activePhase?.pose;
    }
    if (!videoUrl && extractedFrames.length === 0 && activePhase?.pose) {
      return activePhase.pose;
    }
    return interpolatePoseForTime(effectivePhases, currentTime) || activePhase?.pose;
  }, [
    activePhase,
    poseOverrides,
    currentTime,
    videoUrl,
    videoDecodeFailed,
    liveDetectedPose,
    poseTimeline,
    extractedFrames.length,
    effectivePhases,
  ]);

  const headTrajectory = useMemo(() => {
    const source = poseTimeline.length > 0 ? poseTimeline : effectivePhases;
    const raw = source
      .filter((item) => item.pose?.head)
      .map((item) => ({
        timestampSec: item.timestampSec,
        pt: item.pose!.head!,
      }))
      .sort((a, b) => a.timestampSec - b.timestampSec);

    if (!trimRange) return raw;
    const scoped = raw.filter(
      (s) => s.timestampSec >= windowStart - 0.1 && s.timestampSec <= windowEnd + 0.1
    );
    return scoped.length >= 2 ? scoped : raw;
  }, [poseTimeline, effectivePhases, trimRange, windowStart, windowEnd]);

  const frontKneeInfo = useMemo(
    () => computeFrontKneeAngle(activePose, session.handedness),
    [activePose, session.handedness]
  );

  const hipShoulderSepDeg = useMemo(
    () => computeHipShoulderSeparationDeg(activePose),
    [activePose]
  );

  const headDriftSummary = useMemo(() => {
    if (headTrajectory.length < 2 || !activePose?.head) return null;
    const origin = headTrajectory[0].pt;
    const dx = activePose.head.x - origin.x;
    const pct = Math.abs(dx / 10);
    const label =
      Math.abs(dx) < 8 ? 'Steady' : `${dx > 0 ? '→' : '←'} ${pct.toFixed(1)}%`;
    return { origin, dx, pct, label };
  }, [headTrajectory, activePose]);

  const liveMetrics = useMemo(() => {
    const base = deriveKinematicMetrics(activePose);
    if (frontKneeInfo) {
      base.unshift({
        label: 'Front Knee',
        value: `${frontKneeInfo.angleDeg}° (${frontKneeInfo.status})`,
      });
    }
    if (headDriftSummary) {
      base.push({ label: 'Head Drift', value: headDriftSummary.label });
    }
    return base;
  }, [activePose, frontKneeInfo, headDriftSummary]);

  // Render pose skeleton, cricket-specific overlays & telestration drawings onto canvas
  const drawOverlay = useCallback(() => {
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

    // 1. Pose skeleton overlay
    if (showPose && activePose) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Bone vectors
      for (const [j1, j2] of SKELETON_BONES) {
        const p1 = activePose[j1];
        const p2 = activePose[j2];
        if (!p1 || !p2) continue;
        const px1 = toPx(p1);
        const px2 = toPx(p2);

        ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(px1.x, px1.y);
        ctx.lineTo(px2.x, px2.y);
        ctx.stroke();

        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(px1.x, px1.y);
        ctx.lineTo(px2.x, px2.y);
        ctx.stroke();
      }

      // Joint nodes
      (Object.keys(JOINT_LABELS) as JointKey[]).forEach((jointKey) => {
        const pt = activePose[jointKey];
        if (!pt) return;
        const px = toPx(pt);
        ctx.beginPath();
        ctx.arc(px.x, px.y, jointKey === draggingJoint ? 7 : 5, 0, Math.PI * 2);
        ctx.fillStyle = jointKey === draggingJoint ? '#F59E0B' : '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#065F46';
        ctx.stroke();
      });

      // Highlight vertical head-to-hip alignment plumb line faintly
      if (activePose.head && activePose.leftAnkle) {
        const hPx = toPx(activePose.head);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(hPx.x, hPx.y);
        ctx.lineTo(hPx.x, contentRect.y + contentRect.height * 0.92);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }

    // 1b. Cricket-specific auto-overlays
    // A. Head-drift path trail & anchor plumb
    if (showHeadTrail && headTrajectory.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const originPx = toPx(headTrajectory[0].pt);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(originPx.x, Math.max(contentRect.y + 8, originPx.y - 22));
      ctx.lineTo(originPx.x, contentRect.y + contentRect.height * 0.9);
      ctx.stroke();
      ctx.restore();

      // Faint full-clip path
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      headTrajectory.forEach((sample, idx) => {
        const p = toPx(sample.pt);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.restore();

      // Active progressed trail up to currentTime
      const progressed = headTrajectory.filter((s) => s.timestampSec <= currentTime + 0.05);
      const activePts = progressed.map((s) => toPx(s.pt));
      if (activePose?.head) {
        activePts.push(toPx(activePose.head));
      }
      if (activePts.length >= 2) {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        activePts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();

        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 2.25;
        ctx.beginPath();
        activePts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();

        activePts.slice(0, -1).forEach((p) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 2.25, 0, Math.PI * 2);
          ctx.fillStyle = '#BAE6FD';
          ctx.fill();
        });
      }

      // Start head ring
      ctx.beginPath();
      ctx.arc(originPx.x, originPx.y, 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Horizontal drift span above head when head shifts laterally
      if (activePose?.head && headDriftSummary && Math.abs(headDriftSummary.dx) >= 8) {
        const curHeadPx = toPx(activePose.head);
        const barY = Math.max(contentRect.y + 14, curHeadPx.y - 18);
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(originPx.x, barY);
        ctx.lineTo(curHeadPx.x, barY);
        ctx.moveTo(originPx.x, barY - 4);
        ctx.lineTo(originPx.x, barY + 4);
        ctx.moveTo(curHeadPx.x, barY - 4);
        ctx.lineTo(curHeadPx.x, barY + 4);
        ctx.stroke();
      }

      ctx.restore();
    }

    // B. Shoulder-to-hip alignment & separation bars
    if (
      showTorsoBars &&
      activePose?.leftShoulder &&
      activePose?.rightShoulder &&
      activePose?.leftHip &&
      activePose?.rightHip
    ) {
      ctx.save();
      ctx.lineCap = 'round';

      const drawAxisBar = (a: PosePoint, b: PosePoint, color: string) => {
        const pa = toPx(a);
        const pb = toPx(b);
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const len = Math.hypot(dx, dy);
        if (len < 6) return;
        const ext = 0.22;
        const p1 = { x: pa.x - dx * ext, y: pa.y - dy * ext };
        const p2 = { x: pb.x + dx * ext, y: pb.y + dy * ext };

        ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();

        [p1, p2].forEach((end) => {
          ctx.beginPath();
          ctx.arc(end.x, end.y, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        });
      };

      drawAxisBar(activePose.leftShoulder, activePose.rightShoulder, '#38BDF8');
      drawAxisBar(activePose.leftHip, activePose.rightHip, '#F59E0B');

      const midShoulderPx = toPx({
        x: (activePose.leftShoulder.x + activePose.rightShoulder.x) / 2,
        y: (activePose.leftShoulder.y + activePose.rightShoulder.y) / 2,
      });
      const midHipPx = toPx({
        x: (activePose.leftHip.x + activePose.rightHip.x) / 2,
        y: (activePose.leftHip.y + activePose.rightHip.y) / 2,
      });
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(midShoulderPx.x, midShoulderPx.y);
      ctx.lineTo(midHipPx.x, midHipPx.y);
      ctx.stroke();

      ctx.restore();
    }

    // C. Front-knee brace angle arc & callout
    if (showKneeBrace && frontKneeInfo) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const hipPx = toPx(frontKneeInfo.hip);
      const kneePx = toPx(frontKneeInfo.knee);
      const anklePx = toPx(frontKneeInfo.ankle);

      const accentColor =
        frontKneeInfo.status === 'Braced'
          ? '#10B981'
          : frontKneeInfo.status === 'Flexed'
          ? '#F59E0B'
          : '#F43F5E';

      // Emphasized front-leg segments
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(hipPx.x, hipPx.y);
      ctx.lineTo(kneePx.x, kneePx.y);
      ctx.lineTo(anklePx.x, anklePx.y);
      ctx.stroke();

      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(hipPx.x, hipPx.y);
      ctx.lineTo(kneePx.x, kneePx.y);
      ctx.lineTo(anklePx.x, anklePx.y);
      ctx.stroke();

      // Shortest interior angle sector at front knee
      const a1 = Math.atan2(hipPx.y - kneePx.y, hipPx.x - kneePx.x);
      const a2 = Math.atan2(anklePx.y - kneePx.y, anklePx.x - kneePx.x);
      let delta = a2 - a1;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const radius = 22;

      ctx.beginPath();
      ctx.moveTo(kneePx.x, kneePx.y);
      ctx.arc(kneePx.x, kneePx.y, radius, a1, a1 + delta, delta < 0);
      ctx.closePath();
      ctx.fillStyle =
        frontKneeInfo.status === 'Braced'
          ? 'rgba(16, 185, 129, 0.22)'
          : frontKneeInfo.status === 'Flexed'
          ? 'rgba(245, 158, 11, 0.22)'
          : 'rgba(244, 63, 94, 0.22)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(kneePx.x, kneePx.y, radius, a1, a1 + delta, delta < 0);
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Clamped callout label beside front knee
      const label = `Front Knee ${frontKneeInfo.angleDeg}° · ${frontKneeInfo.status}`;
      ctx.font = '600 11px "JetBrains Mono", monospace';
      const tw = ctx.measureText(label).width;
      const boxW = tw + 14;
      const boxH = 22;
      const midAngle = a1 + delta / 2;
      const preferLeft = Math.cos(midAngle) > 0;
      const rawX = preferLeft ? kneePx.x - boxW - 14 : kneePx.x + 14;
      const rawY = kneePx.y - boxH / 2;
      const boxX = Math.min(
        Math.max(contentRect.x + 8, rawX),
        Math.max(contentRect.x + 8, contentRect.x + contentRect.width - boxW - 8)
      );
      const boxY = Math.min(
        Math.max(contentRect.y + 8, rawY),
        Math.max(contentRect.y + 8, contentRect.y + contentRect.height - boxH - 8)
      );

      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.25;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(label, boxX + 7, boxY + 15);

      ctx.restore();
    }

    // D. Compact top-right cricket overlay HUD for active head-drift & hip-shoulder values
    const hudParts: string[] = [];
    if (showHeadTrail && headDriftSummary) {
      hudParts.push(`Head Drift ${headDriftSummary.label}`);
    }
    if (showTorsoBars && hipShoulderSepDeg !== null) {
      hudParts.push(`Hip-Shoulder ${hipShoulderSepDeg}°`);
    }
    if (hudParts.length > 0 && contentRect.width >= 240) {
      ctx.save();
      const hudText = hudParts.join('  ·  ');
      ctx.font = '600 11px "JetBrains Mono", monospace';
      const tw = ctx.measureText(hudText).width;
      const boxW = tw + 16;
      const boxH = 24;
      const boxX = Math.max(contentRect.x + 8, contentRect.x + contentRect.width - boxW - 10);
      const boxY = contentRect.y + 10;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText(hudText, boxX + 8, boxY + 16);
      ctx.restore();
    }

    // 2. Telestration shapes
    const drawShape = (shape: TelestrationShape, isDraft = false) => {
      ctx.save();
      ctx.strokeStyle = shape.color;
      ctx.fillStyle = shape.color;
      ctx.lineWidth = 2.5;
      if (isDraft) ctx.setLineDash([5, 4]);

      if (shape.kind === 'line' && shape.points.length >= 2) {
        const p1 = toPx(shape.points[0]);
        const p2 = toPx(shape.points[1]);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      } else if (shape.kind === 'circle' && shape.points.length >= 2) {
        const c = toPx(shape.points[0]);
        const edge = toPx(shape.points[1]);
        const r = Math.hypot(edge.x - c.x, edge.y - c.y);
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (shape.kind === 'angle' && shape.points.length >= 2) {
        const pts = shape.points.map(toPx);
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[1].y);
        if (pts[2]) ctx.lineTo(pts[2].x, pts[2].y);
        ctx.stroke();

        pts.forEach((p) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
          ctx.fill();
        });

        if (shape.points.length === 3) {
          const deg = computeAngleDeg(shape.points[0], shape.points[1], shape.points[2]);
          const label = `${deg}°`;
          ctx.font = '600 12px "JetBrains Mono", monospace';
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(pts[1].x + 8, pts[1].y - 22, tw + 12, 20);
          ctx.fillStyle = '#FBBF24';
          ctx.fillText(label, pts[1].x + 14, pts[1].y - 8);
        }
      }
      ctx.restore();
    };

    shapes.forEach((s) => drawShape(s, false));

    if (draftPoints.length > 0 && toolMode !== 'select') {
      drawShape(
        {
          id: 'draft',
          kind: toolMode,
          points: draftPoints,
          color: toolMode === 'angle' ? '#FBBF24' : '#38BDF8',
        },
        true
      );
    }
  }, [
    stageSize,
    contentRect,
    showPose,
    activePose,
    draggingJoint,
    showHeadTrail,
    headTrajectory,
    currentTime,
    headDriftSummary,
    showTorsoBars,
    hipShoulderSepDeg,
    showKneeBrace,
    frontKneeInfo,
    shapes,
    draftPoints,
    toolMode,
  ]);

  useEffect(() => {
    drawOverlay();
  }, [drawOverlay]);

  const toNormalized = (e: React.PointerEvent<HTMLCanvasElement>): PosePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const cw = contentRect.width || rect.width;
    const ch = contentRect.height || rect.height;
    const x = Math.min(1000, Math.max(0, ((px - contentRect.x) / cw) * 1000));
    const y = Math.min(1000, Math.max(0, ((py - contentRect.y) / ch) * 1000));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toNormalized(e);

    if (toolMode === 'select') {
      if (!showPose || !activePose) return;
      let closestKey: JointKey | null = null;
      let closestDist = 36; // normalized threshold
      for (const key of Object.keys(activePose) as JointKey[]) {
        const j = activePose[key];
        if (!j) continue;
        const d = Math.hypot(j.x - pt.x, j.y - pt.y);
        if (d < closestDist) {
          closestDist = d;
          closestKey = key;
        }
      }
      if (closestKey) {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDraggingJoint(closestKey);
      }
      return;
    }

    if (toolMode === 'line' || toolMode === 'circle') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftPoints([pt, pt]);
    } else if (toolMode === 'angle') {
      const next = [...draftPoints, pt];
      if (next.length >= 3) {
        setShapes((prev) => [
          ...prev,
          { id: `angle_${Date.now()}`, kind: 'angle', points: next.slice(0, 3), color: '#FBBF24' },
        ]);
        setDraftPoints([]);
      } else {
        setDraftPoints(next);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toNormalized(e);
    if (draggingJoint && activePhase) {
      setPoseOverrides((prev) => ({
        ...prev,
        [activePhase.id]: {
          ...(prev[activePhase.id] || activePhase.pose || {}),
          [draggingJoint]: pt,
        },
      }));
      return;
    }
    if ((toolMode === 'line' || toolMode === 'circle') && draftPoints.length >= 1) {
      setDraftPoints([draftPoints[0], pt]);
    }
  };

  const handlePointerUp = () => {
    if (draggingJoint) {
      setDraggingJoint(null);
      return;
    }
    if ((toolMode === 'line' || toolMode === 'circle') && draftPoints.length === 2) {
      const dist = Math.hypot(
        draftPoints[1].x - draftPoints[0].x,
        draftPoints[1].y - draftPoints[0].y
      );
      if (dist > 15) {
        setShapes((prev) => [
          ...prev,
          {
            id: `${toolMode}_${Date.now()}`,
            kind: toolMode,
            points: draftPoints,
            color: toolMode === 'line' ? '#38BDF8' : '#F43F5E',
          },
        ]);
      }
      setDraftPoints([]);
    }
  };

  const togglePlay = async () => {
    if (videoUrl && !videoDecodeFailed) {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused || v.ended) {
        const activeStart = isLoopingWindow && loopBounds ? loopBounds.start : windowStart;
        const activeEnd = isLoopingWindow && loopBounds ? loopBounds.end : windowEnd;
        if (v.ended || v.currentTime < activeStart || v.currentTime >= activeEnd - 0.06) {
          v.currentTime = activeStart;
          setCurrentTime(activeStart);
        }
        v.playbackRate = playbackRate;
        playAttemptTimeRef.current = Date.now();
        try {
          await v.play();
        } catch {
          setIsPlaying(false);
          if (extractedFrames.length > 0) {
            setVideoDecodeFailed(true);
          }
        }
      } else {
        v.pause();
      }
      return;
    }

    if (extractedFrames.length > 0) {
      setIsPlaying((prev) => !prev);
    }
  };

  const handlePinMarker = () => {
    const pinned = Number(Math.min(windowEnd, Math.max(windowStart, currentTime)).toFixed(2));
    setMarkerTimeSec(pinned);
  };

  const handleToggleLoopWindow = async () => {
    const nextLoop = !isLoopingWindow;
    if (nextLoop) {
      const targetMarker =
        markerTimeSec !== null
          ? markerTimeSec
          : Number(Math.min(windowEnd, Math.max(windowStart, currentTime)).toFixed(2));
      if (markerTimeSec === null) {
        setMarkerTimeSec(targetMarker);
      }
      const nextStart = Math.max(windowStart, Number((targetMarker - 0.5).toFixed(2)));
      setPlaybackRate(0.25);
      setIsLoopingWindow(true);
      const v = videoRef.current;
      if (v && videoUrl && !videoDecodeFailed) {
        v.playbackRate = 0.25;
        v.currentTime = nextStart;
        setCurrentTime(nextStart);
        if (v.paused) {
          try {
            await v.play();
          } catch {
            setIsPlaying(false);
          }
        }
      } else if (extractedFrames.length > 0) {
        setCurrentTime(nextStart);
        setIsPlaying(true);
      }
    } else {
      setIsLoopingWindow(false);
    }
  };

  const stepFrame = (deltaFrames: number) => {
    const v = videoRef.current;
    const stepSec = deltaFrames * (1 / 30);
    if (v && videoUrl && !videoDecodeFailed) {
      v.pause();
      setIsPlaying(false);
      applyVideoSeek(v, v.currentTime + stepSec);
    } else if (extractedFrames.length > 0) {
      setIsPlaying(false);
      const idx = extractedFrames.findIndex((f) => f.timestampSec >= currentTime - 0.05);
      const baseIdx = idx === -1 ? 0 : idx;
      const nextIdx = Math.min(
        extractedFrames.length - 1,
        Math.max(0, baseIdx + (deltaFrames > 0 ? 1 : -1))
      );
      setCurrentTime(extractedFrames[nextIdx].timestampSec);
    } else if (session.phases.length > 0) {
      const idx = session.phases.findIndex((p) => p.id === activePhase?.id);
      const nextIdx = Math.min(
        session.phases.length - 1,
        Math.max(0, (idx === -1 ? 0 : idx) + (deltaFrames > 0 ? 1 : -1))
      );
      const target = session.phases[nextIdx];
      onPhaseSelect(target.id, target.timestampSec);
    }
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const t = Number(e.target.value);
    if (videoRef.current && videoUrl && !videoDecodeFailed) {
      videoRef.current.pause();
      setIsPlaying(false);
      applyVideoSeek(videoRef.current, t);
    } else {
      setIsPlaying(false);
      setCurrentTime(t);
    }
  };

  const previewImageSrc =
    activeExtractedFrame?.dataUrl || session.sampleImageUrl || session.thumbnailDataUrl;

  const handleExportSnapshot = async () => {
    if (isExportingSnapshot) return;
    setIsExportingSnapshot(true);
    try {
      await exportAnnotatedSnapshotPng({
        session,
        timestampSec: currentTime,
        overlayCanvas: canvasRef.current,
        videoEl: videoUrl && !videoDecodeFailed ? videoRef.current : null,
        fallbackImageSrc: previewImageSrc,
        extractedFrame: activeExtractedFrame,
        metrics: liveMetrics,
      });
    } finally {
      setIsExportingSnapshot(false);
    }
  };

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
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
    const el = stageRootRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
      } catch {
        // Iframe sandbox fallback: viewport theater fullscreen remains active
      }
    }
  };

  return (
    <div
      ref={stageRootRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-white dark:bg-slate-900 flex flex-col overflow-hidden'
          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col'
      }
    >
      {/* Stage Toolbar */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setToolMode('select');
              setDraftPoints([]);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              toolMode === 'select'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="Select or drag pose joint nodes"
          >
            <MousePointer className="w-3.5 h-3.5" />
            <span>Pose Nodes</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setToolMode('line');
              setDraftPoints([]);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              toolMode === 'line'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="Draw reference line"
          >
            <Minus className="w-3.5 h-3.5" />
            <span>Line</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setToolMode('angle');
              setDraftPoints([]);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              toolMode === 'angle'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="Click 3 points to measure joint angle"
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Angle</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setToolMode('circle');
              setDraftPoints([]);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              toolMode === 'circle'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
            title="Circle focus area"
          >
            <Circle className="w-3.5 h-3.5" />
            <span>Circle</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPose((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {showPose ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{showPose ? 'Hide Skeleton' : 'Show Skeleton'}</span>
          </button>
          {shapes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShapes([]);
                setDraftPoints([]);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
          {Object.keys(poseOverrides).length > 0 && (
            <button
              type="button"
              onClick={() => setPoseOverrides({})}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Nodes</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportSnapshot}
            disabled={isExportingSnapshot}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            title="Download annotated frame with skeleton, overlays, and live metrics as PNG"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{isExportingSnapshot ? 'Exporting...' : 'Export Frame'}</span>
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand video stage to fullscreen'}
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

      {/* Video / Reference Frame + Canvas Overlay */}
      <div
        ref={containerRef}
        className={`relative w-full bg-slate-950 select-none overflow-hidden ${
          isFullscreen ? 'flex-1 min-h-0' : 'aspect-video'
        }`}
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
              if (Number.isFinite(v.duration) && v.duration > 0) {
                setDuration(v.duration);
              }
              if (v.videoWidth > 0 && v.videoHeight > 0) {
                setMediaSize({ width: v.videoWidth, height: v.videoHeight });
              }
              if (pendingSeekRef.current !== null) {
                applyVideoSeek(v, pendingSeekRef.current);
              }
            }}
            onLoadedData={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth === 0 || v.videoHeight === 0) {
                setVideoDecodeFailed(true);
                return;
              }
              setMediaSize({ width: v.videoWidth, height: v.videoHeight });
              if (pendingSeekRef.current !== null) {
                applyVideoSeek(v, pendingSeekRef.current);
              }
              void detectCurrentVideoFrame();
            }}
            onSeeked={() => {
              void detectCurrentVideoFrame();
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              setCurrentTime(v.currentTime);
              if (isLoopingWindow && loopBounds) {
                if (v.currentTime >= loopBounds.end && !v.paused) {
                  v.currentTime = loopBounds.start;
                  setCurrentTime(loopBounds.start);
                }
              } else if (trimRange && v.currentTime >= windowEnd && !v.paused) {
                v.pause();
                setIsPlaying(false);
              }
            }}
            onPlay={() => setIsPlaying(true)}
            onPause={() => {
              setIsPlaying(false);
              void detectCurrentVideoFrame();
            }}
            onEnded={(e) => {
              const v = e.currentTarget;
              setIsPlaying(false);
              const elapsedMs = playAttemptTimeRef.current
                ? Date.now() - playAttemptTimeRef.current
                : Infinity;
              if ((v.videoWidth === 0 || elapsedMs < 250) && extractedFrames.length > 0) {
                setVideoDecodeFailed(true);
                setCurrentTime(extractedFrames[0].timestampSec);
              }
            }}
            onError={() => {
              setIsPlaying(false);
              if (extractedFrames.length > 0) {
                setVideoDecodeFailed(true);
              }
            }}
            className="w-full h-full object-contain"
          />
        ) : previewImageSrc && !imageError ? (
          <img
            src={previewImageSrc}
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
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 gap-2 p-6 text-center">
            <p className="text-sm font-medium text-slate-200">Local video clip not loaded</p>
            <p className="text-xs text-slate-400 max-w-sm">
              Raw video stays on your device for privacy. Re-attach the clip or upload a new clip to scrub frames.
            </p>
            <button
              type="button"
              onClick={onReplaceVideo}
              className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Video Clip</span>
            </button>
          </div>
        )}

        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={`absolute inset-0 w-full h-full ${
            toolMode === 'select' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
          }`}
        />

        {/* Subtle angle tool hint */}
        {toolMode === 'angle' && (
          <div className="absolute top-3 left-3 bg-slate-950/80 text-amber-300 text-xs px-2.5 py-1 rounded-md pointer-events-none">
            {draftPoints.length === 0 && 'Click point 1 of 3 to measure angle'}
            {draftPoints.length === 1 && 'Click vertex joint (point 2 of 3)'}
            {draftPoints.length === 2 && 'Click endpoint (point 3 of 3)'}
          </div>
        )}
      </div>

      {/* Transport & Timeline Controls */}
      <div
        className={`px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-3 shrink-0 ${
          isFullscreen ? 'max-h-[34vh] overflow-y-auto' : ''
        }`}
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <div className="relative flex-1 flex items-center">
              {loopBounds && windowEnd > windowStart && (
                <div
                  className="absolute h-1.5 rounded-full bg-emerald-500/35 pointer-events-none"
                  style={{
                    left: `${((loopBounds.start - windowStart) / (windowEnd - windowStart)) * 100}%`,
                    width: `${Math.max(2, ((loopBounds.end - loopBounds.start) / (windowEnd - windowStart)) * 100)}%`,
                  }}
                />
              )}
              {markerTimeSec !== null && windowEnd > windowStart && (
                <div
                  className="absolute w-0.5 h-3.5 bg-amber-500 pointer-events-none"
                  style={{
                    left: `${Math.min(100, Math.max(0, ((markerTimeSec - windowStart) / (windowEnd - windowStart)) * 100))}%`,
                  }}
                />
              )}
              <input
                type="range"
                min={windowStart}
                max={Math.max(windowStart + 0.5, windowEnd)}
                step={0.01}
                value={Math.min(Math.max(windowStart, currentTime), windowEnd)}
                onChange={handleScrub}
                aria-label="Video frame timeline"
                className="relative z-10 w-full accent-emerald-700 cursor-pointer"
              />
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
              {currentTime.toFixed(2)}s / {windowEnd.toFixed(2)}s
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => stepFrame(-1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              title="Step back 1 frame"
            >
              <SkipBack className="w-3.5 h-3.5" />
              <span>-1f</span>
            </button>

            <button
              type="button"
              onClick={togglePlay}
              disabled={(!videoUrl || videoDecodeFailed) && extractedFrames.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={() => stepFrame(1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              title="Step forward 1 frame"
            >
              <span>+1f</span>
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
            {([0.25, 0.5, 1] as const).map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`px-2.5 py-1 text-xs font-mono tabular-nums font-medium rounded-md transition-colors ${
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
            onClick={onReplaceVideo}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Analyze New Clip</span>
          </button>
        </div>

        {/* Release / Impact Pin & Slow-Mo Loop Bar */}
        {(videoUrl || extractedFrames.length > 0) && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePinMarker}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                title="Pin current frame as release or impact moment"
              >
                <Pin className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>
                  {session.discipline === 'bowling' ? 'Pin Release Frame' : 'Pin Impact Frame'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleToggleLoopWindow}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  isLoopingWindow
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
                title="Loop 1 second around the pinned frame at 0.25x slow motion"
              >
                <Repeat className="w-3.5 h-3.5" />
                <span>{isLoopingWindow ? 'Looping ±0.5s' : '0.25x Loop ±0.5s'}</span>
              </button>
            </div>

            {markerTimeSec !== null && (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={() => {
                    const v = videoRef.current;
                    if (v && videoUrl && !videoDecodeFailed) {
                      v.pause();
                      setIsPlaying(false);
                      applyVideoSeek(v, markerTimeSec);
                    } else {
                      setIsPlaying(false);
                      setCurrentTime(markerTimeSec);
                    }
                  }}
                  className="font-mono tabular-nums text-amber-700 dark:text-amber-400 hover:underline font-medium"
                >
                  {session.discipline === 'bowling' ? 'Release' : 'Impact'} @{' '}
                  {markerTimeSec.toFixed(2)}s
                </button>
                {loopBounds && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Window {loopBounds.start.toFixed(2)}s–{loopBounds.end.toFixed(2)}s
                    </span>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsLoopingWindow(false);
                    setMarkerTimeSec(null);
                  }}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 ml-1"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        )}

        {/* Cricket-Specific Auto-Overlays Toggle Bar */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Auto-Overlays
            </span>
            <button
              type="button"
              onClick={() => setShowKneeBrace((v) => !v)}
              aria-pressed={showKneeBrace}
              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                showKneeBrace
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-600/40 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
              title="Highlight front-leg knee brace angle and stability callout"
            >
              Front Knee Brace
            </button>
            <button
              type="button"
              onClick={() => setShowHeadTrail((v) => !v)}
              aria-pressed={showHeadTrail}
              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                showHeadTrail
                  ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-600/40 text-sky-800 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
              title="Trace head movement trajectory and lateral drift from setup"
            >
              Head-Drift Trail
            </button>
            <button
              type="button"
              onClick={() => setShowTorsoBars((v) => !v)}
              aria-pressed={showTorsoBars}
              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                showTorsoBars
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-600/40 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
              title="Compare shoulder and hip alignment bars for counter-rotation"
            >
              Hip-Shoulder Bars
            </button>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {session.handedness === 'left' ? 'Left-handed front leg (R)' : 'Right-handed front leg (L)'}
          </span>
        </div>

        {/* Extracted Keyframe Filmstrip */}
        {extractedFrames.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Analyzed Key Frames
              </span>
              {videoDecodeFailed && (
                <span className="text-xs text-amber-700 dark:text-amber-400">
                  Browser video codec playback unavailable — stepping through extracted frames
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {extractedFrames.map((frame, i) => {
                const isSelected = activeExtractedFrame?.timestampSec === frame.timestampSec;
                return (
                  <button
                    key={`${frame.timestampSec}_${i}`}
                    type="button"
                    onClick={() => {
                      const v = videoRef.current;
                      if (v && videoUrl && !videoDecodeFailed) {
                        v.pause();
                        setIsPlaying(false);
                        applyVideoSeek(v, frame.timestampSec);
                      } else {
                        setIsPlaying(false);
                        setCurrentTime(frame.timestampSec);
                      }
                    }}
                    className={`relative rounded-md overflow-hidden border text-left transition-colors ${
                      isSelected
                        ? 'border-emerald-600 ring-2 ring-emerald-600/30'
                        : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                    }`}
                  >
                    <img
                      src={frame.dataUrl}
                      alt={`Frame ${i + 1}`}
                      className="w-full aspect-video object-cover bg-slate-950"
                    />
                    <span className="block px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800">
                      {frame.timestampSec.toFixed(2)}s
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Live Kinematic Telemetry Bar */}
        {liveMetrics.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-6 gap-y-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Live Joint Readout (drag white nodes to calibrate)
            </span>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              {liveMetrics.map((m) => (
                <div key={m.label} className="flex items-baseline gap-1.5">
                  <span className="text-xs text-slate-500 dark:text-slate-400">{m.label}</span>
                  <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {m.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
