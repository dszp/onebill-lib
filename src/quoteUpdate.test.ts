import { describe, expect, it } from 'vitest';
import { OneBillApiError } from './http.js';
import { OneBillQuoteNotWritableError, OneBillQuoteVerificationError } from './quoteUpdate.js';
import { mockFetch, TEST_CONFIG, type MockFetch } from './testkit.js';
import { OneBillWriteClient } from './writeClient.js';

const line = (n: number, over = {}) => ({
  type: '2', referenceId: `${70 + n}`, actionType: 'New', subscriptionIdentifier: `SUB${n}-Example`, elementId: `900${n}`,
  quantity: '1.00', term: 0, termMode: 'N', orderElementState: '1034', chargeDetail: { netAmount: '10.00', discountAmount: '0.00' }, ...over,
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
    ['with a term', quote({ orderElement: [line(1, { term: 24, termMode: 'M' })] })],
    ['with a discount', quote({ orderElement: [line(1, { chargeDetail: { netAmount: '9.00', discountAmount: '-1.00' } })] })],
    ['with a flexible discount that skips the first cycle', quote({ orderElement: [line(1, { flexibleDiscountCycle: '3-5' })] })],
    ['with a line that has no id', quote({ orderElement: [line(1, { elementId: undefined })] })],
    ['with no lines', quote({ orderElement: [] })],
  ])('refuses a quote %s without sending anything', async (_what, before) => {
    const m = mock(before);
    await expect(client(m).convertQuoteToOrder('OR00000')).rejects.toBeInstanceOf(OneBillQuoteNotWritableError);
    expect(m.apiCalls.map((c) => c.method)).toEqual(['GET']);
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
