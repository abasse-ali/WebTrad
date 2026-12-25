import { beforeEach, describe, expect, it } from 'vitest';
import { UNATTENDED_MAX, arrived, getSleep, noteTouch, openedByVoice, readOn, setSleep, sleepDue, sleepIn, unattended } from '../src/lib/voicerun';

beforeEach(() => {
  setSleep(null);
  noteTouch();
});

describe('reading on from one chapter to the next', () => {
  it('only the chapter opened by the voice starts by itself, once', () => {
    readOn('b');
    expect(openedByVoice('a')).toBe(false);
    expect(openedByVoice('b')).toBe(true);
    arrived('b');
    expect(openedByVoice('b')).toBe(false);
  });

  it('asks after many chapters without a touch', () => {
    for (let i = 0; i < UNATTENDED_MAX; i++) {
      expect(unattended()).toBe(false);
      readOn(`c${i}`);
    }
    expect(unattended()).toBe(true);
    noteTouch();
    expect(unattended()).toBe(false);
  });
});

describe('the sleep timer', () => {
  it('is due once its time is over, not before', () => {
    expect(sleepDue()).toBe(false);
    sleepIn(15, 1000);
    expect(sleepDue(1000 + 14 * 60_000)).toBe(false);
    expect(sleepDue(1000 + 15 * 60_000)).toBe(true);
  });

  it('at the end of the chapter has no time', () => {
    setSleep('chapter');
    expect(getSleep()).toBe('chapter');
    expect(sleepDue(Number.MAX_SAFE_INTEGER)).toBe(false);
  });
});
