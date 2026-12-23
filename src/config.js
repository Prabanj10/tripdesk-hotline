// All settings come from environment variables (see .env.example). Nothing secret is committed.
import { fileURLToPath } from 'node:url';
import { parseDate } from './booking.js';

const local = (p) => fileURLToPath(new URL(p, import.meta.url));

export function loadConfig(env = process.env) {
  const publicUrl = (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  return {
    port: Number(env.PORT) || 8080,
    publicUrl, // e.g. https://abc123.ngrok.app; if empty, the Host header of each request is used
    anthropic: {
      apiKey: env.ANTHROPIC_API_KEY || '',
      model: env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
      baseURL: env.ANTHROPIC_BASE_URL || undefined,
    },
    twilio: {
      authToken: env.TWILIO_AUTH_TOKEN || '', // when set, every webhook and WebSocket upgrade is signature-checked
    },
    voice: {
      language: env.CR_LANGUAGE || 'en-US',
      ttsProvider: env.CR_TTS_PROVIDER || '', // Google, Amazon or ElevenLabs; empty = Twilio default
      voice: env.CR_VOICE || '',
      transcriptionProvider: env.CR_STT_PROVIDER || '',
    },
    humanAgentNumber: env.HUMAN_AGENT_NUMBER || '', // E.164; if empty, transfers end with a callback promise
    demoCallerPhone: env.DEMO_CALLER_PHONE || '',
    demoNow: env.DEMO_NOW ? parseDate(env.DEMO_NOW) : null,
    silenceMs: env.SILENCE_MS !== undefined && env.SILENCE_MS !== '' ? Number(env.SILENCE_MS) : 15000,
    tripsFile: env.TRIPS_FILE || local('../data/trips.json'),
    ticketsDir: env.TICKETS_DIR || local('../data/tickets'),
    maxConcurrentCalls: Number(env.MAX_CONCURRENT_CALLS) || 3,
    maxCallMinutes: Number(env.MAX_CALL_MINUTES) || 8,
    liveViewToken: env.LIVE_VIEW_TOKEN || '', // enables /live?token=... (real-time transcript view for demos)
    displayPhone: env.DISPLAY_PHONE || '',
  };
}
