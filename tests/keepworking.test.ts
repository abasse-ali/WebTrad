import { describe, expect, it } from 'vitest';
import { isProcessing, keepWorking, setProcessing } from '../src/lib/keepalive';

describe('keeping the app working', () => {
  it('goes on while anything still needs it', () => {
    expect(isProcessing()).toBe(false);
    // The rest of a series downloading, and a chapter translated meanwhile.
    keepWorking('batch', true);
    setProcessing(true);
    setProcessing(false);
    // The chapter done: the download still keeps the app running.
    expect(isProcessing()).toBe(true);
    keepWorking('batch', false);
    expect(isProcessing()).toBe(false);
  });
});
