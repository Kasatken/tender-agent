import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { summarize } from './latency.ts';

describe('latency summary', () => {
  it('picks the median, the 95th percentile and the worst sample', () => {
    const samples = Array.from({ length: 100 }, (_, index) => 100 - index);
    assert.deepEqual(summarize(samples), { median: 50, p95: 95, max: 100 });
    assert.deepEqual(summarize([7]), { median: 7, p95: 7, max: 7 });
    assert.deepEqual(summarize([]), { median: 0, p95: 0, max: 0 });
  });
});
