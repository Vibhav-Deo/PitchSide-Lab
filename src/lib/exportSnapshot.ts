import type { ExtractedFrame } from './videoFrames';
import type { AnalysisSession } from '../types/cricket';

function slugifyFilename(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'pitchside-session'
  );
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0 || !words[0]) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function triggerCanvasDownload(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not encode PNG snapshot.'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      resolve();
    }, 'image/png');
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed loading frame image for export.'));
    img.src = src;
  });
}

export interface SnapshotExportOptions {
  session: AnalysisSession;
  timestampSec: number;
  overlayCanvas: HTMLCanvasElement | null;
  videoEl: HTMLVideoElement | null;
  fallbackImageSrc?: string;
  extractedFrame?: ExtractedFrame | null;
  metrics: Array<{ label: string; value: string }>;
}

export async function exportAnnotatedSnapshotPng({
  session,
  timestampSec,
  overlayCanvas,
  videoEl,
  fallbackImageSrc,
  extractedFrame,
  metrics,
}: SnapshotExportOptions): Promise<void> {
  const frameW = 1280;
  const frameH = 720;
  const footerH = 156;

  const out = document.createElement('canvas');
  out.width = frameW;
  out.height = frameH + footerH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas export is unavailable in this browser.');

  // 1. Background stage
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, frameW, frameH);

  let drewMedia = false;

  // Draw active <video> frame with object-contain geometry
  if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const mediaAspect = vw / vh;
    const stageAspect = frameW / frameH;
    let dx = 0;
    let dy = 0;
    let dw = frameW;
    let dh = frameH;
    if (mediaAspect > stageAspect) {
      dh = frameW / mediaAspect;
      dy = (frameH - dh) / 2;
    } else {
      dw = frameH * mediaAspect;
      dx = (frameW - dw) / 2;
    }
    ctx.drawImage(videoEl, dx, dy, dw, dh);
    drewMedia = true;
  } else {
    const src = extractedFrame?.dataUrl || fallbackImageSrc;
    if (src) {
      try {
        const img = await loadImageElement(src);
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          const mediaAspect = img.naturalWidth / img.naturalHeight;
          const stageAspect = frameW / frameH;
          let dx = 0;
          let dy = 0;
          let dw = frameW;
          let dh = frameH;
          if (mediaAspect > stageAspect) {
            dh = frameW / mediaAspect;
            dy = (frameH - dh) / 2;
          } else {
            dw = frameH * mediaAspect;
            dx = (frameW - dw) / 2;
          }
          ctx.drawImage(img, dx, dy, dw, dh);
          drewMedia = true;
        }
      } catch {
        // Continue with overlay-only export if image CORS blocks canvas tainting
      }
    }
  }

  if (!drewMedia) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 18px sans-serif';
    ctx.fillText('Frame media unavailable — exported biomechanical overlay', 40, frameH / 2);
  }

  // 2. Composite live pose + cricket overlays + telestration canvas
  if (overlayCanvas && overlayCanvas.width > 0 && overlayCanvas.height > 0) {
    ctx.drawImage(overlayCanvas, 0, 0, frameW, frameH);
  }

  // 3. Footer telemetry & coaching summary card
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, frameH, frameW, footerH);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, frameH, frameW, 2);

  // Left: Brand + session title + metadata
  ctx.fillStyle = '#34D399';
  ctx.font = '700 13px sans-serif';
  ctx.fillText('PITCHSIDE LAB', 32, frameH + 30);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '600 19px sans-serif';
  const titleText =
    session.title.length > 52 ? `${session.title.slice(0, 51)}…` : session.title;
  ctx.fillText(titleText, 32, frameH + 58);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 13px sans-serif';
  const metaLine = `${session.discipline === 'batting' ? 'Batting' : 'Bowling'} · ${session.subType} · ${
    session.handedness === 'left' ? 'Left-handed' : 'Right-handed'
  } · Frame ${timestampSec.toFixed(2)}s`;
  ctx.fillText(metaLine, 32, frameH + 82);

  // Bottom priority focus line
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 13px sans-serif';
  const focusLines = wrapTextLines(ctx, `Focus: ${session.primaryFocus}`, frameW - 64);
  focusLines.slice(0, 2).forEach((line, idx) => {
    ctx.fillText(line, 32, frameH + 112 + idx * 18);
  });

  // Right: Live kinematic metrics strip
  const topMetrics = metrics.slice(0, 4);
  if (topMetrics.length > 0) {
    const colW = 148;
    const startX = frameW - 32 - topMetrics.length * colW;
    topMetrics.forEach((m, idx) => {
      const mx = startX + idx * colW;
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 11px sans-serif';
      ctx.fillText(m.label, mx, frameH + 34);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 17px monospace';
      ctx.fillText(m.value, mx, frameH + 58);
    });
  }

  const filename = `${slugifyFilename(session.title)}-${timestampSec.toFixed(2)}s.png`;
  await triggerCanvasDownload(out, filename);
}

export async function exportDrillCardPng(session: AnalysisSession): Promise<void> {
  const width = 1040;
  const padX = 48;
  const innerW = width - padX * 2;

  // Measure height dynamically using a scratch canvas
  const scratch = document.createElement('canvas');
  const sCtx = scratch.getContext('2d');
  if (!sCtx) throw new Error('Canvas export is unavailable in this browser.');

  sCtx.font = '400 15px sans-serif';
  const strengthLines = wrapTextLines(sCtx, session.strengthNote, innerW / 2 - 36);
  const focusLines = wrapTextLines(sCtx, session.primaryFocus, innerW / 2 - 36);
  const summaryBoxH = Math.max(strengthLines.length, focusLines.length) * 22 + 58;

  let drillsH = 0;
  const drillLayouts = session.drills.map((drill) => {
    sCtx.font = '400 14px sans-serif';
    const stepLines = drill.steps.flatMap((step, idx) =>
      wrapTextLines(sCtx, `${idx + 1}. ${step}`, innerW - 48)
    );
    const blockH = 82 + stepLines.length * 21 + 36;
    drillsH += blockH + 16;
    return { drill, stepLines, blockH };
  });

  let faultsH = 0;
  const faultLayouts = session.faults.slice(0, 3).map((fault) => {
    sCtx.font = '400 14px sans-serif';
    const impactLines = wrapTextLines(sCtx, `${fault.phaseName} — ${fault.impact}`, innerW - 36);
    const blockH = 40 + impactLines.length * 20;
    faultsH += blockH + 12;
    return { fault, impactLines, blockH };
  });

  const headerH = 148;
  const faultsSectionH = faultLayouts.length > 0 ? 44 + faultsH : 0;
  const drillsSectionH = drillLayouts.length > 0 ? 44 + drillsH : 60;
  const footerH = 56;
  const totalH = headerH + summaryBoxH + 28 + faultsSectionH + drillsSectionH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas export is unavailable.');

  // Crisp light background for outdoor/net readability
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, totalH);

  // Header band
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, width, headerH);

  ctx.fillStyle = '#34D399';
  ctx.font = '700 13px sans-serif';
  ctx.fillText('PITCHSIDE LAB · NEXT-NET DRILL CARD', padX, 38);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 24px sans-serif';
  const titleText =
    session.title.length > 60 ? `${session.title.slice(0, 59)}…` : session.title;
  ctx.fillText(titleText, padX, 74);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14px sans-serif';
  const metaText = `${session.discipline === 'batting' ? 'Batting' : 'Bowling'} · ${
    session.subType
  } · ${session.handedness === 'left' ? 'Left-handed' : 'Right-handed'} · ${new Date(
    session.createdAt
  ).toLocaleDateString()}`;
  ctx.fillText(metaText, padX, 104);

  let y = headerH + 28;

  // Working Well + Next-Net Priority boxes
  const halfW = (innerW - 20) / 2;
  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;

  ctx.fillRect(padX, y, halfW, summaryBoxH);
  ctx.strokeRect(padX, y, halfW, summaryBoxH);
  ctx.fillStyle = '#047857';
  ctx.font = '700 13px sans-serif';
  ctx.fillText('WORKING WELL', padX + 18, y + 28);
  ctx.fillStyle = '#334155';
  ctx.font = '400 15px sans-serif';
  strengthLines.forEach((line, i) => ctx.fillText(line, padX + 18, y + 54 + i * 22));

  const rightX = padX + halfW + 20;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(rightX, y, halfW, summaryBoxH);
  ctx.strokeRect(rightX, y, halfW, summaryBoxH);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 13px sans-serif';
  ctx.fillText('NEXT-NET PRIORITY', rightX + 18, y + 28);
  ctx.fillStyle = '#334155';
  ctx.font = '400 15px sans-serif';
  focusLines.forEach((line, i) => ctx.fillText(line, rightX + 18, y + 54 + i * 22));

  y += summaryBoxH + 28;

  // Priority Faults
  if (faultLayouts.length > 0) {
    ctx.fillStyle = '#475569';
    ctx.font = '700 13px sans-serif';
    ctx.fillText('KEY BIOMECHANICAL FOCUS AREAS', padX, y + 14);
    y += 32;

    faultLayouts.forEach(({ fault, impactLines, blockH }) => {
      ctx.fillStyle = '#FFFBEB';
      ctx.strokeStyle = '#FDE68A';
      ctx.fillRect(padX, y, innerW, blockH);
      ctx.strokeRect(padX, y, innerW, blockH);

      ctx.fillStyle = '#0F172A';
      ctx.font = '600 15px sans-serif';
      ctx.fillText(fault.title, padX + 18, y + 26);

      ctx.fillStyle = '#475569';
      ctx.font = '400 14px sans-serif';
      impactLines.forEach((line, i) => ctx.fillText(line, padX + 18, y + 48 + i * 20));
      y += blockH + 12;
    });
    y += 12;
  }

  // Corrective Drills
  ctx.fillStyle = '#475569';
  ctx.font = '700 13px sans-serif';
  ctx.fillText('CORRECTIVE NET DRILLS', padX, y + 14);
  y += 32;

  drillLayouts.forEach(({ drill, stepLines, blockH }) => {
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#CBD5E1';
    ctx.fillRect(padX, y, innerW, blockH);
    ctx.strokeRect(padX, y, innerW, blockH);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 17px sans-serif';
    ctx.fillText(drill.title, padX + 20, y + 30);

    ctx.fillStyle = '#047857';
    ctx.font = '600 13px monospace';
    const metaW = ctx.measureText(drill.setsReps).width;
    ctx.fillText(drill.setsReps, padX + innerW - metaW - 20, y + 30);

    ctx.fillStyle = '#64748B';
    ctx.font = '500 13px sans-serif';
    ctx.fillText(drill.focusArea, padX + 20, y + 52);

    ctx.fillStyle = '#334155';
    ctx.font = '400 14px sans-serif';
    stepLines.forEach((line, i) => ctx.fillText(line, padX + 20, y + 78 + i * 21));

    const cueY = y + 78 + stepLines.length * 21 + 12;
    ctx.fillStyle = '#047857';
    ctx.font = '600 14px sans-serif';
    ctx.fillText(`Coaching Cue: "${drill.cue}"`, padX + 20, cueY);

    y += blockH + 16;
  });

  // Clean quiet footer
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 12px sans-serif';
  ctx.fillText('Generated by PitchSide Lab', padX, totalH - 22);

  const filename = `${slugifyFilename(session.title)}-drill-card.png`;
  await triggerCanvasDownload(canvas, filename);
}
