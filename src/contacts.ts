/**
 * The people on an account, and the one a quote names.
 *
 * Pure functions over `getSubscriber` / `getLead` / `getOrder` results.
 *
 * A contact record carries more than a consumer usually needs, and some of it is sensitive: phone
 * numbers and, on some contacts, a password hash. {@link contactsOf} returns only a name, an email
 * address and a job title, so the rest never travels further than the call that read it.
 */
import type { Order, Rec } from './model.js';

/** One person on an account, reduced to what identifies and addresses them. */
export interface AccountContact {
  /** The contact's id. {@link quoteContactId} names a contact by this. */
  id?: string;
  /** First and last name joined; empty when the record has an address but no name. */
  name: string;
  email: string;
  /** Job title (`designation` on the wire). Free text, often stale: prefill it, never trust it. */
  title?: string;
}

const text = (v: unknown): string => (v === undefined || v === null ? '' : String(v).trim());

// Deliberately loose: one @, a dot after it, no spaces. Its job is to tell an address from a phone
// number in the same list, not to validate deliverability.
const EMAILISH = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The contacts on an account record that have an email address, one entry per address (first one wins,
 * compared case-insensitively). Works on a subscriber or a lead; returns `[]` for anything without a
 * `contact` list.
 */
export function contactsOf(record: unknown): AccountContact[] {
  const raw = (record as { contact?: unknown } | null | undefined)?.contact;
  const out = new Map<string, AccountContact>();
  for (const c of (Array.isArray(raw) ? raw : raw ? [raw] : []) as Rec[]) {
    const name = [c.firstName, c.lastName].map(text).filter(Boolean).join(' ');
    const title = text(c.designation);
    const id = text(c.id);
    const points = Array.isArray(c.communicationPoint) ? (c.communicationPoint as Rec[]) : [];
    for (const point of points) {
      const email = text(point.value);
      if (!EMAILISH.test(email) || out.has(email.toLowerCase())) continue;
      out.set(email.toLowerCase(), { ...(id ? { id } : {}), name, email, ...(title ? { title } : {}) });
    }
  }
  return [...out.values()];
}

/**
 * The contact a quote or order was raised for: `customerDetail.accContactId` on the single-record read
 * (`getOrder`), matched against {@link AccountContact.id}. `undefined` when absent.
 *
 * Prefer it to the account's own email address when choosing who signs. Measured live 2026-12-17:
 * on 4 of 52 quotes it named a different person, and on 2 it named a contact no longer on the account,
 * so a consumer still needs a fallback.
 */
export function quoteContactId(order: Order): string | undefined {
  const id = text((order.customerDetail as Rec | undefined)?.accContactId);
  return id || undefined;
}
