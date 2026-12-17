/**
 * Whether an account has a way to pay on file — and nothing else about it.
 *
 * The single-record subscriber read (`getSubscriber`) carries `payInfo[]`: each stored card or bank
 * account. The card and account numbers arrive masked, but the cardholder's name, the expiry, the bank's
 * name and a billing address do not, and none of that is a consumer's business. {@link paymentMethodStatus}
 * reduces the list to a yes/no and the kind of the default method, so a consumer that uses it never holds
 * payment details at all. Read `payInfo` anywhere else and that guarantee is gone.
 */
import type { Rec } from './model.js';

/** The kind of a stored payment method. */
export type PaymentMethodKind = 'card' | 'bank' | 'other';

/** Everything this library will say about an account's payment methods. */
export interface PaymentMethodStatus {
  /** At least one method is stored. */
  onFile: boolean;
  /**
   * The kind of the method marked default, or `undefined` when none is. Accounts with two methods carry
   * exactly one default (measured live 2026-12-17, 10 of 10). The API exposes no separate autopay
   * switch; the default is the likely one charged, but that has not been checked against the UI.
   */
  defaultKind?: PaymentMethodKind;
}

const kindOf = (method: unknown): PaymentMethodKind =>
  method === 'CC' ? 'card' : method === 'ECHECK' ? 'bank' : 'other';

/**
 * Whether a subscriber read has a payment method on file, and the kind of its default.
 *
 * **An expired card still counts.** A card past its expiry reads `status: "Expired"`, but a payment
 * processor may update it automatically, so expiry says nothing certain about whether a charge will go
 * through. A failed charge is the reliable signal; this function does not guess.
 *
 * Leads carry no `payInfo`; a lead always reads `{ onFile: false }`.
 */
export function paymentMethodStatus(subscriber: unknown): PaymentMethodStatus {
  const raw = (subscriber as { payInfo?: unknown } | null | undefined)?.payInfo;
  const methods = (Array.isArray(raw) ? raw : []) as Rec[];
  if (methods.length === 0) return { onFile: false };
  const def = methods.find((m) => m?.isDefault === true);
  return def ? { onFile: true, defaultKind: kindOf(def.paymentMethod) } : { onFile: true };
}
