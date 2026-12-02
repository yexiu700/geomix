import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DB_EMBEDDING_DIMENSIONS, FAKE_MARK } from '@geomix/shared';
import type { HttpTransport } from './guarded-request';
import {
  EmbeddingService,
  embeddingColumnIs1024,
  fakeEmbedding,
  supportsEmbeddingDimensionsParam,
} from './embedding';

describe('embedding', () => {
  it('stays on 1024 dimensions for the existing vector column', async () => {
    const schema = resolve(process.cwd(), '../../packages/db/prisma/schema.prisma');
    expect(embeddingColumnIs1024(schema)).toBe(true);
    const service = EmbeddingService.fromEnv({});
    const result = await service.embed({ texts: ['GeoMix 占位', 'GeoMix 占位', '另一段'] });
    expect(result.fake).toBe(true);
    expect(result.note.startsWith(FAKE_MARK)).toBe(true);
    expect(result.dimensions).toBe(DB_EMBEDDING_DIMENSIONS);
    for (const vector of result.vectors) {
      expect(vector).toHaveLength(1024);
      const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
      expect(norm).toBeCloseTo(1, 6);
    }
    expect(result.vectors[0]).toEqual(result.vectors[1]);
    expect(result.vectors[0]).not.toEqual(result.vectors[2]);
    expect(fakeEmbedding('GeoMix 占位')).toEqual(result.vectors[0]);
  });

  it('rejects a short upstream vector and does not call out without a key', async () => {
    let calls = 0;
    const transport: HttpTransport = async () => {
      calls += 1;
      return {
        status: 200,
        headers: {},
        body: Buffer.from('{"data":[{"index":0,"embedding":[0.1]}]}'),
      };
    };
    const missing = EmbeddingService.fromEnv(
      { EMBEDDING_PROVIDER: 'openai', EMBEDDING_BASE_URL: 'https://192.0.2.10/v1' },
      {
        transport,
        resolver: {
          async resolve() {
            return [{ address: '192.0.2.10', family: 4 }];
          },
        },
      },
    );
    await expect(missing.embed({ texts: ['GeoMix'] })).rejects.toMatchObject({ kind: 'auth' });
    expect(calls).toBe(0);

    const keyed = EmbeddingService.fromEnv(
      {
        EMBEDDING_PROVIDER: 'openai',
        EMBEDDING_BASE_URL: 'https://192.0.2.10/v1',
        EMBEDDING_API_KEY: 'test-key',
      },
      {
        transport,
        resolver: {
          async resolve() {
            return [{ address: '192.0.2.10', family: 4 }];
          },
        },
      },
    );
    await expect(keyed.embed({ texts: ['GeoMix'] })).rejects.toMatchObject({
      reason: 'dimensions',
    });
    expect(calls).toBe(1);
    expect(() => EmbeddingService.fromEnv({ EMBEDDING_DIMENSIONS: '512' })).toThrow(/1024/);
  });

  it('wires default live transport/resolver in openai mode and passes dimensions=1024 for Matryoshka models (#448)', async () => {
    // Without overrides, fromEnv should wire default transport & DNS resolver rather than throwing "embedding 传输未配置"
    const wired = EmbeddingService.fromEnv({
      EMBEDDING_PROVIDER: 'openai',
      EMBEDDING_BASE_URL: 'https://192.0.2.10/v1',
    });
    await expect(wired.embed({ texts: ['GeoMix'] })).rejects.toMatchObject({
      reason: 'missing_key',
    });

    expect(supportsEmbeddingDimensionsParam('text-embedding-3-small')).toBe(true);
    expect(supportsEmbeddingDimensionsParam('text-embedding-v3')).toBe(true);
    expect(supportsEmbeddingDimensionsParam('BAAI/bge-m3')).toBe(false);

    const seenBodies: Array<Record<string, unknown>> = [];
    const okVector = Array.from({ length: DB_EMBEDDING_DIMENSIONS }, () => 0.01);
    const captureTransport: HttpTransport = async (req) => {
      seenBodies.push(JSON.parse(String(req.body)) as Record<string, unknown>);
      return {
        status: 200,
        headers: {},
        body: Buffer.from(JSON.stringify({ data: [{ index: 0, embedding: okVector }] })),
      };
    };
    const resolver = {
      async resolve() {
        return [{ address: '192.0.2.10', family: 4 as const }];
      },
    };

    const openai3 = EmbeddingService.fromEnv(
      {
        EMBEDDING_PROVIDER: 'openai',
        EMBEDDING_BASE_URL: 'https://192.0.2.10/v1',
        EMBEDDING_API_KEY: 'test-key',
        EMBEDDING_MODEL: 'text-embedding-3-small',
      },
      { transport: captureTransport, resolver },
    );
    await openai3.embed({ texts: ['Digital Photo Frame specs'] });
    expect(seenBodies[0]).toMatchObject({
      model: 'text-embedding-3-small',
      dimensions: DB_EMBEDDING_DIMENSIONS,
    });

    const bge = EmbeddingService.fromEnv(
      {
        EMBEDDING_PROVIDER: 'openai',
        EMBEDDING_BASE_URL: 'https://192.0.2.10/v1',
        EMBEDDING_API_KEY: 'test-key',
        EMBEDDING_MODEL: 'BAAI/bge-m3',
      },
      { transport: captureTransport, resolver },
    );
    await bge.embed({ texts: ['Digital Photo Frame specs'] });
    expect(seenBodies[1]).toMatchObject({ model: 'BAAI/bge-m3' });
    expect('dimensions' in (seenBodies[1] ?? {})).toBe(false);
  });
});
