import { describe, expect, it } from 'vitest';
import { contactsOf, quoteContactId } from './contacts.js';

const c = (id: number, firstName: string, lastName: string, emails: string[], extra = {}) => ({
  id, firstName, lastName, password: 'hash-must-not-travel',
  communicationPoint: [{ type: 'Phone', value: '555-0100' }, ...emails.map((value) => ({ type: 'Email', value }))], ...extra,
});

describe('contactsOf', () => {
  it('returns name, email and title only, one entry per address', () => {
    const got = contactsOf({ contact: [c(71, 'Sam', 'Roe', ['sam@example.com']), c(72, ' Pat ', 'Doe', ['Pat@Example.com', 'pat.alt@example.com'], { designation: 'Owner' })] });
    expect(got).toEqual([
      { id: '71', name: 'Sam Roe', email: 'sam@example.com' },
      { id: '72', name: 'Pat Doe', email: 'Pat@Example.com', title: 'Owner' },
      { id: '72', name: 'Pat Doe', email: 'pat.alt@example.com', title: 'Owner' },
    ]);
    for (const x of got) expect(Object.keys(x).sort(), x.email).toEqual(expect.arrayContaining(['email', 'name']));
    expect(JSON.stringify(got)).not.toContain('hash-must-not-travel');
    expect(JSON.stringify(got)).not.toContain('555-0100');
  });
  it('first contact wins a shared address, compared without case', () => {
    expect(contactsOf({ contact: [c(1, 'A', 'One', ['x@example.com']), c(2, 'B', 'Two', ['X@EXAMPLE.COM'])] }).map((x) => x.name)).toEqual(['A One']);
  });
  it('keeps an address with no name, and takes a single contact object', () => {
    expect(contactsOf({ contact: { communicationPoint: [{ value: 'office@example.com' }] } })).toEqual([{ name: '', email: 'office@example.com' }]);
  });
  for (const r of [{}, null, undefined, { contact: null }, { contact: 'x' }]) {
    it(`returns [] for ${JSON.stringify(r)}`, () => expect(contactsOf(r)).toEqual([]));
  }
});

describe('quoteContactId', () => {
  it('reads customerDetail.accContactId as a string', () => {
    expect(quoteContactId({ customerDetail: { accContactId: 93001 } })).toBe('93001');
    expect(quoteContactId({ customerDetail: {} })).toBeUndefined();
    expect(quoteContactId({})).toBeUndefined();
  });
});
