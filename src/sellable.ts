/**
 * Which price plans can be sold today, and the price limits on each charge.
 *
 * Pure functions over `getProduct` results; nothing here fetches.
 *
 * **Status alone does not say a plan is sellable.** A plan past its end date (`availableTo`) still reads
 * `priceplanStatus: "ACTIVE"` (measured live 2026-12-17: 8 of 98 plans). A plan given a start date in the
 * future reads `ACTIVE` too. {@link isPlanSellable} checks all three.
 */
import type { PricePlanInfo, Product, Rec } from './model.js';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** A timestamp as epoch ms, or `undefined` when absent or unparseable. */
function at(v: unknown): number | undefined {
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : undefined;
}

/** `true` when the status is absent (older reads) or `ACTIVE`, in any case. */
function activeStatus(v: unknown): boolean {
  return v === undefined || v === null || str(v).toUpperCase() === 'ACTIVE';
}

/**
 * Whether a plan can be sold at `nowMs`: status `ACTIVE`, `availableFrom` reached, and `availableTo`
 * absent or still ahead. A plan with an unparseable `availableFrom` is treated as not yet available.
 * A product's own status and dates gate its plans: pass the product to include them.
 */
export function isPlanSellable(plan: PricePlanInfo, nowMs: number, product?: Product): boolean {
  if (product && !isWindowOpen(product.productStatus ?? product.status, product.availableFrom, product.availableTo, nowMs, true)) return false;
  return isWindowOpen(plan.priceplanStatus, plan.availableFrom, plan.availableTo, nowMs, false);
}

function isWindowOpen(status: unknown, from: unknown, to: unknown, nowMs: number, okStatusIsOk: boolean): boolean {
  // A product's summary status reads `OK` where its detail reads `ACTIVE`.
  if (!(activeStatus(status) || (okStatusIsOk && str(status).toUpperCase() === 'OK'))) return false;
  if (from !== undefined && from !== null && from !== '') {
    const f = at(from);
    if (f === undefined || f > nowMs) return false;
  }
  const t = at(to);
  return t === undefined || t > nowMs;
}

/** One sellable plan, with the product it belongs to. */
export interface SellablePlan {
  product: Product;
  plan: PricePlanInfo;
}

/** Every plan that {@link isPlanSellable} accepts, in catalogue order. */
export function sellablePlans(products: readonly Product[], nowMs: number): SellablePlan[] {
  const out: SellablePlan[] = [];
  for (const product of products) {
    for (const plan of product.pricePlanInfos ?? []) {
      if (isPlanSellable(plan, nowMs, product)) out.push({ product, plan });
    }
  }
  return out;
}

/** A charge's price and the limits OneBill enforces on overriding it. */
export interface ChargeLimits {
  /** The charge's id, as `overrideCharge[].chargeId` takes it. */
  chargeId: string;
  /** The list price. */
  amount: number;
  /** What the item costs you, when set. Not customer-facing. */
  cost?: number;
  /**
   * The lowest price an override may set. Absent when no floor is set (OneBill stores `0` for "none").
   * Enforced by `validateOrder` (measured live 2026-12-17): a price below it is refused with code
   * `10ORD3113` before anything is saved.
   */
  floor?: number;
  /** The highest price an override may set. Absent when none is set. Enforcement not yet measured. */
  ceiling?: number;
}

const positive = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/**
 * The price and limits of every charge on a plan, across its events. A charge with
 * `removeFloorAndCeiling: true` reports no floor or ceiling.
 */
export function chargeLimitsOf(plan: PricePlanInfo): ChargeLimits[] {
  const out: ChargeLimits[] = [];
  for (const event of (plan.pricePlanEventInfos ?? []) as Rec[]) {
    for (const c of (event.chargeInfos ?? []) as Rec[]) {
      const amount = Number(c.amount);
      if (!Number.isFinite(amount)) continue;
      const limits: ChargeLimits = { chargeId: String(c.id ?? ''), amount };
      const cost = positive(c.cost);
      if (cost !== undefined) limits.cost = cost;
      if (c.removeFloorAndCeiling !== true) {
        const floor = positive(c.floor);
        const ceiling = positive(c.ceiling);
        if (floor !== undefined) limits.floor = floor;
        if (ceiling !== undefined) limits.ceiling = ceiling;
      }
      out.push(limits);
    }
  }
  return out;
}

/**
 * Whether `price` is within a charge's limits. Checks the floor and ceiling only; whether the plan
 * allows an override at all is `plan.priceOverridable`.
 */
export function priceWithinLimits(limits: ChargeLimits, price: number): boolean {
  if (!Number.isFinite(price) || price < 0) return false;
  if (limits.floor !== undefined && price < limits.floor) return false;
  if (limits.ceiling !== undefined && price > limits.ceiling) return false;
  return true;
}
