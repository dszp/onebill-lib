import type { Order, Rec } from './model.js';
import { orderStateOf } from './model.js';

/**
 * Updating a quote, and turning one into an order, are the same request: `PUT /orders/{number}` with a target state.
 *
 * Verified live 2026-12 on three quotes in state 1034, with terms, discounts, an open-ended line and an overridden price:
 *
 * - **Every line must carry its `elementId`.** OneBill then matches it to the existing line. Without it, the line sent is
 *   ADDED as a second one and the total doubles, still answering `OK`.
 * - **A line must send its term back.** Left out, OneBill answers `OK` and resets it to the plan's default. The total does
 *   not change, so only reading the lines back shows it. A recurring line with no term sends that, for the same reason.
 * - What follows the term is READ as `followOnTermDetails` and WRITTEN as `followOnTerm`. Sent under the first name, OneBill
 *   answers `OK` and uses the plan's own setting instead.
 * - Discounts (percent, timed, flexible-cycle), an overridden price and provisioning details survive unsent.
 * - The same state saves the quote and makes a new version; 1005 turns it into an order in Pending Billing, on the same
 *   version, without activating it.
 * - A body with no lines is refused, so even a change to a custom field has to list them.
 */

/** A custom field on an order, by the name it has in your OneBill settings. */
export interface OrderAttribute {
  /** The field's label, exactly as declared in Settings > Custom Fields. */
  parameter: string;
  value: string;
}

/** What {@link OneBillWriteClient.updateQuote} may change. */
export interface QuoteChanges {
  orderName?: string;
  /** Fields to set. Ones the quote already has and you do not name keep their value. */
  orderAttribute?: readonly OrderAttribute[];
}

/** The quote as read back after the write. */
export interface QuoteWriteResult {
  orderNumber: string;
  /** The state before and after, as numbers. */
  previousState: number;
  state: number;
  /** The document version after the write. A saved change makes a new version. */
  quoteVersion?: number | string;
  order: Order;
}

/** Thrown before anything is sent, when a quote is one this library has not proven it can write safely. */
export class OneBillQuoteNotWritableError extends Error {
  constructor(message: string, public readonly orderNumber: string) {
    super(message);
    this.name = 'OneBillQuoteNotWritableError';
  }
}

/**
 * Thrown when the quote read back after a write is not what was asked for. **The write may have been applied**: OneBill can
 * answer with an error and still change the order. Look at {@link after} before trying again.
 */
export class OneBillQuoteVerificationError extends Error {
  constructor(
    message: string,
    public readonly before: Order,
    public readonly after: Order,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'OneBillQuoteVerificationError';
  }
}

/** Pending Billing: an order that has been placed and not activated. */
export const PENDING_BILLING = 1005;

/** Quote Created. The only state these writes were verified from. */
const QUOTE_CREATED = 1034;

const LINE_FIELDS = ['type', 'referenceId', 'actionType', 'subscriptionIdentifier', 'elementId'] as const;

/** Sent for every recurring line, and any other with a term. Left out, OneBill resets the term to the plan's default. */
const TERM_FIELDS = ['term', 'termMode', 'alignToCycle', 'termAction', 'termForever'] as const;

/** What must read back unchanged on every line. Discounts are never sent; OneBill keeps them. */
const KEPT = ['term', 'termMode', 'alignToCycle', 'termAction', 'termForever', 'overridenVariableDiscount', 'discountCycle', 'flexibleDiscountCycle', 'orderDiscountExpiry'] as const;

const lines = (o: Order): Rec[] => o.orderElement ?? [];
const attributes = (o: Order): Rec[] => (Array.isArray(o.orderAttribute) ? o.orderAttribute : []);
const nonZero = (v: unknown): boolean => v !== undefined && v !== null && v !== '' && Number(v) !== 0;

const recurring = (e: Rec): boolean =>
  ((e.chargeLevelDetails ?? []) as Rec[]).some((c) => c.eventType !== 'ONE_TIME');
const followOnTerm = (e: Rec): Rec => (e.followOnTermDetails ?? {}) as Rec;
/** What follows the term. Nothing renews on a one-time line, so only a recurring one is checked. */
const followOn = (e: Rec): unknown => (recurring(e) ? followOnTerm(e).termType : undefined);

/** A line's term fields as OneBill reads them, or nothing for a one-time line without a term. */
const termOf = (e: Rec): Rec => {
  if (!recurring(e) && !nonZero(e.term)) return {};
  const out: Rec = Object.fromEntries(TERM_FIELDS.filter((f) => e[f] !== undefined).map((f) => [f, e[f]]));
  if (nonZero(e.term) && e.followOnTermDetails) out.followOnTerm = e.followOnTermDetails;
  return out;
};

/** A line's provisioning details in one comparable string. OneBill does not promise their order. */
const details = (e: Rec): string =>
  JSON.stringify(((e.orderElementAttribute ?? []) as Rec[]).map((a) => [String(a.featureName), String(a.aggregator ?? ''), String(a.value ?? '')].join('\n')).sort());

/** Why this quote must not be written, or `undefined` when it may be. */
export function quoteWriteProblem(order: Order): string | undefined {
  if (orderStateOf(order) !== QUOTE_CREATED) return `it is ${order.orderStatus ?? 'in an unknown state'}, not Quote Created`;
  if (lines(order).length === 0) return 'it has no lines';
  if (order.orderLevelDiscount === true) return 'it has an order-level discount';
  for (const e of lines(order)) {
    if (LINE_FIELDS.some((f) => e[f] === undefined || e[f] === null || e[f] === '')) return 'a line is missing a field the update needs';
    if (nonZero(followOnTerm(e).term)) return 'a line is followed by another term';
    if (Array.isArray(e.addOnElements) && e.addOnElements.length > 0) return 'a line has add-ons';
  }
  return undefined;
}

/** The request body: every line by its id, the merged custom fields, and the target state. */
export function quoteWriteBody(order: Order, state: number, changes: QuoteChanges = {}): Rec {
  const merged = new Map<string, string>(attributes(order).map((a) => [String(a.parameter), String(a.value ?? '')]));
  for (const a of changes.orderAttribute ?? []) merged.set(a.parameter, a.value);
  return {
    accountNumber: order.accountNumber,
    orderState: String(state),
    orderName: changes.orderName ?? order.orderName,
    orderElement: lines(order).map((e) => ({
      quantity: String(Number(e.quantity)),
      ...Object.fromEntries(LINE_FIELDS.map((f) => [f, e[f]])),
      ...termOf(e),
    })),
    ...(merged.size > 0 ? { orderAttribute: [...merged].map(([parameter, value]) => ({ parameter, value })) } : {}),
  };
}

/** Everything in `after` that is not what the write asked for. Empty means the write did exactly that. */
export function quoteWriteDifferences(before: Order, after: Order, state: number, changes: QuoteChanges = {}): string[] {
  const out: string[] = [];
  if (orderStateOf(after) !== state) out.push(`the order is in state ${orderStateOf(after)}, not ${state}`);
  const ids = (o: Order) => lines(o).map((e) => String(e.elementId)).sort().join(',');
  if (ids(before) !== ids(after)) out.push(`its lines changed: it had ${lines(before).length} and now has ${lines(after).length}`);
  for (const e of lines(after)) {
    if (e.orderElementState !== undefined && Number(e.orderElementState) !== state) out.push(`line ${e.elementId} is in state ${e.orderElementState}`);
    const was = lines(before).find((b) => b.elementId === e.elementId);
    if (was && Number(was.quantity) !== Number(e.quantity)) out.push(`line ${e.elementId} changed quantity`);
    if (was && (KEPT.some((f) => String(was[f] ?? '') !== String(e[f] ?? '')) || followOn(was) !== followOn(e)))
      out.push(`line ${e.elementId} changed its term or discount`);
    if (was && details(was) !== details(e)) out.push(`line ${e.elementId} changed its provisioning details`);
    if (was && Number(was.chargeDetail?.netAmount) !== Number(e.chargeDetail?.netAmount) && was.chargeDetail) out.push(`line ${e.elementId} changed price`);
  }
  if (before.orderAmount !== after.orderAmount) out.push(`the total went from ${before.orderAmount} to ${after.orderAmount}`);
  const name = changes.orderName ?? before.orderName;
  if (after.orderName !== name) out.push('the order name was not stored');
  const stored = new Map(attributes(after).map((a) => [String(a.parameter), String(a.value ?? '')]));
  for (const a of quoteWriteBody(before, state, changes).orderAttribute ?? []) {
    if ((stored.get(a.parameter) ?? '') !== a.value) out.push(`custom field ${JSON.stringify(a.parameter)} was not stored; check that it is declared for orders in OneBill`);
  }
  return out;
}

/** Quote Deleted, which a discarded order also becomes. */
export const DISCARDED = 1009;

/**
 * Why this quote or order must not be discarded, or `undefined` when it may be. Verified live 2026-12-28 from Quote Created
 * and Pending Billing. A cancellation can sit in Pending Billing too, and discarding one would undo it.
 */
export function discardProblem(order: Order): string | undefined {
  const state = orderStateOf(order);
  if (state !== QUOTE_CREATED && state !== PENDING_BILLING) return `it is ${order.orderStatus ?? 'in an unknown state'}, not Quote Created or Pending Billing`;
  if (lines(order).length === 0) return 'it has no lines';
  if (lines(order).some((e) => e.actionType !== 'New')) return 'it changes or cancels something the customer already has';
  if (lines(order).some((e) => Number(e.orderElementState) !== state)) return 'its lines are not all in the same state as the order';
  return undefined;
}

/** What is not in `state` after a discard. Empty means the order and every line are. */
export function notInState(order: Order, state: number): string[] {
  return [
    ...(orderStateOf(order) === state ? [] : [`the order is in state ${orderStateOf(order)}, not ${state}`]),
    ...lines(order).filter((e) => Number(e.orderElementState) !== state).map((e) => `line ${e.elementId} is in state ${e.orderElementState}`),
  ];
}
