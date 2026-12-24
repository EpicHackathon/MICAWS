import { processingChoice, type ProcessingStatus } from '../src/shared/processing.js';
import { createHandler } from './process.js';
import { createSummaryHandler } from './summary.js';
import { createTranslationHandler } from './translate.js';
import { createCorrectionHandler } from './correction.js';

const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error: string, status = 400) => reply({ error, retryable: false }, status);
const localName = (name: string) => name.length > 0 && name.length <= 200 && !/(?:^|[:/\-])cloud(?:$|[:/\-])/i.test(name);
const sample = {
  newSegments: [{ time: 0, speaker: null, text: 'The team chose Friday for launch. Alex will send the budget on Monday.' }],
  previousState: { nodes: [], edges: [], actionItems: [] },
};

// Only the host can configure credentials and the Ollama address. Never change
// process.env or let one tab select the provider for another tab.
export function createProcessingHandler(env: NodeJS.ProcessEnv) {
  const mock = env.MEETING_MOCK === 'true' || env.AI_PROVIDER === 'mock';
  const provider = mock ? 'mock' : env.AI_PROVIDER === 'ollama' ? 'ollama' : 'gemini';
  const gemini = !mock && !!env.GEMINI_API_KEY?.trim() && env.ALLOW_EXTERNAL_AI !== 'false'
    && (provider === 'gemini' || env.ALLOW_EXTERNAL_AI === 'true');
  const base = (env.OLLAMA_URL?.trim() || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const localEndpoint = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(base);
  const enabled = !mock && (localEndpoint || provider === 'ollama');
  const cloud = { ...env, AI_PROVIDER: 'gemini' };
  const cloudHandlers = handlers(cloud);
  let testing = false;

  async function models(): Promise<string[]> {
    // A busy CPU can take several seconds to page Ollama back in.
    const r = await fetch(base + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw Error();
    const result = await r.json();
    if (!Array.isArray(result.models)) throw Error();
    return result.models.flatMap((m: Record<string, unknown>) =>
      typeof m?.name === 'string' && localName(m.name) && !m.remote_host && !m.remote_model ? [m.name] : []);
  }

  return async (request: Request) => {
    if (request.method !== 'POST') return fail('Use POST.', 405);
    const body = await request.json().catch(() => null);
    if (body?.action === 'status') {
      const info: ProcessingStatus = {
        provider, gemini, localEndpoint, models: [], ollama: enabled ? 'offline' : 'disabled',
        model: env.OLLAMA_MODEL?.trim() || 'qwen3:8b', incremental: env.OLLAMA_INCREMENTAL === 'true',
      };
      if (enabled) {
        try { info.models = await models(); info.ollama = 'connected'; }
        catch { /* The rest of the settings remain available. */ }
      }
      return reply(info);
    }

    const selected = processingChoice.safeParse(body?.choice);
    if (!selected.success || mock) return fail('AI selection unavailable. Check AI & Processing.', 403);
    const choice = selected.data;
    const action = body.action;
    if (!['process', 'summary', 'translate', 'correction', 'test'].includes(action)) return fail('Unknown AI action.');
    let routes = cloudHandlers;
    if (choice.provider === 'gemini') {
      if (!gemini || action === 'test') return fail('Gemini is unavailable for this request.', 403);
    } else {
      if (!enabled || !localName(choice.model)) return fail('Choose a locally installed model.', 403);
      if (!localEndpoint && !choice.serverConfirmed && action !== 'test')
        return fail('Ollama is on another server. Confirm the change in AI & Processing.', 403);
      try {
        if (!(await models()).includes(choice.model)) return fail('Model no longer installed. Refresh AI & Processing.', 409);
        const model = await fetch(base + '/api/show', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({model: choice.model}),
          signal: AbortSignal.timeout(5000), redirect: 'error',
        });
        if (!model.ok) throw Error();
        const meta = await model.json();
        if (meta.remote_model || meta.remote_host) return fail('Cloud-backed Ollama models are unavailable.', 403);
        if (Array.isArray(meta.capabilities) && !meta.capabilities.includes('completion')) return fail('Choose a text generation model.', 409);
      } catch {
        return reply({error: 'Ollama is unavailable. Start it and retry. No switch to Gemini was made.'}, 503);
      }
      routes = handlers({ ...env, AI_PROVIDER: 'ollama', OLLAMA_MODEL: choice.model, OLLAMA_INCREMENTAL: String(choice.incremental) });
    }

    if (action !== 'test') return routes[action as keyof typeof routes](post(body.input));
    if (testing) return fail('A performance test is already running.', 409);
    testing = true;
    try {
      const start = performance.now();
      const result = await routes.process(post({ ...sample, liveAppend: true }));
      if (!result.ok) return result;
      const state = await result.json();
      if (!state.nodes?.length) return fail('The model returned an empty map. Try another model.', 502);
      const ms = Math.round(performance.now() - start);
      return reply({ ms, capturedTask: state.actionItems.some((a: {text:string}) => /Alex/i.test(a.text) && /budget/i.test(a.text)) });
    } finally { testing = false; }
  };
}

function post(input: unknown) {
  return new Request('http://localhost', { method: 'POST', body: JSON.stringify(input) });
}
function handlers(env: NodeJS.ProcessEnv) {
  return {
    process: createHandler({env}), summary: createSummaryHandler({env}),
    translate: createTranslationHandler({env}), correction: createCorrectionHandler(env),
  };
}
export default { fetch: createProcessingHandler(process.env) };
