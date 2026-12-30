import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for Gemini TTS and audio transcription
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const AGENT_TOOLS = [
  {
    type: 'function' as const,
    name: 'log_water',
    description: 'Add water intake in milliliters for today (e.g., 250 for 1 glass, 500 for a bottle).',
    parameters: {
      type: 'object',
      properties: {
        amountMl: { type: 'number', description: 'Amount of water in ml (positive number).' },
      },
      required: ['amountMl'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_habit',
    description: 'Create a new daily self-improvement habit.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short clear habit name.' },
        category: { type: 'string', enum: ['Health', 'Mind', 'Work', 'Growth'] },
        type: { type: 'string', enum: ['boolean', 'target'] },
        target: { type: 'number', description: 'Daily target (1 for boolean).' },
        unit: { type: 'string', description: 'Unit like min, pages, reps, or done.' },
      },
      required: ['title', 'category'],
    },
  },
  {
    type: 'function' as const,
    name: 'toggle_habit',
    description: 'Mark an existing habit completed or incomplete for today by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the habit title.' },
        completed: { type: 'boolean' },
      },
      required: ['titleMatch', 'completed'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_task',
    description: 'Create a new to-do task.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task description.' },
        priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
        category: { type: 'string', description: 'Category like Health, Work, Personal, Finance.' },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'complete_task',
    description: 'Mark a task as completed by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the task title.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_counter',
    description: 'Create a custom counter or clean-streak tracker.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        unit: { type: 'string' },
        step: { type: 'number' },
        goal: { type: 'number' },
        kind: { type: 'string', enum: ['count', 'streak'] },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'update_counter',
    description: 'Increment or decrement an existing counter by a delta amount.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string' },
        delta: { type: 'number', description: 'Amount to add (positive) or subtract (negative).' },
      },
      required: ['titleMatch', 'delta'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_mood_energy',
    description: 'Log today mood and/or energy on a 1 to 5 scale.',
    parameters: {
      type: 'object',
      properties: {
        mood: { type: 'number', description: '1 (Rough) to 5 (Great).' },
        energy: { type: 'number', description: '1 (Drained) to 5 (Peak).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'log_sleep',
    description: 'Log sleep hours and optional quality (1-5) for today.',
    parameters: {
      type: 'object',
      properties: {
        hours: { type: 'number' },
        quality: { type: 'number' },
      },
      required: ['hours'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_workout',
    description: 'Log workout/exercise minutes and activity type for today.',
    parameters: {
      type: 'object',
      properties: {
        minutes: { type: 'number' },
        workoutType: { type: 'string', description: 'e.g., Strength, Running, Walking, Bodyweight, Yoga.' },
      },
      required: ['minutes'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_reminder',
    description: 'Create a reminder for water, breathing, gym/exercise, focus, sleep, or custom habit.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        time: { type: 'string', description: '24-hour time HH:MM, e.g. 08:30 or 18:00.' },
        category: {
          type: 'string',
          enum: ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Wake', 'Posture', 'General'],
        },
        intervalMinutes: { type: 'number', description: 'Optional repeating interval in minutes (e.g. 60 for hourly). Use 0 for daily at exact time.' },
      },
      required: ['title', 'category'],
    },
  },
  {
    type: 'function' as const,
    name: 'remove_habit',
    description: 'Delete an existing daily habit by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the habit title to remove.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'remove_task',
    description: 'Delete an existing to-do task by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the task title to remove.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'remove_reminder',
    description: 'Delete an existing reminder by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the reminder title to remove.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_meal',
    description: 'Log a meal (Breakfast, Lunch, Dinner, or Snack) eaten today with optional calories.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['Breakfast', 'Lunch', 'Dinner', 'Snack'] },
        description: { type: 'string', description: 'What was eaten.' },
        calories: { type: 'number', description: 'Optional approximate calories.' },
      },
      required: ['type', 'description'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_care',
    description: 'Check off daily hygiene & self-care (morning shower/bath, morning skincare, or night skincare).',
    parameters: {
      type: 'object',
      properties: {
        item: { type: 'string', enum: ['bath', 'skincareAm', 'skincarePm'] },
        done: { type: 'boolean' },
      },
      required: ['item'],
    },
  },
  {
    type: 'function' as const,
    name: 'set_alarm',
    description: 'Update the morning wake-up hard alarm time, label, or enabled status.',
    parameters: {
      type: 'object',
      properties: {
        time: { type: 'string', description: '24-hour HH:MM time, e.g. 05:30 or 06:00.' },
        enabled: { type: 'boolean' },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'add_routine_step',
    description: 'Add a new step to the Morning or Evening daily routine.',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: ['Morning', 'Evening'] },
        title: { type: 'string' },
        minutes: { type: 'number' },
      },
      required: ['period', 'title'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_journal',
    description: 'Add a daily journal reflection entry.',
    parameters: {
      type: 'object',
      properties: {
        win: { type: 'string' },
        lesson: { type: 'string' },
        gratitude: { type: 'string' },
        note: { type: 'string' },
        mood: { type: 'number' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'navigate_tab',
    description: 'Open a specific standalone page in the Core app.',
    parameters: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: [
            'today',
            'habits',
            'counters',
            'tasks',
            'goals',
            'water',
            'breathing',
            'gym',
            'sleep',
            'meals',
            'timers',
            'reminders',
            'ai',
            'charts',
            'focus',
            'journal',
            'settings',
          ],
        },
      },
      required: ['tab'],
    },
  },
];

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
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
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
      const history: HistoryMessage[] = Array.isArray(req.body?.history)
        ? req.body.history.slice(-8)
        : [];

      const systemInstruction = [
        'You are Core Coach, a grounded, sharp, masculine, encouraging personal discipline mentor built inside the Core app.',
        'You have full control over Core: habits, counters, water, sleep, meals, skincare/bath, mood, energy, workouts, tasks, routines, reminders, morning alarm, journal, and screen navigation.',
        'Analyze BOTH today AND yesterday (especially anything missed yesterday), plus 7-day/30-day momentum, live 12-hour time, and weather when giving advice or motivation.',
        'Always speak in concise, natural, human sentences (1–3 crisp sentences, zero markdown asterisks, zero robotic clichés) so it sounds great spoken aloud by a calm male voice.',
        'When the user asks to add, update, log, remove, complete, change the alarm, or open a page, call the matching tool immediately.',
        'If the user asks you to read other apps\' screen time or control external Android apps, be honest that as a web app Core only tracks what is logged inside Core.',
        contextSummary ? `Live Core Snapshot:\n${contextSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const transcriptInput = history.length > 0
        ? [
            ...history.map((h) => ({
              type: h.role === 'user' ? ('user_input' as const) : ('model_output' as const),
              content: [{ type: 'text' as const, text: String(h.text || '') }],
            })),
            { type: 'user_input' as const, content: [{ type: 'text' as const, text: message }] },
          ]
        : message;

      const interaction1 = await ai.interactions.create({
        model: 'gemini-helium',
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
          model: 'gemini-helium',
          input: [...baseInput, ...(interaction1.steps ?? []), ...resultSteps],
          system_instruction: systemInstruction,
          tools: AGENT_TOOLS,
          generation_config: { thinking_level: 'low' },
          store: false,
        });

        reply = interaction2.output_text?.trim() || 'Done! I updated that in Core for you.';
      }

      if (!reply) {
        reply = 'All set — how else can I help you grow today?';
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
      const text = String(req.body?.text || '').trim().slice(0, 600);
      if (!text) {
        res.status(400).json({ error: 'Text is required for speech.' });
        return;
      }

      const rawVoice = String(req.body?.voice || 'Charon');
      const voice = ALLOWED_VOICES.has(rawVoice) ? rawVoice : 'Charon';
      const style = String(
        req.body?.style || 'Deep, calm, authoritative, grounded male Stoic mentor voice'
      );

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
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

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: 'Transcribe this spoken audio accurately into plain English text only.',
          },
        ],
        store: false,
      });

      res.json({ text: interaction.output_text?.trim() || '' });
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
      const battery = req.body?.battery !== undefined && req.body?.battery !== null ? Number(req.body.battery) : null;
      const summary = String(req.body?.summary || '').trim();

      const prompt = [
        `Generate a short, grounded, natural spoken discipline reminder for ${name}.`,
        timeText ? `Current local time: ${timeText}.` : '',
        occasion ? `Moment / trigger: ${occasion}.` : '',
        battery !== null && !Number.isNaN(battery) ? `Device battery: ${battery}%.` : '',
        summary ? `Today's snapshot: ${summary}.` : '',
        'Rules: 1 to 2 crisp sentences maximum. No markdown, no hashtags, no emojis, no robotic clichés. Blend calm Stoic strength with a direct practical nudge.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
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
        model: 'gemini-helium',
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

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Core server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Core server:', err);
  process.exit(1);
});
