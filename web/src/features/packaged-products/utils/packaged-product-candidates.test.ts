import { describe, expect, it } from 'vitest';
import { toPackagedProductCandidates } from './packaged-product-candidates';

describe('toPackagedProductCandidates', () => {
  it('accepts a bare object', () => {
    expect(toPackagedProductCandidates({ name: 'a' })).toEqual([{ name: 'a' }]);
  });

  it('accepts a top-level array', () => {
    expect(toPackagedProductCandidates([{ name: 'a' }, { name: 'b' }])).toHaveLength(2);
  });

  it('unwraps products / packaged_products / items', () => {
    expect(toPackagedProductCandidates({ products: [{ name: 'a' }] })).toEqual([{ name: 'a' }]);
    expect(toPackagedProductCandidates({ packaged_products: [{ name: 'b' }] })).toEqual([
      { name: 'b' },
    ]);
    expect(toPackagedProductCandidates({ items: [{ name: 'c' }] })).toEqual([{ name: 'c' }]);
  });

  it('unwraps a singular product wrapper', () => {
    expect(toPackagedProductCandidates({ product: { name: 'a' } })).toEqual([{ name: 'a' }]);
  });
});
