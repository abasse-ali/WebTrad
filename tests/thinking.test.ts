import { afterEach, describe, expect, it, vi } from 'vitest';
import { chat, noThinking } from '../src/lib/translate/llm';

const nvidia = (model: string) => ({ preset: 'nvidia', baseUrl: 'https://integrate.api.nvidia.com/v1', apiKey: 'nvapi-test', model });
type Sent = { model: string; max_tokens?: number; chat_template_kwargs?: Record<string, unknown> };

/** A provider that streams its answer, after the thoughts of the models that think, and refuses the option of others. */
function provider(thinks: string[], refuses: string[] = []): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Sent;
      sent.push(body);
      if (body.chat_template_kwargs && refuses.includes(body.model)) return new Response('{"error":"chat_template_kwargs: extra inputs are not permitted"}', { status: 400 });
      const pieces = [...(thinks.includes(body.model) ? [{ reasoning_content: 'Let me look at this page…' }] : []), { content: 'OK' }];
      return new Response([...pieces.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}`), 'data: [DONE]'].join('\n\n'), { status: 200 });
    }),
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe('models that think before they answer', () => {
  it('are asked not to, or to think less when they cannot do without', () => {
    expect(noThinking(nvidia('nvidia/nemotron-3.5-super-vl')).chat_template_kwargs).toEqual({ enable_thinking: false, thinking: false });
    for (const model of ['minimaxai/minimax-m3.1-flash', 'thinkingmachines/inkling-2-small', 'stepfun-ai/step-5-preview'])
      expect(noThinking(nvidia(model)).chat_template_kwargs).toMatchObject({ reasoning_effort: 'low' });
  });

  it('are left room for their thoughts, once seen', async () => {
    const sent = provider(['a/thinker']);
    for (const model of ['a/thinker', 'a/thinker', 'a/quick', 'a/quick']) expect(await chat(nvidia(model), [{ role: 'user', content: 'x' }], undefined, 630)).toBe('OK');
    expect(sent.map((s) => s.max_tokens)).toEqual([630, 3630, 630, 630]);
  });

  it('that refuse the option do not turn it off for the others', async () => {
    const sent = provider([], ['b/strict']);
    expect(await chat(nvidia('b/strict'), [{ role: 'user', content: 'x' }])).toBe('OK');
    expect(await chat(nvidia('b/strict'), [{ role: 'user', content: 'x' }])).toBe('OK');
    expect(await chat(nvidia('b/other'), [{ role: 'user', content: 'x' }])).toBe('OK');
    // Refused, asked again without it, then never with it for that model.
    expect(sent.map((s) => [s.model, Boolean(s.chat_template_kwargs)])).toEqual([['b/strict', true], ['b/strict', false], ['b/strict', false], ['b/other', true]]);
  });
});
