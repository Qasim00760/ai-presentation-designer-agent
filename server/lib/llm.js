// Language model access. Groq runs the text work, Gemini is the backup and also reads images.
import Groq from 'groq-sdk';
import { GoogleGenAI } from '@google/genai';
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
const EFFORT = { orchestrator: 'high', refinement: 'medium', content: 'medium' };

export function parseJson(text) {
  const cleaned = String(text || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error('The model did not return valid JSON');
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
  const errors = [];
  if (groq) {
    try {
      return { data: parseJson(await callGroq({ role, system, user, temperature })), provider: 'groq' };
    } catch (err) {
      errors.push(`Groq: ${err.message}`);
    }
  }
  if (gemini) {
    try {
      return { data: parseJson(await callGemini({ system, user, temperature })), provider: 'gemini' };
    } catch (err) {
      errors.push(`Gemini: ${err.message}`);
    }
  }
  if (!groq && !gemini) throw new Error('No language model key is set. Add GROQ_API_KEY or GEMINI_API_KEY.');
  throw new Error(errors.join(' | '));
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
    return { error: err.message };
  }
}

export function aiReady() {
  return Boolean(testModel || groq || gemini);
}

export function visionReady() {
  return Boolean(testModel || gemini);
}
