import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const api = vi.hoisted(() => ({ generate: vi.fn(), edit: vi.fn() }));
vi.mock('openai', async importOriginal => {
  const actual = await importOriginal<typeof import('openai')>();
  return { ...actual, default: class { images = api; } };
});

import { generateImageBuffer, editImages } from '../server/replit_integrations/image/client';
import { registerImageRoutes } from '../server/replit_integrations/image/routes';

afterEach(() => vi.clearAllMocks());

describe('image response validation', () => {
  it.each([{}, { data: [] }, { data: [{}] }])('rejects missing generated image bytes (%j)', async response => {
    api.generate.mockResolvedValue(response);
    await expect(generateImageBuffer('A bowling ball')).rejects.toThrow('No image data');
  });

  it('decodes a generated image', async () => {
    api.generate.mockResolvedValue({ data: [{ b64_json: 'aW1hZ2U=' }] });
    expect(await generateImageBuffer('A bowling ball')).toEqual(Buffer.from('image'));
  });

  it.each([{}, { data: [] }, { data: [{}] }])('rejects missing edit bytes without writing an empty output file (%j)', async response => {
    const directory = mkdtempSync(join(tmpdir(), 'bowling-image-test-'));
    try {
      const input = join(directory, 'input.png');
      const output = join(directory, 'output.png');
      writeFileSync(input, Buffer.from('image'));
      api.edit.mockResolvedValue(response);
      await expect(editImages([input], 'Edit', output)).rejects.toThrow('No image data');
      expect(existsSync(output)).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('decodes an edited image and writes the requested output', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'bowling-image-test-'));
    try {
      const input = join(directory, 'input.png');
      const output = join(directory, 'output.png');
      writeFileSync(input, Buffer.from('image'));
      api.edit.mockResolvedValue({ data: [{ b64_json: 'ZWRpdGVk' }] });
      expect(await editImages([input], 'Edit', output)).toEqual(Buffer.from('edited'));
      expect(readFileSync(output)).toEqual(Buffer.from('edited'));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([{}, { data: [] }, { data: [{}] }])('returns an error for missing API image payload (%j)', async response => {
    const post = vi.fn();
    registerImageRoutes({ post } as unknown as Express);
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      api.generate.mockResolvedValue(response);
      await post.mock.calls[0][1]({ body: { prompt: 'A bowling ball' } }, { status, json });
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({ error: 'Failed to generate image' });
    } finally {
      log.mockRestore();
    }
  });

  it.each([{ url: 'https://example.com/image.png' }, { b64_json: 'aW1hZ2U=' }])('returns valid API image payloads (%j)', async image => {
    const post = vi.fn();
    registerImageRoutes({ post } as unknown as Express);
    const status = vi.fn();
    const json = vi.fn();
    api.generate.mockResolvedValue({ data: [image] });
    await post.mock.calls[0][1]({ body: { prompt: 'A bowling ball' } }, { status, json });
    expect(status).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith({ url: image.url, b64_json: image.b64_json });
  });
});
