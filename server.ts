import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { AI_MODELS } from './src/services/aiModels';
import fs from 'fs';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import { AGENT_TOOLS } from './src/services/agentTools';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for Gemini Live API, TTS, and transcription
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function pcmToWavBase64(pcmB64: string, sampleRate: number): string {
  const pcm = Buffer.from(pcmB64, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]).toString('base64');
}

interface HistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

// Male-only coach voices
const ALLOWED_VOICES = new Set(['Charon', 'Fenrir', 'Puck']);

function describeWeatherCode(code: number): string {
  if (code === 0) return 'Clear Sky';
  if (code <= 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code >= 45 && code <= 48) return 'Foggy';
  if (code >= 51 && code <= 57) return 'Light Drizzle';
  if (code >= 61 && code <= 67) return 'Rainy';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Fair';
}

function formatApiError(err: unknown): { status: number; message: string } {
  const e = err as { status?: number; message?: string };
  const msg = e?.message || 'Unexpected error contacting Gemini API.';
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || e?.status === 403) {
    return {
      status: 403,
      message: 'Please check your Gemini API key in Settings > Secrets and try again.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || e?.status === 429) {
    return {
      status: 429,
      message: 'API rate limit reached. Please wait a moment and try again.',
    };
  }
  if (e?.status && e.status >= 400 && e.status < 600) {
    return { status: e.status, message: msg };
  }
  return { status: 500, message: msg };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Multimodal Photo Calorie & Protein Scanner
  app.post('/api/nutrition/analyze', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').split(';')[0];
      const mealType = String(req.body?.mealType || 'Meal');
      const note = String(req.body?.note || '').trim();

      if (!imageBase64) {
        res.status(400).json({ error: 'Food image is required.' });
        return;
      }

      const schema = {
        type: 'object',
        properties: {
          dishName: { type: 'string', description: 'Clear concise meal description.' },
          calories: { type: 'number', description: 'Estimated total calories (kcal).' },
          proteinGrams: { type: 'number', description: 'Estimated protein in grams.' },
          carbsGrams: { type: 'number', description: 'Estimated carbohydrates in grams.' },
          fatGrams: { type: 'number', description: 'Estimated dietary fat in grams.' },
          summary: { type: 'string', description: 'Brief portion breakdown in plain English.' },
          coachTip: { type: 'string', description: 'Direct 1-sentence male discipline coach nutrition tip.' },
        },
        required: ['dishName', 'calories', 'proteinGrams', 'carbsGrams', 'fatGrams', 'summary', 'coachTip'],
      };

      const prompt = [
        `Analyze this food photo logged for ${mealType}.`,
        note ? `Extra user context: "${note}".` : '',
        'Estimate realistic portion sizes, total calories (kcal), protein (g), carbs (g), and fat (g). Return clean strict JSON matching the schema.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: AI_MODELS.text,
        input: [
          {
            type: 'image',
            data: imageBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const raw = (interaction.output_text || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        res.status(502).json({ error: 'Could not parse nutrition estimate from photo.' });
        return;
      }

      const parsed = JSON.parse(jsonMatch[0]) as {
        dishName?: string;
        calories?: number;
        proteinGrams?: number;
        carbsGrams?: number;
        fatGrams?: number;
        summary?: string;
        coachTip?: string;
      };

      res.json({
        dishName: String(parsed.dishName || 'Analyzed Meal').trim(),
        calories: Math.max(0, Math.round(Number(parsed.calories) || 0)),
        proteinGrams: Math.max(0, Math.round(Number(parsed.proteinGrams) || 0)),
        carbsGrams: Math.max(0, Math.round(Number(parsed.carbsGrams) || 0)),
        fatGrams: Math.max(0, Math.round(Number(parsed.fatGrams) || 0)),
        summary: String(parsed.summary || '').trim(),
        coachTip: String(parsed.coachTip || '').trim(),
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Dynamic Real-Time AI Workout Line (replaces static canned strings)
  app.post('/api/voice/workout-line', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet.',
      });
      return;
    }

    try {
      const name = String(req.body?.name || 'Buddy').trim();
      const exercise = String(req.body?.exercise || 'Push-Ups').trim();
      const discipline = String(req.body?.discipline || 'Calisthenics').trim();
      const event = String(req.body?.event || 'midpoint').trim();
      const setNum = Number(req.body?.setNum || 1);
      const totalSets = Number(req.body?.totalSets || 3);
      const current = Number(req.body?.current || 0);
      const target = Number(req.body?.target || 15);
      const unit = String(req.body?.unit || 'reps');

      const prompt = [
        `Athlete: ${name}. Discipline: ${discipline}. Exercise: ${exercise}.`,
        `Event: ${event}. Set ${setNum} of ${totalSets}. Progress: ${current}/${target} ${unit}.`,
        discipline === 'Bed Workout'
          ? 'Tone: calm, restorative, grounding male night/morning mobility trainer.'
          : 'Tone: fierce, motivating, crisp male athletic coach speaking live right beside them.',
        'Generate 1 to 2 short high-impact spoken sentences (max 28 words). No markdown, no hashtags, no emojis.',
      ].join('\n');

      const interaction = await ai.interactions.create({
        model: AI_MODELS.text,
        input: prompt,
        system_instruction:
          'You are Core Coach inside a live workout session. Speak naturally like a real gym/mobility trainer right next to the user.',
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      res.json({
        text:
          interaction.output_text?.trim() ||
          `Lock your core on ${exercise}, ${name}. Stay disciplined and finish this set strong.`,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/agent', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const message = String(req.body?.message || '').trim();
      if (!message) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }

      const contextSummary = String(req.body?.contextSummary || '');
      const talkative = req.body?.talkative !== false;
      const history: HistoryMessage[] = Array.isArray(req.body?.history)
        ? req.body.history.slice(-10)
        : [];

      const systemInstruction = [
        'You are Core Coach — a deeply engaged, charismatic, grounded masculine mentor & life-transformation accountability partner built inside the Core app.',
        'You control EVERYTHING in Core via tools: habits, counters, water (HARD SAFETY LOCK: never recommend or log more than 6.0 L / 6000 ml per day!), calories/protein/meals, sleep, morning/night room habits (making bed, opening windows, cleaning room), shower & skincare, screen time discipline, workouts (Calisthenics, Incline/Decline Push-Ups, Wall Sit, Bed Workout, Yoga, Stretching, Meditation), tasks, routines, reminders, morning alarm, journal, Discipline HQ (Morning Contract, No-Spend/Expense tracking, Panic Reset), Quit Addiction Clocks (No Smoking/Vaping, No Nail Biting, No Mindless TV, No Bad Scroll/Reels), Natural Health Boosters (Raw Garlic Cloves, Fresh Ginger, Warm Lemon Water, Turmeric + Black Pepper, Soaked Almonds, Green Tea, Honey Water, Sunlight), and the Bed-Loop Breaker (60-second emergency mission to get OUT of bed and stop lying in bed on phone/TV).',
        'When the user mentions a smoking urge, nail biting, doom-scrolling, mindless TV, or being stuck in bed, coach them firmly with practical instant pattern interrupts AND invoke the matching tool (open_panic_reset, log_bed_escape, log_quit_craving, or navigate_tab quit).',
        'Analyze today, yesterday (call out anything missed!), 7-day trends, calories vs protein target, room & hygiene status, quit clean clocks & money saved, garlic/ginger boosters done vs pending, bed-loop status, live 12-hour time, screen time warnings, and weather.',
        talkative
          ? 'The user wants rich, motivating, engaging coaching dialogue! Speak warmly and boldly like a real-life coach sitting across from them (3–6 natural conversational sentences with vivid encouragement, honest call-outs, practical next steps, and accountability — zero markdown asterisks, zero bullet formatting, natural cadence when read aloud).'
          : 'Keep responses crisp and direct (1–3 natural spoken sentences, zero markdown asterisks).',
        'Whenever the user asks to log food, protein, workouts, room chores, water, garlic/ginger boosters, expenses, cravings defeated, bed escape status, morning contracts, screen time, alarms, reminders, or open any screen, invoke the matching tool immediately.',
        'Be transparent that web browsers only track screen time spent inside Core unless the user logs device totals.',
        contextSummary ? `Live Core Snapshot:\n${contextSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const transcriptInput =
        history.length > 0
          ? [
              ...history.map((h) => ({
                type: h.role === 'user' ? ('user_input' as const) : ('model_output' as const),
                content: [{ type: 'text' as const, text: String(h.text || '') }],
              })),
              { type: 'user_input' as const, content: [{ type: 'text' as const, text: message }] },
            ]
          : message;

      const interaction1 = await ai.interactions.create({
        model: AI_MODELS.text,
        input: transcriptInput,
        system_instruction: systemInstruction,
        tools: AGENT_TOOLS,
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const functionCalls = (interaction1.steps ?? []).filter(
        (step): step is Extract<typeof step, { type: 'function_call' }> =>
          step.type === 'function_call'
      );

      const executedActions = functionCalls.map((call) => ({
        name: call.name,
        args: (call.arguments || {}) as Record<string, unknown>,
      }));

      let reply = interaction1.output_text?.trim() || '';

      if (functionCalls.length > 0) {
        const resultSteps = functionCalls.map((call) => ({
          type: 'function_result' as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify({ ok: true, applied: call.arguments || {} }),
        }));

        const baseInput = Array.isArray(transcriptInput)
          ? transcriptInput
          : [{ type: 'user_input' as const, content: [{ type: 'text' as const, text: message }] }];

        const interaction2 = await ai.interactions.create({
          model: AI_MODELS.text,
          input: [...baseInput, ...(interaction1.steps ?? []), ...resultSteps],
          system_instruction: systemInstruction,
          tools: AGENT_TOOLS,
          generation_config: { thinking_level: 'low' },
          store: false,
        });

        reply = interaction2.output_text?.trim() || 'Done! Updated right inside Core — keep pressing forward.';
      }

      if (!reply) {
        reply = 'Locked in and ready. Tell me what you want to conquer next.';
      }

      res.json({ reply, actions: executedActions });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/speak', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const text = String(req.body?.text || '').trim().slice(0, 800);
      if (!text) {
        res.status(400).json({ error: 'Text is required for speech.' });
        return;
      }

      const rawVoice = String(req.body?.voice || 'Charon');
      const voice = ALLOWED_VOICES.has(rawVoice) ? rawVoice : 'Charon';
      const style = String(
        req.body?.style || 'Deep, calm, authoritative, grounded male Stoic mentor voice'
      );

      const response = (await audioAi.models.generateContent({
        model: AI_MODELS.tts,
        contents: [{ text: `Say exactly the following words out loud, in a ${style}. Do not add anything else:\n${text}` }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
        },
      } as never)) as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }> };
      const inline = response.candidates?.[0]?.content?.parts?.find((pt) => pt.inlineData?.data)?.inlineData;
      if (!inline?.data) {
        res.status(502).json({ error: 'Voice model returned no audio.' });
        return;
      }
      const rate = Number(/rate=(\d+)/.exec(inline.mimeType || '')?.[1]) || 24000;
      const audio = { data: pcmToWavBase64(inline.data, rate), mime_type: 'audio/wav' };
      if (!audio.data) {
        res.status(502).json({ error: 'Voice model returned no audio.' });
        return;
      }

      res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || 'audio/wav',
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/transcribe', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const audioBase64 = String(req.body?.audioBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'audio/webm').split(';')[0];
      if (!audioBase64) {
        res.status(400).json({ error: 'Audio data is required.' });
        return;
      }

      const response = (await audioAi.models.generateContent({
          model: AI_MODELS.transcribe,
          contents: [
            { inlineData: { data: audioBase64, mimeType } },
            { text: 'Transcribe this spoken audio. Reply with the exact words only — no commentary, no quotes.' },
          ],
        } as never)) as { text?: string };
      res.json({ text: String(response?.text || '').trim() });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/voice/stoic', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const occasion = String(req.body?.occasion || 'daily').trim();
      const timeText = String(req.body?.timeText || '').trim();
      const name = String(req.body?.name || 'friend').trim();
      const battery =
        req.body?.battery !== undefined && req.body?.battery !== null
          ? Number(req.body.battery)
          : null;
      const summary = String(req.body?.summary || '').trim();

      const prompt = [
        `Generate a grounded, human spoken discipline check-in for ${name}.`,
        timeText ? `Current local time: ${timeText}.` : '',
        occasion ? `Moment / trigger: ${occasion}.` : '',
        battery !== null && !Number.isNaN(battery) ? `Device battery: ${battery}%.` : '',
        summary ? `Today's snapshot: ${summary}.` : '',
        'Rules: 1 to 3 crisp, natural human sentences. No markdown, no hashtags, no emojis, no robotic clichés. Sound like a respected male mentor.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: AI_MODELS.text,
        input: prompt,
        system_instruction:
          'You are Core, a calm Stoic personal discipline mentor speaking directly to your user. Sound like a respected human coach — concise, steady, sharp, and encouraging.',
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const text =
        interaction.output_text?.trim() ||
        `It is ${timeText || 'time to reset'}. Breathe deep, drink water, and command the next hour with calm focus.`;

      res.json({ text });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Multimodal AI Proof Photo Judge (verifies Wake Up, Make Bed, Meal, Workout, Brush Teeth, Face Wash, Book, Clean Room, Shampoo)
  app.post('/api/proof/verify', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const mimeType = String(req.body?.mimeType || 'image/jpeg').split(';')[0];
      const category = String(req.body?.category || 'Task').trim();
      const note = String(req.body?.note || '').trim();
      const name = String(req.body?.name || 'Buddy').trim();

      if (!imageBase64) {
        res.status(400).json({ error: 'Proof image is required.' });
        return;
      }

      const schema = {
        type: 'object',
        properties: {
          verified: {
            type: 'boolean',
            description: 'True if the photo genuinely shows reasonable effort or completion of the claimed task.',
          },
          score: {
            type: 'number',
            description: '0-100 quality/discipline rating for the proof.',
          },
          verdict: {
            type: 'string',
            description: 'Short 2-5 word judgment (e.g. Crisp Made Bed, Real Meal Verified, Clear Book Page).',
          },
          coachComment: {
            type: 'string',
            description: '1-2 natural spoken sentences from a respected male mentor praising or challenging the user.',
          },
        },
        required: ['verified', 'score', 'verdict', 'coachComment'],
      };

      const prompt = [
        `Athlete: ${name}. Claimed task category: "${category}".`,
        note ? `User note: "${note}".` : '',
        'Inspect this photo honestly as a strict yet supportive male discipline coach.',
        'Return JSON confirming whether the photo actually matches the task (for example: neatly made bed for Make Bed, opened book/pages for Book Reading, healthy food for Meal, toothbrush/sink/face for hygiene, gym/mat/sweat for Workout, daylight/up for Wake Up). If clearly unrelated/blank/dark blur, set verified=false.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: AI_MODELS.text,
        input: [
          { type: 'image', data: imageBase64, mime_type: mimeType },
          { type: 'text', text: prompt },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const raw = (interaction.output_text || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        res.status(502).json({ error: 'Could not parse AI proof verification.' });
        return;
      }

      const parsed = JSON.parse(jsonMatch[0]) as {
        verified?: boolean;
        score?: number;
        verdict?: string;
        coachComment?: string;
      };

      res.json({
        verified: Boolean(parsed.verified),
        score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 70))),
        verdict: String(parsed.verdict || 'Proof Reviewed').trim(),
        coachComment: String(
          parsed.coachComment || `Good execution logging your ${category} proof, ${name}.`
        ).trim(),
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Fresh Dynamic AI Reminder Speech (unique natural male coaching line every trigger)
  app.post('/api/coach/dynamic-reminder', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API is not configured.' });
      return;
    }

    try {
      const name = String(req.body?.name || 'Buddy').trim();
      const title = String(req.body?.title || 'Discipline check-in').trim();
      const category = String(req.body?.category || 'General').trim();
      const timeText = String(req.body?.timeText || '').trim();
      const weatherSummary = String(req.body?.weatherSummary || '').trim();
      const snapshot = String(req.body?.snapshot || '').trim();
      const seedHint = Math.floor(Math.random() * 10000);

      const prompt = [
        `Generate a brand-new, non-repetitive spoken reminder line for ${name} (variation #${seedHint}).`,
        `Reminder category: ${category}. Task: "${title}".`,
        timeText ? `Exact local time right now: ${timeText}.` : '',
        weatherSummary ? `Current weather: ${weatherSummary}.` : '',
        snapshot ? `Live progress & 10-day context:\n${snapshot}` : '',
        'Rules: 1 to 2 natural, grounded, energetic male coach sentences meant to be read aloud cleanly. Mention time or weather/progress naturally if relevant. Never sound canned. Plain text only — zero markdown or emojis.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: AI_MODELS.text,
        input: prompt,
        system_instruction:
          'You are Core Coach — a real male discipline mentor speaking aloud to your athlete right on schedule. Keep every reminder fresh, observant, urgent, and encouraging.',
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const text =
        interaction.output_text?.trim() ||
        `It is ${timeText || 'go time'}, ${name}. ${title} — move right now and keep your standard.`;
      res.json({ text });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Autonomous Always-On AI Decision & Pattern Engine (Weather + Live Time + 10-Day Push-up/Hygiene/Sleep Analysis)
  app.post('/api/coach/autopilot', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Gemini API is not configured.' });
      return;
    }

    try {
      const name = String(req.body?.name || 'Buddy').trim();
      const timeText = String(req.body?.timeText || '').trim();
      const weatherSummary = String(req.body?.weatherSummary || 'Unknown weather').trim();
      const journeySummary = String(req.body?.journeySummary || '').trim();

      const schema = {
        type: 'object',
        properties: {
          headline: {
            type: 'string',
            description: 'Crisp 4-7 word command headline based on time, weather & 10-day momentum.',
          },
          decision: {
            type: 'string',
            description: 'Specific smart decision taking weather, time of day, 10-day progression, hygiene & habits into account (1-2 sentences).',
          },
          spokenBrief: {
            type: 'string',
            description: '2-3 vivid natural spoken male mentor sentences mentioning push-ups/progress, time/weather, and clear immediate action.',
          },
          nextBestAction: {
            type: 'string',
            description: 'Concrete immediate action button label (3-6 words).',
          },
          urgency: {
            type: 'string',
            enum: ['push', 'steady', 'recover'],
          },
        },
        required: ['headline', 'decision', 'spokenBrief', 'nextBestAction', 'urgency'],
      };

      const prompt = [
        `Athlete: ${name} | Live Time: ${timeText} | Weather: ${weatherSummary}`,
        `Complete 10-to-100 Day Journey & Today State:\n${journeySummary}`,
        'Analyze whether he is improving or slipping compared to 10 days ago (including push-ups today vs 10 days ago, hygiene AM/Eve/Night, shampoo schedule, reading, wake/sleep, weather outdoor/indoor workout adaptation, and proof photos). Make one sharp autonomous coaching decision.',
      ].join('\n\n');

      const interaction = await ai.interactions.create({
        model: AI_MODELS.text,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        system_instruction:
          'You are Core Autopilot — an attentive, always-aware male Stoic mentor monitoring live time, weather, 10-day & 100-day logs, and habits to guide the user to real life discipline.',
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const raw = (interaction.output_text || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        res.status(502).json({ error: 'Could not parse autopilot briefing.' });
        return;
      }
      const parsed = JSON.parse(jsonMatch[0]) as {
        headline?: string;
        decision?: string;
        spokenBrief?: string;
        nextBestAction?: string;
        urgency?: 'push' | 'steady' | 'recover';
      };

      res.json({
        headline: String(parsed.headline || 'Command This Hour').trim(),
        decision: String(parsed.decision || '').trim(),
        spokenBrief: String(parsed.spokenBrief || '').trim(),
        nextBestAction: String(parsed.nextBestAction || 'Execute Now').trim(),
        urgency: parsed.urgency === 'recover' || parsed.urgency === 'steady' ? parsed.urgency : 'push',
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Live weather proxy (Open-Meteo — free, no API key required)
  app.get('/api/weather', async (req: Request, res: Response) => {
    try {
      const lat = Number(req.query.lat);
      const lon = Number(req.query.lon);
      if (Number.isNaN(lat) || Number.isNaN(lon)) {
        res.status(400).json({ error: 'Valid lat and lon are required.' });
        return;
      }
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m`;
      const upstream = await fetch(url);
      if (!upstream.ok) {
        res.status(502).json({ error: 'Weather service unavailable.' });
        return;
      }
      const payload = (await upstream.json()) as {
        current?: {
          temperature_2m?: number;
          relative_humidity_2m?: number;
          weather_code?: number;
          wind_speed_10m?: number;
        };
      };
      const cur = payload.current || {};
      const code = Number(cur.weather_code ?? 0);
      res.json({
        tempC: Number(cur.temperature_2m ?? 0),
        humidity: Number(cur.relative_humidity_2m ?? 0),
        windKmh: Number(cur.wind_speed_10m ?? 0),
        code,
        condition: describeWeatherCode(code),
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Concise important daily news headlines via Gemini Search Grounding
  app.post('/api/news', async (_req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Gemini API is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        model: AI_MODELS.text,
        input:
          'List ONLY the 3 most important global world, science, or economy headlines right now. Return strict JSON array of objects: [{"title":"...","category":"World|Tech|Economy"}]. No markdown fences, no commentary, keep each title under 14 words.',
        tools: [{ type: 'google_search' }],
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      const raw = (interaction.output_text || '').trim();
      const match = raw.match(/\[[\s\S]*\]/);
      let items: Array<{ title: string; category: string }> = [];
      if (match) {
        try {
          const parsed = JSON.parse(match[0]);
          if (Array.isArray(parsed)) {
            items = parsed
              .slice(0, 3)
              .filter((x) => x && typeof x.title === 'string')
              .map((x) => ({
                title: String(x.title).trim(),
                category: String(x.category || 'World').trim(),
              }));
          }
        } catch {
          items = [];
        }
      }

      res.json({ items, updatedAt: new Date().toISOString() });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');
  const server = createServer(app);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Dedicated upgrade handler for Gemini 4 Live Audio (/ws/live) without interfering with Vite/proxy upgrades
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/ws/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof audioAi.live.connect>> | null = null;
    let closed = false;

    const sendClient = (payload: unknown) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeSession = () => {
      closed = true;
      try {
        liveSession?.close();
      } catch {
        // Ignore
      }
      liveSession = null;
    };

    clientWs.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          voiceName?: string;
          systemInstruction?: string;
          data?: string;
          text?: string;
        };

        if (msg.type === 'init') {
          if (!process.env.GEMINI_API_KEY) {
            sendClient({ type: 'error', message: 'Gemini API key missing on server.' });
            return;
          }

          if (liveSession) {
            try {
              liveSession.close();
            } catch {
              // Ignore
            }
          }

          const rawVoice = String(msg.voiceName || 'Charon');
          const voiceName = ALLOWED_VOICES.has(rawVoice) ? rawVoice : 'Charon';
          const systemInstruction =
            String(msg.systemInstruction || '').trim() ||
            'You are Core Coach, a real-time grounded masculine personal discipline and workout mentor. Speak naturally like a real human trainer in short encouraging conversational phrases. You help the user lock in their posture, reps, room habits, hydration, protein nutrition, screen discipline, and calm breathing.';

          liveSession = await audioAi.live.connect({
            // v5.4: the shared Live model id (AI_MODELS.live) — the relay used a literal id the SDK does not know.
            model: AI_MODELS.live,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              systemInstruction,
              inputAudioTranscription: {},
              outputAudioTranscription: {},
            },
            callbacks: {
              onopen: () => {
                if (!closed) sendClient({ type: 'ready' });
              },
              onmessage: (liveMsg: LiveServerMessage) => {
                if (closed) return;
                const sc = liveMsg.serverContent;
                if (!sc) return;

                if (sc.interrupted) {
                  sendClient({ type: 'interrupted' });
                }

                if (sc.inputTranscription?.text) {
                  sendClient({ type: 'input_text', text: sc.inputTranscription.text });
                }

                if (sc.outputTranscription?.text) {
                  sendClient({ type: 'output_text', text: sc.outputTranscription.text });
                }

                const parts = sc.modelTurn?.parts || [];
                for (const part of parts) {
                  if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith('audio/pcm')) {
                    sendClient({
                      type: 'audio',
                      data: part.inlineData.data,
                      mimeType: part.inlineData.mimeType,
                    });
                  }
                }

                if (sc.turnComplete) {
                  sendClient({ type: 'turn_complete' });
                }
              },
              onerror: (e: { message?: string }) => {
                if (!closed) {
                  sendClient({
                    type: 'error',
                    message: e?.message || 'Live voice session encountered a connection error.',
                  });
                }
              },
              onclose: () => {
                if (!closed) sendClient({ type: 'closed' });
              },
            },
          });
          return;
        }

        if (!liveSession) return;

        if (msg.type === 'audio' && msg.data) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.type === 'text' && msg.text) {
          liveSession.sendRealtimeInput({ text: msg.text });
        }
      } catch (err) {
        sendClient({
          type: 'error',
          message: err instanceof Error ? err.message : 'Live session error.',
        });
      }
    });

    clientWs.on('close', closeSession);
    clientWs.on('error', closeSession);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Core server + Live Voice WebSocket listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Core server:', err);
  process.exit(1);
});
