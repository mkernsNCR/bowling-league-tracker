import { describe, expect, it, vi } from 'vitest';
import { batchProcess, batchProcessWithSSE } from '../server/replit_integrations/batch/utils';

const options = { retries: 2, minTimeout: 0, maxTimeout: 0 };

describe('batch retry handling', () => {
  it('aborts non-rate-limit errors with the original error', async () => {
    const error = new Error('Invalid input');
    const processor = vi.fn().mockRejectedValue(error);
    await expect(batchProcess([1], processor, options)).rejects.toBe(error);
    expect(processor).toHaveBeenCalledTimes(1);
  });

  it('retries rate limits and preserves result order', async () => {
    let attempts = 0;
    const result = await batchProcess([1, 2], async (item) => {
      if (item === 1 && attempts++ === 0) throw new Error('429 rate limit');
      return item * 10;
    }, options);
    expect(result).toEqual([10, 20]);
    expect(attempts).toBe(2);
  });

  it('retries SSE rate limits using the error inside the retry context', async () => {
    const processor = vi.fn().mockRejectedValueOnce(new Error('429 rate limit')).mockResolvedValue('done');
    const events: unknown[] = [];
    expect(await batchProcessWithSSE([1], processor, event => events.push(event), options)).toEqual(['done']);
    expect(processor).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toEqual({ type: 'complete', processed: 1, errors: 0 });
  });

  it('reports the original SSE error and continues with subsequent items', async () => {
    const processor = vi.fn().mockRejectedValueOnce(new Error('Invalid input')).mockResolvedValue('done');
    const events: unknown[] = [];
    expect(await batchProcessWithSSE([1, 2], processor, event => events.push(event), options)).toEqual([undefined, 'done']);
    expect(processor).toHaveBeenCalledTimes(2);
    expect(events).toContainEqual({ type: 'progress', index: 0, error: 'Invalid input' });
    expect(events.at(-1)).toEqual({ type: 'complete', processed: 2, errors: 1 });
  });
});
