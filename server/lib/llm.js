// Language model access. Groq runs the text work, Gemini is the backup and also reads images.
import Groq from 'groq-sdk';
import { GoogleGenAI } from '@google/genai';
import { jsonrepair } from 'jsonrepair';
import config from './config.js';

let groq = null;
let gemini = null;
if (config.ai.groqKey) groq = new Groq({ apiKey: config.ai.groqKey, timeout: 120_000, maxRetries: 1 });
if (config.ai.geminiKey) gemini = new GoogleGenAI({ apiKey: config.ai.geminiKey });

// Tests swap the models out with setTestModel(fn). fn receives { role, system, user, images }.
let testModel = null;
export function setTestModel(fn) {
  testModel = fn;
}

// How hard each agent thinks. The orchestrator gets the most reasoning because every other agent depends on it.
const EFFORT = { orchestrator: 'medium', refinement: 'low', content: 'low' };

// Free tiers limit tokens per minute per provider, so the work is spread: the orchestrator
// reasons on Groq's strongest model, and the other agents start on Gemini. Each falls back to the other.
const GROQ_FIRST = new Set(['orchestrator']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A short, readable reason for a failed model call, without account details. */
function reason(provider, err) {
  const status = err?.status || err?.code;
  const text = String(err?.message || err);
  if (status === 429 || /429|rate limit|quota|RESOURCE_EXHAUSTED/i.test(text)) return `${provider} free tier limit reached for now`;
  if (/JSON/i.test(text)) return `${provider} returned text that was not valid JSON`;
  return `${provider}: ${text.split('\n')[0].slice(0, 160)}`;
}

/** Seconds to wait from a rate limit error, when the provider says so and it is short. */
function retryAfter(err) {
  const header = Number(err?.headers?.get?.('retry-after') || err?.headers?.['retry-after']);
  if (header) return header;
  const m = String(err?.message || '').match(/try again in ([\d.]+)s/i);
  return m ? Number(m[1]) : 0;
}

export function parseJson(text) {
  const cleaned = String(text || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const body = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  try {
    return JSON.parse(body);
  } catch {
    // Models sometimes leave a trailing comma or an unquoted key; repair it rather than fail the step.
    try {
      return JSON.parse(jsonrepair(body));
    } catch {
      throw new Error('The model did not return valid JSON');
    }
  }
}

async function callGroq({ role, system, user, temperature }) {
  const isReasoning = config.ai.groqModel.startsWith('openai/gpt-oss');
  const base = {
    model: config.ai.groqModel,
    temperature,
    ...(isReasoning ? { reasoning_effort: EFFORT[role] || 'low', include_reasoning: false } : {}),
    max_completion_tokens: 16000,
    messages: [
      { role: 'system', content: `${system}\n\nReply with one JSON object only.` },
      { role: 'user', content: user },
    ],
  };
  try {
    const res = await groq.chat.completions.create({ ...base, response_format: { type: 'json_object' } });
    return res.choices[0].message.content;
  } catch (err) {
    // Some models refuse JSON mode or fail its validation; ask again without it and parse the text.
    if (err.status !== 400) throw err;
    const res = await groq.chat.completions.create(base);
    return res.choices[0].message.content;
  }
}

async function callGemini({ system, user, temperature, images = [], model }) {
  const parts = [{ text: user }];
  for (const img of images) {
    parts.push({ inlineData: { mimeType: img.mime || 'image/jpeg', data: img.buffer.toString('base64') } });
  }
  const res = await gemini.models.generateContent({
    model: model || config.ai.geminiModel,
    contents: [{ role: 'user', parts }],
    config: { systemInstruction: system, temperature, responseMimeType: 'application/json' },
  });
  return res.text;
}

/**
 * Ask a model for a JSON object.
 * @param {{role?: string, system: string, user: string, temperature?: number}} req
 * @returns {Promise<{data: object, provider: string}>}
 */
export async function askJson({ role = 'agent', system, user, temperature = 0.4 }) {
  if (testModel) return { data: await testModel({ role, system, user, images: [] }), provider: 'test' };
  if (!groq && !gemini) throw new Error('No language model key is set. Add GROQ_API_KEY or GEMINI_API_KEY.');
  const callers = [];
  const useGroq = groq && { name: 'Groq', run: () => callGroq({ role, system, user, temperature }) };
  const useGemini = gemini && { name: 'Gemini', run: () => callGemini({ system, user, temperature }) };
  if (GROQ_FIRST.has(role)) callers.push(useGroq, useGemini);
  else callers.push(useGemini, useGroq);
  const errors = [];
  for (const caller of callers.filter(Boolean)) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return { data: parseJson(await caller.run()), provider: caller.name.toLowerCase() };
      } catch (err) {
        const wait = retryAfter(err);
        // A short wait on a rate limit is cheaper than failing the step.
        if (attempt === 0 && wait > 0 && wait <= 25) {
          await sleep(wait * 1000 + 500);
          continue;
        }
        if (attempt === 0 && /valid JSON/.test(err.message)) continue;
        errors.push(reason(caller.name, err));
        break;
      }
    }
  }
  const error = new Error(errors.join('; '));
  if (errors.every((e) => e.includes('limit reached'))) error.rateLimited = true;
  throw error;
}

/**
 * Ask a model that can see images. Returns null when no vision model is set up,
 * so callers can fall back to checks that do not need one.
 */
export async function askVision({ role = 'agent', system, user, images, temperature = 0.2 }) {
  if (testModel) {
    const data = await testModel({ role, system, user, images });
    return data ? { data, provider: 'test' } : null;
  }
  if (!gemini) return null;
  try {
    const text = await callGemini({ system, user, temperature, images, model: config.ai.visionModel });
    return { data: parseJson(text), provider: 'gemini' };
  } catch (err) {
    return { error: reason('Gemini', err) };
  }
}

export function aiReady() {
  return Boolean(testModel || groq || gemini);
}

export function visionReady() {
  return Boolean(testModel || gemini);
}
