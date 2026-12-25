import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
vi.mock('../src/lib/image', () => ({
  createCanvas: (width: number, height: number) => ({ width, height, toDataURL: () => 'data:image/jpeg;base64,PAGE' }),
  context2d: () => new Proxy({}, { get: () => () => undefined, set: () => true }),
}));

const { forgetOutages, imagesOut, isGone, noteGone, noteImageAnswer, noteImageFailure } = await import('../src/lib/translate/outage');
const { checkPageReader, forgetStandIns, imageReader, imagesReadable, probeResult, replaceGone } = await import('../src/lib/translate/imagereader');
const { answerCap, isImagesOut, isModelGone, isSilent, listModels, noteSilent, proofModelFor, visionTranslate } = await import('../src/lib/translate/llm');
const { getSettings, updateSettings } = await import('../src/lib/settings');

const SECOND = 1000;
const MINUTE = 60 * SECOND;

beforeEach(() => {
  store.clear();
  forgetOutages();
  forgetStandIns();
  vi.useRealTimers();
});

describe('a provider that reads no image any more', () => {
  const model = 'ai.test|m';

  it('is left alone after two failures it explains, not after one', () => {
    noteImageFailure(model, true, 0);
    expect(imagesOut(model, 1)).toBe(false);
    // Two pages read at once fail at the same second: that is one failure.
    noteImageFailure(model, true, 200);
    expect(imagesOut(model, 300)).toBe(false);
    noteImageFailure(model, true, 5 * SECOND);
    expect(imagesOut(model, 6 * SECOND)).toBe(true);
    expect(imagesOut(model, 4 * MINUTE)).toBe(true);
    expect(imagesOut(model, 6 * MINUTE)).toBe(false);
  });

  it('is given more tries when the failure may come from the image', () => {
    for (const at of [0, 4, 19]) noteImageFailure(model, false, at * SECOND);
    expect(imagesOut(model, 20 * SECOND)).toBe(false);
    noteImageFailure(model, false, 25 * SECOND);
    expect(imagesOut(model, 26 * SECOND)).toBe(true);
  });

  it('is asked again now and then, less and less often', () => {
    noteImageFailure(model, true, 0);
    noteImageFailure(model, true, 5 * SECOND);
    // 5 minutes later one page tries it: still down, 10 minutes this time.
    const again = 5 * MINUTE + 10 * SECOND;
    expect(imagesOut(model, again)).toBe(false);
    noteImageFailure(model, true, again);
    expect(imagesOut(model, again + 9 * MINUTE)).toBe(true);
    expect(imagesOut(model, again + 11 * MINUTE)).toBe(false);
    // It answers: a failure later is a new story.
    noteImageAnswer(model);
    noteImageFailure(model, true, again + 12 * MINUTE);
    expect(imagesOut(model, again + 12 * MINUTE + 1)).toBe(false);
  });

  it('is not judged on failures far apart', () => {
    noteImageFailure(model, true, 0);
    noteImageFailure(model, true, 15 * MINUTE);
    expect(imagesOut(model, 15 * MINUTE + 1)).toBe(false);
  });

  it('no longer has a model for good', () => {
    noteGone(model);
    expect(isGone(model)).toBe(true);
    expect(imagesOut(model, 999 * MINUTE)).toBe(true);
  });
});

/** What each model does with an image; a text is always answered. */
type Way = 'reads' | 'screening' | 'error' | 'gone' | 'refuses' | 'misreads' | 'misplaces' | 'hangs';
const ways = new Map<string, Way>();
const asked: string[] = [];
let listed = 0;

const box = (x: number, y: number, w: number, h: number) => [(x / 800) * 1000, (y / 1400) * 1000, ((x + w) / 800) * 1000, ((y + h) / 1400) * 1000].map(Math.round);
const said = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] }), { status: 200 });
const pageOf = (way: Way) => ({
  source_language: 'en',
  bubbles: [
    { bbox_2d: way === 'misplaces' ? box(400, 700, 100, 60) : box(90, 150, 330, 60), text: way === 'misreads' ? 'HELP THEM' : 'Hello there', translation: 'SALUT' },
    { bbox_2d: box(360, 1180, 360, 60), text: 'SEE YOU\nSOON', translation: 'À BIENTÔT' },
  ],
});

beforeEach(() => {
  ways.clear();
  asked.length = 0;
  listed = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/models')) {
        listed++;
        return new Response(JSON.stringify({ data: [...ways.keys(), 'mistralai/mistral-large-4', 'nvidia/nemotron-3-ultra-550b-a55b'].map((id) => ({ id })) }), { status: 200 });
      }
      const { model, messages } = JSON.parse(String(init?.body)) as { model: string; messages: unknown };
      if (!JSON.stringify(messages).includes('"image_url"')) return said({ translations: [{ id: 1, text: 'BONJOUR' }] });
      asked.push(model);
      const way = ways.get(model) ?? 'refuses';
      if (way === 'screening') return new Response('{"error":{"message":"content safety screening is temporarily unavailable"}}', { status: 503 });
      if (way === 'error') return new Response('Internal server error', { status: 500 });
      if (way === 'gone') return new Response('{"status":404,"title":"Not Found","detail":"Function: Not found for account, model unavailable"}', { status: 404 });
      if (way === 'refuses') return new Response('{"error":"image input is not supported"}', { status: 415 });
      if (way === 'hangs') return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      return said(pageOf(way));
    }),
  );
});

const MAIN = 'nvidia/nemotron-3.5-super-vl';
const nvidia = () => ({ ...getSettings().llm, preset: 'nvidia', baseUrl: 'https://integrate.api.nvidia.com/v1', apiKey: 'nvapi-test', model: MAIN });
const key = (model: string) => `integrate.api.nvidia.com|${model}`;
const down = (model: string) => {
  noteImageFailure(key(model), true, Date.now() - 5 * SECOND);
  noteImageFailure(key(model), true, Date.now());
};

describe('the model that reads the images', () => {
  beforeEach(() => updateSettings({ llm: nvidia(), ocrEngine: 'vision' }));

  it('is the one of Réglages while it reads', async () => {
    expect((await imageReader()).model).toBe(MAIN);
    expect(imagesReadable()).toBe(true);
    expect(listed).toBe(0);
  });

  it('is put aside by its own refusals, and another one of the account stands in', async () => {
    ways.set(MAIN, 'screening').set('qwen/qwen4-35b-a3b', 'misplaces').set('minimaxai/minimax-m3.1-flash', 'reads').set('stepfun-ai/step-5-preview', 'misreads');
    // (In the past: the pace of the requests is kept from one test to the next.)
    const start = Date.now() - 30 * MINUTE;
    vi.useFakeTimers({ now: start, toFake: ['Date'] });
    for (const after of [0, 4]) {
      vi.setSystemTime(start + after * SECOND);
      await expect(visionTranslate('data:image/jpeg;base64,P', 'en', 'fr', undefined, nvidia())).rejects.toThrow(/503/);
    }
    expect(imagesReadable()).toBe(false);
    asked.length = 0;
    // Two pages at once: looked for once.
    const [one, two] = await Promise.all([imageReader(), imageReader()]);
    expect(one).toMatchObject({ model: 'minimaxai/minimax-m3.1-flash', preset: 'nvidia', apiKey: 'nvapi-test' });
    expect(two.model).toBe(one.model);
    expect(listed).toBe(1);
    expect(asked.sort()).toEqual(['minimaxai/minimax-m3.1-flash', 'qwen/qwen4-35b-a3b', 'stepfun-ai/step-5-preview']);
    expect(imagesReadable()).toBe(true);
    // The choice of Réglages does not move, and is taken back once the outage is over.
    expect(getSettings().llm.model).toBe(MAIN);
    vi.setSystemTime(start + 6 * MINUTE);
    expect((await imageReader()).model).toBe(MAIN);
  });

  it('is looked for no further when the provider reads no image at all', async () => {
    for (const id of ['qwen/qwen4-35b-a3b', 'minimaxai/minimax-m3.1-flash', 'stepfun-ai/step-5-preview', 'thinkingmachines/inkling-2-small', 'thinkingmachines/inkling-2-mini']) ways.set(id, 'screening');
    down(MAIN);
    const err = await imageReader().catch((e: unknown) => e);
    expect(isImagesOut(err)).toBe(true);
    expect(isModelGone(err)).toBe(false);
    expect((err as { retryable?: boolean }).retryable).toBe(false);
    expect(asked).toHaveLength(3);
    // Known for the pages that follow: nothing more is asked.
    expect(isImagesOut(await imageReader().catch((e: unknown) => e))).toBe(true);
    expect(asked).toHaveLength(3);
    expect(imagesReadable()).toBe(false);
  });

  it('is looked for again once the one standing in fails too', async () => {
    ways.set('qwen/qwen4-35b-a3b', 'reads').set('minimaxai/minimax-m3.1-flash', 'gone').set('stepfun-ai/step-5-preview', 'gone').set('thinkingmachines/inkling-2-small', 'reads');
    down(MAIN);
    expect((await imageReader()).model).toBe('qwen/qwen4-35b-a3b');
    down('qwen/qwen4-35b-a3b');
    expect((await imageReader()).model).toBe('thinkingmachines/inkling-2-small');
  });

  it('is never looked for where a model may be billed', async () => {
    updateSettings({ llm: { ...nvidia(), preset: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' } });
    ways.set('qwen/qwen4-35b-a3b', 'reads');
    const model = `openrouter.ai|${MAIN}`;
    noteImageFailure(model, true, Date.now() - 5 * SECOND);
    noteImageFailure(model, true, Date.now());
    expect(isImagesOut(await imageReader().catch((e: unknown) => e))).toBe(true);
    expect(listed + asked.length).toBe(0);
  });

  it('stops at once when the reader stops', async () => {
    down(MAIN);
    ways.set('qwen/qwen4-35b-a3b', 'hangs');
    const ctrl = new AbortController();
    const wait = imageReader(ctrl.signal);
    setTimeout(() => ctrl.abort(), 20);
    await expect(wait).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('is replaced for good when the provider no longer has it', async () => {
    ways.set(MAIN, 'gone').set('qwen/qwen4-35b-a3b', 'reads');
    const err = await visionTranslate('data:image/jpeg;base64,P', 'en', 'fr', undefined, nvidia()).catch((e: unknown) => e);
    expect(isModelGone(err)).toBe(true);
    expect(await replaceGone(true)).toBe('qwen/qwen4-35b-a3b');
    expect(getSettings().llm).toMatchObject({ model: 'qwen/qwen4-35b-a3b', preset: 'nvidia', apiKey: 'nvapi-test' });
    // A second page, stopped by the same refusal: the new one is there already.
    expect(await replaceGone(true)).toBe('qwen/qwen4-35b-a3b');
  });

  it('says to choose another one when nobody replaces it', async () => {
    ways.set('qwen/qwen4-35b-a3b', 'gone');
    noteGone(key(MAIN));
    expect(await replaceGone(true)).toBeUndefined();
    const err = await imageReader().catch((e: unknown) => e);
    expect(isModelGone(err)).toBe(true);
    expect(isImagesOut(err)).toBe(false);
    expect((err as { fatal?: boolean }).fatal).toBe(true);
    expect(getSettings().llm.model).toBe(MAIN);
  });
});

describe('the test page', () => {
  beforeEach(() => updateSettings({ llm: nvidia(), ocrEngine: 'vision' }));

  it('tells why a model does not do', async () => {
    const why: [Way, string | undefined][] = [
      ['reads', undefined],
      ['misreads', 'texts'],
      ['misplaces', 'places'],
      ['screening', 'out'],
      ['error', 'out'],
      ['gone', 'gone'],
      ['refuses', 'refused'],
    ];
    for (const [way, expected] of why) {
      ways.set(`test/${way}`, way);
      const got = await checkPageReader(nvidia(), `test/${way}`);
      expect([way, got.ok, got.why]).toEqual([way, expected === undefined, expected]);
    }
    ways.set('test/hangs', 'hangs');
    expect(await checkPageReader(nvidia(), 'test/hangs', 30)).toMatchObject({ ok: false, why: 'slow' });
  });

  it('takes its texts however they are cut or written, in their bubbles only', () => {
    const at = (x: number, y: number, w: number, h: number): [number, number, number, number] => [(y / 1400) * 1000, (x / 800) * 1000, ((y + h) / 1400) * 1000, ((x + w) / 800) * 1000];
    const two = { box: at(360, 1180, 360, 60), text: 'See you soon!', translation: '' };
    expect(probeResult([{ box: at(60, 120, 400, 120), text: 'HELLO\nTHERE', translation: '' }, two])).toBe('ok');
    expect(probeResult([{ box: at(60, 480, 400, 120), text: 'HELLO THERE', translation: '' }, two])).toBe('places');
    expect(probeResult([two])).toBe('texts');
  });
});

describe('the models of the account', () => {
  it('knows those that read images from their names', async () => {
    const images = ['qwen/qwen4-35b-a3b', 'minimaxai/minimax-m3.1-flash', 'stepfun-ai/step-5-preview', 'thinkingmachines/inkling-2-small', 'thinkingmachines/inkling-2-mini', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', MAIN];
    for (const id of images) ways.set(id, 'reads');
    const list = await listModels(nvidia());
    expect(images.filter((id) => !list.find((m) => m.id === id)?.vision)).toEqual([]);
    expect(list.find((m) => m.id === 'nvidia/nemotron-3-ultra-550b-a55b')?.vision).toBe(false);
  });

  it('sets aside a text model that did not answer', async () => {
    const first = await proofModelFor(nvidia());
    expect(first).toBeDefined();
    noteSilent(first!);
    expect(isSilent(first!)).toBe(true);
    const second = await proofModelFor(nvidia());
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    expect(isSilent(first!, Date.now() + 7 * 60 * MINUTE)).toBe(false);
  });
});

describe('the length of an answer', () => {
  it('follows the texts seen on the image', () => {
    expect(answerCap(undefined, 6000)).toBe(6000);
    expect(answerCap(1, 6000)).toBe(2000);
    expect(answerCap(12, 6000)).toBe(3840);
    expect(answerCap(60, 6000)).toBe(6000);
  });
});
