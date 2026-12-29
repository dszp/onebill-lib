import { describe, expect, it } from 'vitest';
import { OneBillApiError } from './http.js';
import { OneBillQuoteNotWritableError, OneBillQuoteVerificationError } from './quoteUpdate.js';
import { mockFetch, TEST_CONFIG, type MockFetch } from './testkit.js';
import { OneBillWriteClient } from './writeClient.js';

const line = (n: number, over = {}) => ({
  type: '2', referenceId: `${70 + n}`, actionType: 'New', subscriptionIdentifier: `SUB${n}-Example`, elementId: `900${n}`,
  quantity: '1.00', term: 0, termMode: 'N', orderElementState: '1034', chargeDetail: { netAmount: '10.00', discountAmount: '0.00' }, chargeLevelDetails: [{ eventType: 'ONE_TIME' }], ...over,
});
const quote = (over: any = {}) => ({
  status: 'OK', accountNumber: 'CLI00000', orderNumber: 'OR00000', orderName: 'Example', orderState: '1034', orderStatus: 'QuoteCreated',
  orderAmount: '20.00', quoteVersion: 2, orderAttribute: [{ parameter: 'Project Code', value: 'P-1' }], orderElement: [line(1), line(2)], ...over,
});
const placed = (over: any = {}) => quote({ orderState: '1005', orderElement: [line(1, { orderElementState: '1005' }), line(2, { orderElementState: '1005' })], ...over });
const mock = (...bodies: any[]) => mockFetch({ responses: bodies.map((body) => ({ body })) });
const client = (m: MockFetch) => new OneBillWriteClient({ ...TEST_CONFIG, fetchImpl: m.fetchImpl });
const OK = { status: 'OK' };
const NO = { status: 'Bad Request', validationResponse: { validationErrorInfo: [{ code: '10XX0000', message: 'No.' }] } };

describe('convertQuoteToOrder', () => {
  it('sends every line with its id and the Pending Billing state, once', async () => {
    const m = mock(quote(), OK, placed());
    const res = await client(m).convertQuoteToOrder('OR00000');
    expect(m.apiCalls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
    expect(new URL(m.apiCalls[1]!.url).pathname).toBe('/rest/OrderService/v1/orders/OR00000');
    expect(m.apiCalls[1]!.body).toEqual({
      accountNumber: 'CLI00000', orderState: '1005', orderName: 'Example', orderAttribute: [{ parameter: 'Project Code', value: 'P-1' }],
      orderElement: [1, 2].map((n) => ({ quantity: '1', type: '2', referenceId: `${70 + n}`, actionType: 'New', subscriptionIdentifier: `SUB${n}-Example`, elementId: `900${n}` })),
    });
    expect(res).toMatchObject({ previousState: 1034, state: 1005, quoteVersion: 2 });
  });

  it.each([
    ['a duplicated line', placed({ orderElement: [line(1), line(2), line(3)] }), /had 2 and now has 3/],
    ['a changed total', placed({ orderAmount: '40.00' }), /total went from 20.00 to 40.00/],
    ['a line left behind', placed({ orderElement: [line(1), line(2, { orderElementState: '1005' })] }), /line 9001 is in state 1034/],
    ['an order still a quote', quote(), /state 1034, not 1005/],
  ])('throws on %s', async (_what, after, message) => {
    const err: any = await client(mock(quote(), OK, after)).convertQuoteToOrder('OR00000').catch((e) => e);
    expect(err).toBeInstanceOf(OneBillQuoteVerificationError);
    expect(err.message).toMatch(message);
    expect(err.after.orderNumber).toBe('OR00000');
  });

  it('passes on a clean refusal, and says so when a refusal changed the order anyway', async () => {
    await expect(client(mock(quote(), NO, quote())).convertQuoteToOrder('OR00000')).rejects.toBeInstanceOf(OneBillApiError);
    await expect(client(mock(quote(), { status: 'Bad Request' }, quote())).convertQuoteToOrder('OR00000')).rejects.toBeInstanceOf(OneBillApiError);
    const err: any = await client(mock(quote(), NO, quote({ orderState: '1005' }))).convertQuoteToOrder('OR00000').catch((e) => e);
    expect(err).toBeInstanceOf(OneBillQuoteVerificationError);
    expect(err.message).toMatch(/still changed/);
    expect(err.cause).toBeInstanceOf(OneBillApiError);
  });

  it.each([
    ['already an order', placed()],
    ['signed or sent', quote({ orderState: '1020' })],
    ['whose line is followed by another term', quote({ orderElement: [line(1, { term: 24, termMode: 'M', followOnTermDetails: { term: 1, termMode: 'M', termType: 2 } })] })],
    ['with an order-level discount', quote({ orderLevelDiscount: true })],
    ['with add-ons', quote({ orderElement: [line(1, { addOnElements: [{}] })] })],
    ['with a line that has no id', quote({ orderElement: [line(1, { elementId: undefined })] })],
    ['with no lines', quote({ orderElement: [] })],
  ])('refuses a quote %s without sending anything', async (_what, before) => {
    const m = mock(before);
    await expect(client(m).convertQuoteToOrder('OR00000')).rejects.toBeInstanceOf(OneBillQuoteNotWritableError);
    expect(m.apiCalls.map((c) => c.method)).toEqual(['GET']);
  });
});

describe('a quote with terms and discounts', () => {
  const TERM = { term: 24, termMode: 'M', alignToCycle: true, termAction: 1, followOnTermDetails: { termAligned: false, termType: 1 } };
  const REC = { ...TERM, chargeLevelDetails: [{ eventType: 'REC' }], overridenVariableDiscount: '12', discountCycle: 4, orderDiscountExpiry: 2 };
  const hard = (one = {}, rec = {}, over = {}) => quote({ orderElement: [line(1, { ...TERM, ...one }), line(2, { ...REC, ...rec })], ...over });
  const change = { orderName: 'Renamed' };
  const named = { orderName: 'Renamed' };

  it('sends each term back, what follows it under the name OneBill reads, and no discount', async () => {
    const m = mock(hard(), OK, hard({}, {}, named));
    await client(m).updateQuote('OR00000', change);
    for (const e of m.apiCalls[1]!.body.orderElement) {
      expect(e).toMatchObject({ term: 24, termMode: 'M', alignToCycle: true, termAction: 1, followOnTerm: { termAligned: false, termType: 1 } });
      expect(e).not.toHaveProperty('followOnTermDetails');
      expect(e).not.toHaveProperty('discountCycle');
      expect(e).not.toHaveProperty('overridenVariableDiscount');
    }
  });

  it('accepts a follow-on reset on a one-time line, where nothing renews', async () => {
    const after = hard({ followOnTermDetails: { termAligned: false, termType: 0 } }, {}, named);
    await expect(client(mock(hard(), OK, after)).updateQuote('OR00000', change)).resolves.toBeDefined();
  });

  it.each([
    ['a dropped term', { term: 1 }],
    ['a changed follow-on on a recurring line', { followOnTermDetails: { termType: 0 } }],
    ['a lost percent', { overridenVariableDiscount: undefined }],
    ['a discount that no longer stops', { discountCycle: undefined }],
  ])('throws on %s though the total is the same', async (_what, rec) => {
    await expect(client(mock(hard(), OK, hard({}, rec, named))).updateQuote('OR00000', change)).rejects.toThrow(/line 9002 changed its term or discount/);
  });
});

describe('a recurring line with no term', () => {
  const OPEN_ENDED = { term: 0, termMode: 'N', alignToCycle: false, termAction: 0, termForever: true };
  const filled = [{ featureName: 'Email', aggregator: 0, value: 'user@example.com' }, { featureName: 'Extension', aggregator: 0, value: '100' }];
  const open = (over = {}) => quote({ orderElement: [line(1), line(2, { ...OPEN_ENDED, chargeLevelDetails: [{ eventType: 'REC' }], orderElementAttribute: filled, ...over })] });

  it('is sent as open-ended, so the plan cannot give it a term', async () => {
    const m = mock(open(), OK, { ...open({ orderElementAttribute: [...filled].reverse() }), orderName: 'Renamed' });
    await client(m).updateQuote('OR00000', { orderName: 'Renamed' });
    const [oneTime, recurring] = m.apiCalls[1]!.body.orderElement;
    expect(recurring).toMatchObject(OPEN_ENDED);
    expect(recurring).not.toHaveProperty('followOnTerm');
    expect(oneTime).not.toHaveProperty('term');
  });

  it.each([
    ['a term it did not have', { term: 1, termMode: 'M', termForever: undefined }, /changed its term/],
    ['a lost provisioning detail', { orderElementAttribute: [filled[0], { ...filled[1], value: '' }] }, /changed its provisioning details/],
  ])('throws on %s though the total is the same', async (_what, over, message) => {
    await expect(client(mock(open(), OK, { ...open(over), orderName: 'Renamed' })).updateQuote('OR00000', { orderName: 'Renamed' })).rejects.toThrow(message);
  });
});

describe('updateQuote', () => {
  const stored = (attrs: any[]) => quote({ quoteVersion: 3, orderAttribute: attrs });

  it('keeps the state and the fields not named, and sets the ones that are', async () => {
    const attrs = [{ parameter: 'Project Code', value: 'P-1' }, { parameter: 'Any Field', value: 'x' }];
    const m = mock(quote(), OK, stored(attrs));
    const res = await client(m).updateQuote('OR00000', { orderAttribute: [{ parameter: 'Any Field', value: 'x' }] });
    expect(m.apiCalls[1]!.body).toMatchObject({ orderState: '1034', orderAttribute: attrs });
    expect(res.quoteVersion).toBe(3);
  });

  it('throws when OneBill says OK and does not store a field', async () => {
    const m = mock(quote(), OK, stored([{ parameter: 'Project Code', value: 'P-1' }]));
    await expect(client(m).updateQuote('OR00000', { orderAttribute: [{ parameter: 'Not Declared', value: 'x' }] })).rejects.toThrow(/"Not Declared" was not stored/);
  });

  it('refuses an empty change before calling OneBill', async () => {
    const m = mock();
    await expect(client(m).updateQuote('OR00000', { orderAttribute: [] })).rejects.toThrow(/Nothing to change/);
    expect(m.calls).toHaveLength(0);
  });
});

describe('discardOrder', () => {
  const at = (state: string, over = {}) => quote({ orderState: state, orderElement: [line(1, { orderElementState: state }), line(2, { orderElementState: state })], ...over });

  it.each(['1034', '1005'])('names the current state (%s) once, and proves the order and its lines are deleted', async (state) => {
    const m = mock(at(state), OK, at('1009'));
    const res = await client(m).discardOrder('OR00000');
    expect(m.apiCalls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
    const url = new URL(m.apiCalls[1]!.url);
    expect(url.pathname).toBe('/rest/OrderService/v1/orders/OR00000/deleteOrder');
    expect(url.searchParams.get('orderState')).toBe(state);
    expect(res).toMatchObject({ orderNumber: 'OR00000', previousState: Number(state), state: 1009 });
  });

  it.each([
    ['an active order', at('1006')],
    ['one already deleted', at('1009')],
    ['a cancellation waiting for billing', at('1005', { orderElement: [line(1, { orderElementState: '1005', actionType: 'Cancel' })] })],
    ['an order with an active line', at('1005', { orderElement: [line(1, { orderElementState: '1005' }), line(2, { orderElementState: '1006' })] })],
    ['an order with no lines to check', at('1005', { orderElement: [] })],
  ])('refuses %s without sending anything', async (_what, before) => {
    const m = mock(before);
    await expect(client(m).discardOrder('OR00000')).rejects.toBeInstanceOf(OneBillQuoteNotWritableError);
    expect(m.apiCalls.map((c) => c.method)).toEqual(['GET']);
  });

  it('throws when OneBill says OK and leaves the order or a line behind', async () => {
    await expect(client(mock(at('1034'), OK, at('1034'))).discardOrder('OR00000')).rejects.toBeInstanceOf(OneBillQuoteVerificationError);
    const half = at('1009', { orderElement: [line(1, { orderElementState: '1009' }), line(2)] });
    await expect(client(mock(at('1034'), OK, half)).discardOrder('OR00000')).rejects.toThrow(/line 9002 is in state 1034/);
  });

  it('passes on a clean refusal, and says so when a refusal changed the order anyway', async () => {
    await expect(client(mock(at('1034'), NO, at('1034'))).discardOrder('OR00000')).rejects.toBeInstanceOf(OneBillApiError);
    await expect(client(mock(at('1034'), NO, at('1009'))).discardOrder('OR00000')).rejects.toThrow(/still changed/);
  });
});
