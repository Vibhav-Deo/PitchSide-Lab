import 'dotenv/config';
import express from 'express';
import { createServer as createHttpServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 60000,
    },
  });
}

function mapGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY') || raw.includes('API_KEY_INVALID') || raw.includes('400')) {
    return {
      status: 400,
      message: 'Gemini API request could not be completed. Verify your GEMINI_API_KEY in Settings > Secrets and try again.',
    };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API permission denied. Check your API key in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached across available models. Please wait a moment or check Settings > Secrets.',
    };
  }
  if (raw.includes('503') || raw.includes('high demand') || raw.includes('UNAVAILABLE')) {
    return {
      status: 503,
      message: 'AI service is temporarily experiencing high demand. Please wait a few seconds and click Run Technique Analysis again.',
    };
  }
  if (raw.includes('timed out') || raw.includes('TIMEOUT')) {
    return {
      status: 504,
      message: 'AI analysis took too long due to temporary server load. Please wait a few seconds and click Run Technique Analysis again.',
    };
  }
  return {
    status: 500,
    message: raw || 'Unexpected error communicating with Gemini AI.',
  };
}

function isTransientOrQuotaError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes('503') ||
    raw.includes('429') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('high demand')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function createInteractionWithFallback(
  ai: GoogleGenAI,
  params: {
    system_instruction: string;
    input: any;
    response_format?: any;
  }
) {
  const candidates: Array<{
    model: string;
    thinking_level?: 'low';
    timeoutMs: number;
    delayBeforeMs?: number;
  }> = [
    { model: 'gemini-3.5-flash-lite', timeoutMs: 42000 },
    { model: 'gemini-3.5-flash-lite', timeoutMs: 36000, delayBeforeMs: 1500 },
    { model: 'gemini-4-hydrogen', thinking_level: 'low', timeoutMs: 38000 },
  ];

  let lastErr: unknown;
  let firstTransientErr: unknown;
  for (const candidate of candidates) {
    if (candidate.delayBeforeMs) {
      await sleep(candidate.delayBeforeMs);
    }
    try {
      return await withTimeout(
        ai.interactions.create({
          model: candidate.model,
          system_instruction: params.system_instruction,
          input: params.input,
          ...(candidate.thinking_level
            ? { generation_config: { thinking_level: candidate.thinking_level } }
            : {}),
          ...(params.response_format ? { response_format: params.response_format } : {}),
          store: false,
        }),
        candidate.timeoutMs,
        candidate.model
      );
    } catch (err) {
      lastErr = err;
      const raw = err instanceof Error ? err.message : String(err);
      if (!firstTransientErr && (raw.includes('503') || raw.includes('high demand') || raw.includes('UNAVAILABLE'))) {
        firstTransientErr = err;
      }
      if (!isTransientOrQuotaError(err) && !raw.includes('timed out')) {
        throw err;
      }
    }
  }
  throw firstTransientErr || lastErr;
}

async function startServer() {
  const app = express();
  const httpServer = createHttpServer(app);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze', async (req, res) => {
    try {
      const {
        discipline,
        subType,
        handedness,
        cameraAngle,
        durationSec,
        trimStartSec,
        trimEndSec,
        frames,
        contactSheetDataUrl,
        frameTimestamps,
        measuredFrameMetrics,
        hasClientPoseTracking,
      } = req.body ?? {};

      if (!['batting', 'bowling'].includes(discipline)) {
        return res.status(400).json({ error: 'discipline must be "batting" or "bowling".' });
      }
      if (!['right', 'left'].includes(handedness)) {
        return res.status(400).json({ error: 'handedness must be "right" or "left".' });
      }
      if (!['side_on', 'behind_stumps', 'front_view'].includes(cameraAngle)) {
        return res.status(400).json({ error: 'cameraAngle must be "side_on", "behind_stumps", or "front_view".' });
      }

      const ai = getGeminiClient();
      const inputBlocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
      > = [];

      if (typeof contactSheetDataUrl === 'string' && contactSheetDataUrl.startsWith('data:image/')) {
        const match = contactSheetDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) {
          return res.status(400).json({ error: 'Invalid contactSheetDataUrl image payload.' });
        }
        const tsList = Array.isArray(frameTimestamps)
          ? frameTimestamps.map((t: unknown, i: number) => `#${i + 1}: ${Number(t).toFixed(2)}s`).join(', ')
          : '';
        inputBlocks.push({
          type: 'text',
          text: `Chronological 3x2 video sequence grid (${tsList}):`,
        });
        inputBlocks.push({
          type: 'image',
          mime_type: match[1],
          data: match[2],
        });
      } else if (Array.isArray(frames) && frames.length > 0 && frames.length <= 12) {
        for (const frame of frames) {
          const dataUrl = typeof frame?.dataUrl === 'string' ? frame.dataUrl : '';
          const timestampSec = typeof frame?.timestampSec === 'number' ? frame.timestampSec : 0;
          const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
          if (!match) {
            return res.status(400).json({ error: 'Each frame must include a valid base64 image data URL.' });
          }
          inputBlocks.push({ type: 'text', text: `Keyframe at t=${timestampSec.toFixed(2)}s:` });
          inputBlocks.push({ type: 'image', mime_type: match[1], data: match[2] });
        }
      } else {
        return res.status(400).json({ error: 'Provide contactSheetDataUrl or 1–12 frames.' });
      }

      const cameraLabel =
        cameraAngle === 'side_on'
          ? 'Side-on'
          : cameraAngle === 'front_view'
          ? 'Front view (from batter end facing bowler)'
          : 'Behind the stumps';

      const disciplineGuidance =
        discipline === 'batting'
          ? `Analyze batting biomechanics across 4-5 phases: Stance & Trigger, Backlift & Stride Transfer, Impact & Bat Path, and Follow-Through. Check head stability, front knee flexion, top-hand control, and weight transfer.`
          : cameraAngle === 'front_view'
          ? `Analyze bowling biomechanics from FRONT VIEW across 4-5 phases: Approach Alignment, Back-Foot Contact, Front-Foot Contact & Hip-Shoulder Alignment, Release Slot & Head Position, and Follow-Through. Check lateral head fall, counter-rotation, front-arm pull across body, and release arm angle.`
          : `Analyze bowling biomechanics across 4-5 phases: Approach / Gather, Back-Foot Contact, Front-Foot Contact & Brace, Arm Slot & Release Point, and Follow-Through. Check front-leg brace, front-arm pull, head alignment, and seam/wrist position.`;

      const measuredSummary = Array.isArray(measuredFrameMetrics) && measuredFrameMetrics.length > 0
        ? `\nMeasured Pose Landmarks Angles:\n${measuredFrameMetrics
            .filter((item: any) => Array.isArray(item?.metrics) && item.metrics.length > 0)
            .map(
              (item: any) =>
                `- t=${Number(item.timestampSec).toFixed(2)}s: ${item.metrics
                  .map((m: any) => `${m.label} ${m.value}`)
                  .join(', ')}`
            )
            .join('\n')}`
        : '';

      const poseSchemaField = hasClientPoseTracking
        ? ''
        : `,
      "pose": {
        "head": {"x": 500, "y": 200}, "neck": {"x": 500, "y": 250},
        "leftShoulder": {"x": 460, "y": 270}, "rightShoulder": {"x": 540, "y": 270},
        "leftElbow": {"x": 430, "y": 350}, "rightElbow": {"x": 570, "y": 350},
        "leftWrist": {"x": 420, "y": 420}, "rightWrist": {"x": 580, "y": 420},
        "leftHip": {"x": 475, "y": 470}, "rightHip": {"x": 525, "y": 470},
        "leftKnee": {"x": 465, "y": 640}, "rightKnee": {"x": 535, "y": 640},
        "leftAnkle": {"x": 455, "y": 820}, "rightAnkle": {"x": 545, "y": 820}
      }`;

      const windowStart = Number.isFinite(Number(trimStartSec)) && Number(trimStartSec) >= 0 ? Number(trimStartSec) : 0;
      const maxDuration = Number.isFinite(Number(durationSec)) && Number(durationSec) > 0 ? Number(durationSec) : 60;
      const windowEnd =
        Number.isFinite(Number(trimEndSec)) && Number(trimEndSec) > windowStart
          ? Math.min(maxDuration, Number(trimEndSec))
          : maxDuration;

      inputBlocks.push({
        type: 'text',
        text: `Player Context:
- Discipline: ${discipline}
- Action / Shot Sub-Type: ${String(subType || 'General')}
- Handedness: ${handedness}-handed
- Camera Angle: ${cameraLabel}
- Analyzed Window: ${windowStart.toFixed(2)}s to ${windowEnd.toFixed(2)}s (total clip ${maxDuration.toFixed(2)}s)
${measuredSummary}

${disciplineGuidance}

Return a single JSON object matching this exact structure (no markdown fences):
{
  "title": "short descriptive title",
  "summaryHeadline": "concise 1-sentence overall assessment",
  "strengthNote": "specific mechanical strength visible in the frames",
  "primaryFocus": "single highest-leverage adjustment for the next net session",
  "phases": [
    {
      "id": "phase_1",
      "name": "Phase Name",
      "timestampSec": 0.5,
      "status": "solid" | "refine" | "priority",
      "observation": "specific biomechanical observation",
      "keyMetrics": [{"label": "Front Knee Angle", "value": "142 deg"}]${poseSchemaField}
    }
  ],
  "faults": [
    {
      "id": "fault_1",
      "title": "Fault Title",
      "severity": "high" | "medium" | "low",
      "phaseName": "Phase Name",
      "cause": "biomechanical cause",
      "impact": "effect on shot or delivery"
    }
  ],
  "drills": [
    {
      "id": "drill_1",
      "title": "Drill Name",
      "faultId": "fault_1",
      "focusArea": "Focus Area",
      "steps": ["Step 1", "Step 2", "Step 3"],
      "cue": "short coaching cue",
      "setsReps": "3 sets x 10 reps"
    }
  ]
}
Important: Each phase timestampSec must align closely with the provided frame sequence (${windowStart.toFixed(2)}..${windowEnd.toFixed(2)}s).`,
      });

      const interaction = await createInteractionWithFallback(ai, {
        system_instruction:
          'You are an elite Level-4 cricket biomechanics coach analyzing real uploaded frames from club and amateur players. Ground every observation strictly in what is visible in the frames. Return valid JSON only.',
        input: inputBlocks,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        return res.status(502).json({ error: 'Gemini returned an empty analysis payload. Please retry.' });
      }

      const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleaned);

      const normalizedPhases = Array.isArray(parsed.phases)
        ? parsed.phases.slice(0, 8).map((p: Record<string, unknown>, idx: number) => {
            const rawTs = Number(p.timestampSec);
            const clampedTs = Number.isFinite(rawTs)
              ? Number(Math.min(windowEnd, Math.max(windowStart, rawTs)).toFixed(2))
              : Number(windowStart.toFixed(2));
            return {
              id: typeof p.id === 'string' && p.id ? p.id : `phase_${idx + 1}`,
              name: typeof p.name === 'string' && p.name ? p.name : `Phase ${idx + 1}`,
              timestampSec: clampedTs,
              status: ['solid', 'refine', 'priority'].includes(String(p.status)) ? p.status : 'refine',
              observation: typeof p.observation === 'string' ? p.observation : '',
              keyMetrics: Array.isArray(p.keyMetrics) ? p.keyMetrics : [],
              pose: p.pose && typeof p.pose === 'object' ? p.pose : {},
            };
          })
        : [];

      const normalizedFaults = Array.isArray(parsed.faults)
        ? parsed.faults.slice(0, 4).map((f: Record<string, unknown>, idx: number) => ({
            id: typeof f.id === 'string' && f.id ? f.id : `fault_${idx + 1}`,
            title: typeof f.title === 'string' ? f.title : 'Technique Adjustment',
            severity: ['high', 'medium', 'low'].includes(String(f.severity)) ? f.severity : 'medium',
            phaseName: typeof f.phaseName === 'string' ? f.phaseName : '',
            cause: typeof f.cause === 'string' ? f.cause : '',
            impact: typeof f.impact === 'string' ? f.impact : '',
          }))
        : [];

      const normalizedDrills = Array.isArray(parsed.drills)
        ? parsed.drills.slice(0, 5).map((d: Record<string, unknown>, idx: number) => ({
            id: typeof d.id === 'string' && d.id ? d.id : `drill_${idx + 1}`,
            title: typeof d.title === 'string' ? d.title : 'Net Practice Drill',
            faultId: typeof d.faultId === 'string' ? d.faultId : 'fault_1',
            focusArea: typeof d.focusArea === 'string' ? d.focusArea : 'Biomechanics',
            steps: Array.isArray(d.steps) ? d.steps : [],
            cue: typeof d.cue === 'string' ? d.cue : '',
            setsReps: typeof d.setsReps === 'string' ? d.setsReps : '3 sets x 8 reps',
            completed: false,
          }))
        : [];

      return res.json({
        title: parsed.title || `${subType} Analysis`,
        summaryHeadline: parsed.summaryHeadline || 'Technique analysis complete.',
        strengthNote: parsed.strengthNote || 'Consistent base posture.',
        primaryFocus: parsed.primaryFocus || 'Reinforce head balance through the action.',
        phases: normalizedPhases,
        faults: normalizedFaults,
        drills: normalizedDrills,
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/coach-chat', async (req, res) => {
    try {
      const { sessionContext, history, question } = req.body ?? {};
      if (typeof question !== 'string' || !question.trim()) {
        return res.status(400).json({ error: 'Question text is required.' });
      }

      const ai = getGeminiClient();

      const contextText = sessionContext
        ? `Active Technique Report:
Title: ${sessionContext.title}
Discipline: ${sessionContext.discipline} (${sessionContext.subType}, ${sessionContext.handedness}-handed, ${sessionContext.cameraAngle})
Summary: ${sessionContext.summaryHeadline}
Strength: ${sessionContext.strengthNote}
Primary Focus: ${sessionContext.primaryFocus}
Phases: ${(sessionContext.phases || []).map((p: { name: string; timestampSec: number; status: string; observation: string }) => `${p.name} @ ${p.timestampSec}s [${p.status}]: ${p.observation}`).join(' | ')}
Faults: ${(sessionContext.faults || []).map((f: { title: string; severity: string; cause: string; impact: string }) => `${f.title} (${f.severity}): ${f.cause} -> ${f.impact}`).join(' | ')}
Drills: ${(sessionContext.drills || []).map((d: { title: string; cue: string; setsReps: string }) => `${d.title} (${d.setsReps}, cue: "${d.cue}")`).join(' | ')}`
        : 'No active session selected.';

      const inputSteps: Array<{
        type: 'user_input' | 'model_output';
        content: Array<{ type: 'text'; text: string }>;
      }> = [];

      if (Array.isArray(history)) {
        for (const msg of history.slice(-8)) {
          if (msg?.role === 'user' && typeof msg.text === 'string') {
            inputSteps.push({
              type: 'user_input',
              content: [{ type: 'text', text: msg.text }],
            });
          } else if (msg?.role === 'assistant' && typeof msg.text === 'string') {
            inputSteps.push({
              type: 'model_output',
              content: [{ type: 'text', text: msg.text }],
            });
          }
        }
      }

      inputSteps.push({
        type: 'user_input',
        content: [{ type: 'text', text: question.trim() }],
      });

      const interaction = await createInteractionWithFallback(ai, {
        system_instruction: `You are a high-performance cricket technique coach helping a self-coached club player understand their analysis and apply fixes in their next net session. Answer concisely in plain, actionable coaching language using the active report context below:\n\n${contextText}`,
        input: inputSteps,
      });

      return res.json({
        reply: interaction.output_text?.trim() || 'Could not generate a coaching response. Please try asking again.',
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PitchSide Lab server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
