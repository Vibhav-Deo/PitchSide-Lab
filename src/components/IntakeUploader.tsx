import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Film,
  Loader2,
  Pause,
  Play,
  PlayCircle,
  RotateCcw,
  Scissors,
  Upload,
} from 'lucide-react';
import {
  BATTING_SUBTYPES,
  BOWLING_SUBTYPES,
  HERO_BANNER_IMAGE,
  SAMPLE_SESSIONS,
} from '../data/samplesAndDrills';
import { findNearestPose } from '../lib/poseTracker';
import {
  deriveKinematicMetrics,
  extractVideoKeyframes,
  imageUrlToFrameDataUrl,
  type ExtractedFrame,
} from '../lib/videoFrames';
import { FREE_MONTHLY_ANALYSIS_LIMIT } from '../data/coachesCatalog';
import type {
  AnalysisSession,
  CameraAngle,
  Discipline,
  Handedness,
  PlanTier,
  PoseTimelineSample,
  TechniquePhase,
} from '../types/cricket';

interface IntakeUploaderProps {
  onAnalysisComplete: (
    result: Omit<AnalysisSession, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
    videoObjectUrl: string | null,
    extractedFrames?: ExtractedFrame[],
    poseTimeline?: PoseTimelineSample[],
    trimRange?: { startSec: number; endSec: number }
  ) => Promise<void> | void;
  onLoadSample: (sample: AnalysisSession) => void;
  planTier?: PlanTier;
  monthlyUsed?: number;
  monthlyLimit?: number;
  onOpenPricing?: () => void;
}

export function IntakeUploader({
  onAnalysisComplete,
  onLoadSample,
  planTier = 'free',
  monthlyUsed = 0,
  monthlyLimit = FREE_MONTHLY_ANALYSIS_LIMIT,
  onOpenPricing,
}: IntakeUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  const [discipline, setDiscipline] = useState<Discipline>('batting');
  const [subType, setSubType] = useState<string>(BATTING_SUBTYPES[0]);
  const [handedness, setHandedness] = useState<Handedness>('right');
  const [cameraAngle, setCameraAngle] = useState<CameraAngle>('side_on');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDuration, setPreviewDuration] = useState(0);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(0);
  const [previewTimeSec, setPreviewTimeSec] = useState(0);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [progressStep, setProgressStep] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [heroImgError, setHeroImgError] = useState(false);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      setPreviewDuration(0);
      setTrimStartSec(0);
      setTrimEndSec(0);
      setPreviewTimeSec(0);
      setIsPreviewPlaying(false);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    setPreviewDuration(0);
    setTrimStartSec(0);
    setTrimEndSec(0);
    setPreviewTimeSec(0);
    setIsPreviewPlaying(false);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  const subTypeOptions = discipline === 'batting' ? BATTING_SUBTYPES : BOWLING_SUBTYPES;

  const handleDisciplineChange = (next: Discipline) => {
    setDiscipline(next);
    setSubType(next === 'batting' ? BATTING_SUBTYPES[0] : BOWLING_SUBTYPES[0]);
    if (next === 'batting' && cameraAngle === 'front_view') {
      setCameraAngle('side_on');
    }
  };

  const acceptFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setErrorMsg('Please select a video file (.mp4, .mov, or .webm).');
      return;
    }
    setErrorMsg(null);
    setSelectedFile(file);
  };

  const togglePreviewPlay = async () => {
    const v = previewVideoRef.current;
    if (!v || !previewUrl || previewDuration <= 0) return;
    if (v.paused || v.ended) {
      const endBound = trimEndSec > trimStartSec ? trimEndSec : previewDuration;
      if (v.currentTime < trimStartSec || v.currentTime >= endBound - 0.08) {
        v.currentTime = trimStartSec;
      }
      try {
        await v.play();
      } catch {
        setIsPreviewPlaying(false);
      }
    } else {
      v.pause();
    }
  };

  const isQuotaReached = planTier !== 'player_pro' && monthlyUsed >= monthlyLimit;
  const remainingAnalyses = Math.max(0, monthlyLimit - monthlyUsed);

  const runVideoAnalysis = async () => {
    if (isQuotaReached) {
      onOpenPricing?.();
      return;
    }
    if (!selectedFile) {
      setErrorMsg('Select or drop a cricket video clip first.');
      return;
    }

    if (previewVideoRef.current && !previewVideoRef.current.paused) {
      previewVideoRef.current.pause();
    }

    const activeTrim =
      previewDuration > 0 && trimEndSec > trimStartSec + 0.2
        ? { startSec: trimStartSec, endSec: trimEndSec }
        : undefined;

    setErrorMsg(null);
    setProgressStep('Extracting key frames & tracking player posture...');

    try {
      const {
        frames,
        poseTimeline,
        contactSheetDataUrl,
        durationSec,
        trimStartSec: effectiveStart,
        trimEndSec: effectiveEnd,
        thumbnailDataUrl,
      } = await extractVideoKeyframes(selectedFile, 6, activeTrim);
      setProgressStep('Analyzing biomechanics and joint alignment with AI...');

      const measuredFrameMetrics = frames.map((f) => {
        const pose = findNearestPose(poseTimeline, f.timestampSec);
        return {
          timestampSec: f.timestampSec,
          metrics: deriveKinematicMetrics(pose),
        };
      });

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 105000);

      let response: Response;
      try {
        response = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            discipline,
            subType,
            handedness,
            cameraAngle,
            durationSec,
            trimStartSec: effectiveStart,
            trimEndSec: effectiveEnd,
            contactSheetDataUrl,
            frameTimestamps: frames.map((f) => f.timestampSec),
            measuredFrameMetrics,
            hasClientPoseTracking: poseTimeline.length > 0,
          }),
        });
      } finally {
        window.clearTimeout(timeoutId);
      }

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || 'Technique analysis request failed.');
      }

      const rawPhases: TechniquePhase[] = Array.isArray(payload.phases) ? payload.phases : [];
      const groundedPhases: TechniquePhase[] = rawPhases.map((phase) => {
        const trackedPose = findNearestPose(poseTimeline, phase.timestampSec);
        return trackedPose ? { ...phase, pose: trackedPose } : phase;
      });

      const objectUrl = URL.createObjectURL(selectedFile);
      await onAnalysisComplete(
        {
          title: payload.title || `${subType} Analysis`,
          discipline,
          subType,
          handedness,
          cameraAngle,
          durationSec,
          summaryHeadline: payload.summaryHeadline,
          strengthNote: payload.strengthNote,
          primaryFocus: payload.primaryFocus,
          phases: groundedPhases,
          faults: payload.faults || [],
          drills: payload.drills || [],
          thumbnailDataUrl,
        },
        objectUrl,
        frames,
        poseTimeline,
        { startSec: effectiveStart, endSec: effectiveEnd }
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Analysis timed out due to heavy AI demand. Please wait a few seconds and try again.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to analyze video.');
      }
    } finally {
      setProgressStep(null);
    }
  };

  const runLiveSampleAiTest = async (sample: AnalysisSession) => {
    if (!sample.sampleImageUrl) return;
    setErrorMsg(null);
    setProgressStep(`Running live AI diagnostic on ${sample.subType}...`);
    try {
      const dataUrl = await imageUrlToFrameDataUrl(sample.sampleImageUrl);
      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          discipline: sample.discipline,
          subType: sample.subType,
          handedness: sample.handedness,
          cameraAngle: sample.cameraAngle,
          durationSec: sample.durationSec,
          frames: [{ timestampSec: 1.4, dataUrl }],
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || 'Sample AI analysis failed.');
      }
      await onAnalysisComplete(
        {
          title: payload.title || sample.title,
          discipline: sample.discipline,
          subType: sample.subType,
          handedness: sample.handedness,
          cameraAngle: sample.cameraAngle,
          durationSec: sample.durationSec,
          summaryHeadline: payload.summaryHeadline,
          strengthNote: payload.strengthNote,
          primaryFocus: payload.primaryFocus,
          phases: payload.phases || sample.phases,
          faults: payload.faults || sample.faults,
          drills: payload.drills || sample.drills,
          sampleImageUrl: sample.sampleImageUrl,
        },
        null
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Live sample check failed.');
    } finally {
      setProgressStep(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 min-h-[220px] flex items-end">
        {!heroImgError ? (
          <img
            src={HERO_BANNER_IMAGE}
            alt="Outdoor cricket net practice pitch with stumps and red leather ball"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgError(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-slate-950/20" />
        <div className="relative z-10 p-6 md:p-8 max-w-3xl space-y-2">
          <p className="text-xs font-medium text-emerald-300 tracking-wide">
            Self-Coached Biomechanics Lab · Batting & Bowling
          </p>
          <h1 className="text-2xl md:text-3xl font-bold text-white tracking-tight text-balance">
            Upload your net clip for frame-by-frame technique diagnostics
          </h1>
          <p className="text-sm text-slate-200 leading-relaxed max-w-2xl">
            No bat sensors or multi-camera rigs required. Drop a smartphone video from side-on or behind the stumps to inspect joint angles, pinpoint root mechanical faults, and get a targeted drill plan.
          </p>
        </div>
      </div>

      {/* Main Intake Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Configuration & Upload Form */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 flex flex-col justify-between">
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  1. Session Setup & Video Upload
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  3–30 second clips in MP4, MOV, or WebM work best. Raw video stays local in your browser.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => handleDisciplineChange('batting')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    discipline === 'batting'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Batting
                </button>
                <button
                  type="button"
                  onClick={() => handleDisciplineChange('bowling')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    discipline === 'bowling'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Bowling
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  {discipline === 'batting' ? 'Shot Focus' : 'Bowling Style'}
                </span>
                <select
                  value={subType}
                  onChange={(e) => setSubType(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  {subTypeOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Handedness
                </span>
                <select
                  value={handedness}
                  onChange={(e) => setHandedness(e.target.value as Handedness)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  <option value="right">Right-handed</option>
                  <option value="left">Left-handed</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Camera Angle
                </span>
                <select
                  value={cameraAngle}
                  onChange={(e) => setCameraAngle(e.target.value as CameraAngle)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  <option value="side_on">Side-on view</option>
                  <option value="behind_stumps">Behind stumps</option>
                  {discipline === 'bowling' && (
                    <option value="front_view">Front view (batter&apos;s end)</option>
                  )}
                </select>
              </label>
            </div>

            {/* Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                acceptFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
              }}
              className={`border-2 border-dashed rounded-xl ${
                selectedFile ? 'p-4' : 'p-6'
              } text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/20'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-slate-50/50 dark:bg-slate-950/50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => acceptFile(e.target.files?.[0])}
              />
              <div className="flex flex-col items-center gap-2">
                <div className="w-10 h-10 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-emerald-700 dark:text-emerald-400">
                  {selectedFile ? <Film className="w-5 h-5" /> : <Upload className="w-5 h-5" />}
                </div>
                {selectedFile ? (
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB · Click to change clip
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      Drop your batting or bowling clip here, or browse
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Works with phone net videos filmed from side-on, front view, or behind the stumps
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Clip Preview & Trim Window */}
            {selectedFile && previewUrl && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-950">
                <div className="bg-slate-950 relative">
                  <video
                    key={previewUrl}
                    ref={previewVideoRef}
                    src={previewUrl}
                    preload="auto"
                    playsInline
                    muted
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      if (Number.isFinite(v.duration) && v.duration > 0) {
                        const d = Number(v.duration.toFixed(2));
                        setPreviewDuration(d);
                        setTrimStartSec(0);
                        setTrimEndSec(d);
                        setPreviewTimeSec(0);
                      }
                    }}
                    onLoadedData={(e) => {
                      const v = e.currentTarget;
                      if (v.videoWidth === 0 || v.videoHeight === 0) {
                        setErrorMsg(
                          'Your browser cannot decode this video codec (such as iPhone HEVC/H.265 .mov). Please convert it to standard MP4 (H.264) or WebM.'
                        );
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      setPreviewTimeSec(v.currentTime);
                      if (trimEndSec > trimStartSec && v.currentTime >= trimEndSec && !v.paused) {
                        v.pause();
                        setIsPreviewPlaying(false);
                      }
                    }}
                    onPlay={() => setIsPreviewPlaying(true)}
                    onPause={() => setIsPreviewPlaying(false)}
                    onEnded={() => setIsPreviewPlaying(false)}
                    className="w-full max-h-[210px] object-contain mx-auto"
                  />
                </div>

                {previewDuration > 0 && (
                  <div className="p-3.5 space-y-3 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <Scissors className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          Trim Action Window
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                          {(trimEndSec - trimStartSec).toFixed(2)}s selected
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {previewTimeSec.toFixed(2)}s
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={togglePreviewPlay}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          {isPreviewPlaying ? (
                            <Pause className="w-3 h-3" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          <span>{isPreviewPlaying ? 'Pause' : 'Preview Window'}</span>
                        </button>
                        {(trimStartSec > 0.05 || trimEndSec < previewDuration - 0.1) && (
                          <button
                            type="button"
                            onClick={() => {
                              setTrimStartSec(0);
                              setTrimEndSec(previewDuration);
                              if (previewVideoRef.current) {
                                previewVideoRef.current.pause();
                                previewVideoRef.current.currentTime = 0;
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-400">Start Frame</span>
                          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                            {trimStartSec.toFixed(2)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0.1, Number((trimEndSec - 0.4).toFixed(2)))}
                          step={0.05}
                          value={trimStartSec}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setTrimStartSec(val);
                            if (previewVideoRef.current) {
                              previewVideoRef.current.pause();
                              previewVideoRef.current.currentTime = val;
                              setPreviewTimeSec(val);
                            }
                          }}
                          className="w-full accent-emerald-700 cursor-pointer"
                        />
                      </label>

                      <label className="block space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-400">End Frame</span>
                          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                            {trimEndSec.toFixed(2)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={Math.min(previewDuration, Number((trimStartSec + 0.4).toFixed(2)))}
                          max={previewDuration}
                          step={0.05}
                          value={trimEndSec}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setTrimEndSec(val);
                            if (previewVideoRef.current) {
                              previewVideoRef.current.pause();
                              previewVideoRef.current.currentTime = Math.max(0, val - 0.05);
                              setPreviewTimeSec(val);
                            }
                          }}
                          className="w-full accent-emerald-700 cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          <div className="pt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800/80">
            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-0.5">
              <p>{progressStep || 'Ready for biomechanical analysis'}</p>
              <p className="tabular-nums">
                {planTier === 'player_pro'
                  ? 'Player Pro · Unlimited monthly analyses'
                  : `Club Free · ${remainingAnalyses} of ${monthlyLimit} analyses remaining this month`}
                {planTier !== 'player_pro' && onOpenPricing && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      onClick={onOpenPricing}
                      className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      Upgrade to Pro
                    </button>
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              disabled={(!selectedFile && !isQuotaReached) || Boolean(progressStep)}
              onClick={runVideoAnalysis}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {progressStep && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {progressStep
                  ? 'Analyzing...'
                  : isQuotaReached
                  ? 'Upgrade for Unlimited Analyses'
                  : 'Run Technique Analysis'}
              </span>
            </button>
          </div>
        </div>

        {/* Built-in Reference Samples */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              2. Explore Sample Diagnostics
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Inspect pose skeleton tracking, angle protractors, and AI drill cards immediately using our reference net captures.
            </p>
          </div>

          <div className="space-y-4">
            {SAMPLE_SESSIONS.map((sample) => (
              <div
                key={sample.id}
                className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col sm:flex-row"
              >
                <div className="sm:w-36 aspect-video sm:aspect-auto bg-slate-950 shrink-0">
                  {sample.sampleImageUrl && (
                    <img
                      src={sample.sampleImageUrl}
                      alt={sample.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <span className="capitalize">{sample.discipline}</span>
                      <span aria-hidden="true">·</span>
                      <span>{sample.cameraAngle === 'side_on' ? 'Side-On' : 'Behind Stumps'}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {sample.subType}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onLoadSample(sample)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 rounded-md transition-colors whitespace-nowrap shrink-0"
                    >
                      <PlayCircle className="w-3.5 h-3.5" />
                      <span>Open Workbench</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(progressStep)}
                      onClick={() => runLiveSampleAiTest(sample)}
                      className="px-2.5 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      Run Live AI Check
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
