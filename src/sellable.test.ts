import { describe, expect, it } from 'vitest';
import { chargeLimitsOf, isPlanSellable, priceWithinLimits, sellablePlans } from './sellable.js';

const NOW = Date.parse('2026-12-17T12:00:00-05:00');
const plan = (o: Record<string, unknown> = {}) => ({ id: '1', code: 'P', name: 'Desk Phone', priceplanStatus: 'ACTIVE', availableFrom: '2026-03-20T00:00:00-07:00', ...o });

describe('isPlanSellable', () => {
  const cases: [string, Record<string, unknown>, boolean][] = [
    ['active, started, no end date', {}, true],
    ['an end date still ahead', { availableTo: '2027-01-01T00:00:00-05:00' }, true],
    ['ended but still reading ACTIVE', { availableTo: '2026-12-01T00:00:00-05:00' }, false],
    ['starting in the future', { availableFrom: '2027-01-01T00:00:00-05:00' }, false],
    ['an unparseable start date', { availableFrom: 'soon' }, false],
    ['a status other than ACTIVE', { priceplanStatus: 'INACTIVE' }, false],
    ['status in another case', { priceplanStatus: 'active' }, true],
    ['no status on an older read', { priceplanStatus: undefined }, true],
  ];
  for (const [label, o, want] of cases) it(label, () => expect(isPlanSellable(plan(o), NOW), label).toBe(want));

  it('a product outside its window hides its plans, and OK counts as active for a product', () => {
    expect(isPlanSellable(plan(), NOW, { code: 'X', status: 'OK', availableFrom: '2026-01-01T00:00:00-05:00' })).toBe(true);
    expect(isPlanSellable(plan(), NOW, { code: 'X', productStatus: 'ACTIVE', availableTo: '2026-06-01T00:00:00-05:00' })).toBe(false);
    expect(isPlanSellable(plan(), NOW, { code: 'X', productStatus: 'INACTIVE' })).toBe(false);
  });
});

describe('sellablePlans', () => {
  it('keeps only sellable plans, in catalogue order, with their product', () => {
    const products = [
      { code: 'PHONES', pricePlanInfos: [plan({ code: 'A' }), plan({ code: 'B', availableTo: '2026-01-01T00:00:00Z' }), plan({ code: 'C' })] },
      { code: 'NONE' },
    ];
    expect(sellablePlans(products, NOW).map((s) => `${s.product.code}/${s.plan.code}`)).toEqual(['PHONES/A', 'PHONES/C']);
  });
});

describe('chargeLimitsOf', () => {
  const charge = (o: Record<string, unknown>) => plan({ pricePlanEventInfos: [{ chargeInfos: [{ id: '75', amount: 179, ...o }] }] });
  it('reads the price, cost, floor and ceiling as numbers', () => {
    expect(chargeLimitsOf(charge({ cost: '120', floor: 149, ceiling: 200 }))).toEqual([{ chargeId: '75', amount: 179, cost: 120, floor: 149, ceiling: 200 }]);
  });
  it('treats 0 as no limit, and removeFloorAndCeiling as none at all', () => {
    expect(chargeLimitsOf(charge({ floor: 0, ceiling: 0, cost: 0 }))).toEqual([{ chargeId: '75', amount: 179 }]);
    expect(chargeLimitsOf(charge({ floor: 149, ceiling: 200, removeFloorAndCeiling: true }))).toEqual([{ chargeId: '75', amount: 179 }]);
  });
  it('covers every charge on every event, and skips a charge with no amount', () => {
    const p = plan({ pricePlanEventInfos: [{ chargeInfos: [{ id: 'a', amount: 1 }, { id: 'x' }] }, { chargeInfos: [{ id: 'b', amount: 2 }] }] });
    expect(chargeLimitsOf(p).map((c) => c.chargeId)).toEqual(['a', 'b']);
    expect(chargeLimitsOf(plan())).toEqual([]);
  });
});

describe('priceWithinLimits', () => {
  const limits = { chargeId: '75', amount: 179, floor: 149, ceiling: 200 };
  for (const [price, want] of [[149, true], [148.99, false], [200, true], [200.01, false], [-1, false], [Number.NaN, false]] as const) {
    it(`${price} → ${want}`, () => expect(priceWithinLimits(limits, price)).toBe(want));
  }
  it('no floor or ceiling allows any non-negative price', () => expect(priceWithinLimits({ chargeId: '1', amount: 5 }, 0)).toBe(true));
});
