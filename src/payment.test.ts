import { describe, expect, it } from 'vitest';
import { paymentMethodStatus } from './payment.js';

// Fictional, but shaped like the wire: numbers masked, everything else in the clear.
const card = (o = {}) => ({
  paymentProfileId: '40001', referenceKey: 'ref-card-0001', paymentMethod: 'CC', isDefault: true, status: 'Active',
  creditCardInfo: { cardNumber: '**** **** **** 4242', cardType: 'VISA', cardExpiryMonth: 1, cardExpiryYear: 2030, firstName: 'Pat', lastName: 'Doe', cardCategory: 'CREDIT' },
  profileAddress: { addLine1: '1 Main St' }, ...o,
});
const bank = (o = {}) => ({
  paymentProfileId: '40002', referenceKey: 'ref-bank-0002', paymentMethod: 'ECHECK', isDefault: false,
  echeckInfo: { accountHolderName: 'Acme Widgets', bankAccountNumber: '*****6789', bankAccountType: 'CHECKING', bankName: 'Example Bank', routingNumber: '*****0021' }, ...o,
});

describe('paymentMethodStatus', () => {
  it('reports a card on file as the default', () => {
    expect(paymentMethodStatus({ payInfo: [card()] })).toEqual({ onFile: true, defaultKind: 'card' });
  });
  it('reports the default when there are two', () => {
    expect(paymentMethodStatus({ payInfo: [card({ isDefault: false }), bank({ isDefault: true })] })).toEqual({ onFile: true, defaultKind: 'bank' });
  });
  it('counts an expired card as on file', () => {
    expect(paymentMethodStatus({ payInfo: [card({ status: 'Expired' })] })).toEqual({ onFile: true, defaultKind: 'card' });
  });
  it('reports on file without a kind when nothing is marked default', () => {
    expect(paymentMethodStatus({ payInfo: [card({ isDefault: false })] })).toEqual({ onFile: true });
  });
  it('names an unknown method other', () => {
    expect(paymentMethodStatus({ payInfo: [card({ paymentMethod: 'WALLET' })] })).toEqual({ onFile: true, defaultKind: 'other' });
  });
  for (const s of [{}, { payInfo: [] }, { payInfo: null }, null, undefined, { accountNumber: 'LEAD1' }]) {
    it(`no method for ${JSON.stringify(s)}`, () => expect(paymentMethodStatus(s)).toEqual({ onFile: false }));
  }

  // The guarantee: nothing from payInfo except the two fields can come out. Checked per field, so a
  // regression names what leaked.
  it('returns no payment detail at all', () => {
    const out = JSON.stringify(paymentMethodStatus({ payInfo: [card(), bank()] }));
    const secrets = ['4242', 'VISA', '2030', 'Pat', 'Doe', 'CREDIT', '1 Main St', '40001', 'ref-card-0001',
      '6789', '0021', 'Acme Widgets', 'Example Bank', 'CHECKING', '40002', 'ref-bank-0002'];
    for (const s of secrets) expect(out, s).not.toContain(s);
    expect(Object.keys(JSON.parse(out)).sort()).toEqual(['defaultKind', 'onFile']);
  });
});
