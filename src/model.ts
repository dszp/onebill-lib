/**
 * Domain types for the OneBill API.
 *
 * Typing philosophy: OneBill returns rich JSON whose exact shape drifts, and whose published
 * OpenAPI document is a Postman export that is demonstrably incomplete — several Subscriber
 * operations have no request body documented at all, and fields observed on the wire are missing
 * from the response schemas. So we type ONLY the fields this library reads, mark almost everything
 * optional, and keep every wire-facing record index-signature-open (`[k: string]: any`). Drift in
 * unrelated fields never breaks the build, and callers can still reach anything the API returns.
 *
 * Treat the published spec as a lower bound on what exists, and a live response as the authority.
 */

/** A loose record — the escape hatch for anything this library does not model. */
export type Rec = Record<string, any>;

/**
 * A OneBill Subscriber (a billed customer account).
 *
 * Two endpoints return subscriber-shaped objects with different levels of detail: the search
 * endpoint returns a thin row, and the single-record endpoint returns the full account. This one
 * interface covers both, so every field but `accountNumber` is optional.
 */
export interface Subscriber {
  /** The account number, e.g. `CLI00000`. The only identifier OneBill's REST paths accept. */
  accountNumber: string;
  accountName?: string;
  companyName?: string;
  /**
   * The free-text external identifier this library's link codec packs.
   *
   * Absent from the published OpenAPI response schemas for Subscriber, but present on the wire
   * (observed on the search endpoint, 2026-07-31). Optional here because the spec and the API
   * disagree and the spec may be right for some tenants or versions.
   */
  externalId?: string;
  /**
   * Text status: `Active`, `Closed`, or `Inactive`. Undocumented in the published spec but returned.
   *
   * Note the search endpoint filters to ACTIVE by default, so a list built without an explicit
   * status will contain only `Active` here — which makes this field look uniform and trustworthy
   * when it is merely filtered. See `SubscriberSearchOptions.status`.
   */
  accountStatus?: string;
  /** Set on closed accounts: `{ closedDate }`. Absent otherwise. */
  closedAccountInfo?: Rec;
  /** Timestamp the account was closed. Present on the single-record read. */
  closedOn?: string;
  accountType?: number;
  emailId?: string;
  phoneNumber?: string;
  createdDate?: string;
  /** The reselling partner's display name, returned on search rows. */
  sellerName?: string;
  sellerPartyRoleId?: string;
  /** Internal numeric id. Not usable as a REST path parameter — use `accountNumber`. */
  id?: number;
  /** Present only on the single-record read, not on search rows. */
  subscriberId?: string;
  /**
   * Tax-treatment codes assigned to this account. **Absent entirely when the account has none** —
   * not `null`, not an empty container — so test presence rather than truthiness. Undocumented:
   * the published OpenAPI carries no tax or exemption paths at all.
   *
   * Note the shape: a **singular** `code` key holds the array, and every element ALSO has a `code`
   * key. The value you want is at `taxExemptionCode.code[].code`, and reaching for `.code` one
   * level short yields an array where a string was expected, silently. Use
   * {@link taxExemptionCodesOf} rather than walking it.
   */
  taxExemptionCode?: TaxExemptionCodes;
  /**
   * Postal addresses. **A list** — an account can hold several, in different states, and each
   * carries its own `isSkipTax`. See {@link SubscriberAddress}.
   */
  address?: SubscriberAddress[] | SubscriberAddress;
  /**
   * Account-level "do not tax this account" switch. **This is not the exemption mechanism**, and
   * assuming it is will read every exempt account as taxable: across a live tenant
   * it was `false` on every account and on every address, while a minority of accounts carried genuine
   * {@link Subscriber.taxExemptionCode} entries. Exemption is the code list; this is a separate,
   * blunter flag.
   */
  isSkipTax?: boolean;
  /**
   * Stored payment methods, on the single-record read only. Card and bank numbers arrive masked; the
   * cardholder, expiry, bank name and billing address do not. Do not pass this on: use
   * `paymentMethodStatus`, which reduces it to a yes/no and a kind.
   */
  payInfo?: Rec[];
  [k: string]: any;
}

/** One tax-treatment code. */
export interface TaxExemptionCode {
  /**
   * The code itself. **A string, and not always numeric** — `TF` has been observed alongside
   * two-digit codes. Vendor-and-tenant vocabulary, extensible per instance, so never type this as
   * a union or a number, and never branch on a specific value inside this library.
   */
  code: string;
  /** OneBill's own label, e.g. `State and Local Sales Tax Exempt`. */
  description?: string;
  [k: string]: any;
}

/**
 * The container for {@link Subscriber.taxExemptionCode}.
 *
 * The singular key name is the API's, not a mistake here. It is typed to accept a bare object as
 * well as an array because a field named `code` holding a list invites a server to send one entry
 * unwrapped; {@link taxExemptionCodesOf} normalises both.
 */
export interface TaxExemptionCodes {
  code?: TaxExemptionCode[] | TaxExemptionCode;
  [k: string]: any;
}

/** One postal address on a subscriber. */
export interface SubscriberAddress {
  addLine1?: string;
  addLine2?: string;
  city?: string;
  /** Two-letter state code. Comparable with an invoice tax line's `groupCode`. */
  state?: string;
  zip?: string;
  country?: string;
  /** Per-address tax-skip flag, independent of the account-level one. */
  isSkipTax?: boolean;
  defaultBilling?: boolean;
  defaultShipping?: boolean;
  id?: number | string;
  [k: string]: any;
}

/**
 * The tax-treatment codes on a subscriber, normalised to a flat list.
 *
 * Returns `[]` when the account has none, which is the common case. Tolerates the container being
 * absent, and a single entry arriving unwrapped instead of in an array.
 *
 * **Returns objects, not strings** — `{ code, description }`, because the descriptions are worth
 * keeping. So `.includes('34')` is quietly false and `.join(',')` is quietly
 * `"[object Object]"`; neither errors. Use {@link hasTaxExemptionCode} for a membership test, or
 * `.map(c => c.code)` for the bare codes.
 *
 * **The codes are not interpreted here, deliberately.** They are the tax vendor's vocabulary and
 * are extended per tenant — a helper like `isSalesTaxExempt()` would bake one jurisdiction's
 * meanings into a general-purpose library, which is the same rule that keeps namespace constants
 * out of the link codec. Map codes to meaning in your own configuration.
 *
 * **Which codes an account carries depends on its state.** Observed live across one tenant:
 * Indiana accounts carried a single sales-tax code; Michigan accounts carried use-tax codes;
 * a Florida account carried six, including excise and gross-receipts codes with no Midwest
 * equivalent. So a code set is only meaningful against the jurisdiction it applies to — see
 * {@link taxJurisdictionsOf}.
 */
export function taxExemptionCodesOf(subscriber: Subscriber): TaxExemptionCode[] {
  const container = subscriber?.taxExemptionCode;
  if (container === undefined || container === null) return [];
  const raw = container.code;
  if (raw === undefined || raw === null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.filter((e): e is TaxExemptionCode => {
    return typeof e === 'object' && e !== null && typeof (e as TaxExemptionCode).code === 'string';
  });
}

/**
 * Does this subscriber carry a given tax-treatment code?
 *
 * The membership test, which is the question most callers have — `taxExemptionCodesOf` returns
 * {@link TaxExemptionCode} **objects** rather than strings, because the descriptions are worth
 * keeping, and that makes `codes.includes('34')` quietly false and `codes.join(',')` quietly
 * `"[object Object]"`. Neither errors, so use this rather than comparing the list yourself.
 *
 * The code to look for is **yours to supply**: this compares, it does not interpret. Comparison is
 * exact after trimming — codes are vendor vocabulary and case is not ours to normalise.
 */
export function hasTaxExemptionCode(subscriber: Subscriber, code: string): boolean {
  const wanted = String(code ?? '').trim();
  if (wanted === '') return false;
  return taxExemptionCodesOf(subscriber).some((c) => c.code.trim() === wanted);
}

/**
 * The distinct states this subscriber has an address in, upper-cased.
 *
 * The exemption codes themselves carry **no jurisdiction of their own** — verified live, the only
 * keys on a code entry are `code` and `description`. The jurisdiction comes from the account's
 * addresses, which is why this exists next to {@link taxExemptionCodesOf}: answering "is this
 * account correctly exempt" needs the codes, the states, and the invoice's own per-jurisdiction tax
 * lines together.
 *
 * Most accounts return one state. An account can span several, so this returns a list rather than
 * a single value.
 */
export function taxJurisdictionsOf(subscriber: Subscriber): string[] {
  const raw = subscriber?.address;
  if (raw === undefined || raw === null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const seen = new Set<string>();
  for (const a of list) {
    const st = typeof a?.state === 'string' ? a.state.trim().toUpperCase() : '';
    if (st !== '') seen.add(st);
  }
  return [...seen];
}

/** One page of a subscriber search. */
export interface SubscriberSearchPage {
  /** The rows in this page. Absent rather than empty when nothing matched. */
  subscriber?: Subscriber[];
  /** The number of rows in THIS page — not the total matching the query. */
  resultSize?: number;
  /**
   * Total rows matching the query, on the endpoints that report it. **Never assume it exists.**
   *
   * Verified live 2026-07-31: subscriber search and `OrderService/v1/orders` return it; leads,
   * invoices, and products return `resultSize` only. The published spec is wrong in both
   * directions — it omits `totalCount` from the subscriber schema (where it is present) and claims
   * orders are the only endpoint that has it.
   *
   * Pagination that stops when this is missing therefore terminates after one page on some
   * endpoints and not others. See `listAllSubscribers` for the rule that works either way.
   */
  totalCount?: number;
  status?: string;
  [k: string]: any;
}

/**
 * A lead (prospect) as the lead search returns it. Leads live under `SubscriberService` and share the
 * account-number space with subscribers (`CLI00000`), so an account number alone does not say which it is:
 * a quote can belong to either. Verified live 2026-12-12: the search rows carry these keys, under the
 * array key `subscriber` (not `lead`), with `resultSize` but no `totalCount`.
 */
export interface Lead {
  accountNumber: string;
  accountName?: string;
  companyName?: string;
  accountStatus?: string;
  accountType?: string;
  /** The lead's email address. Named `emailId` on the wire. */
  emailId?: string;
  phoneNumber?: string;
  externalId?: string;
  createdDate?: string;
  sellerName?: string;
  [k: string]: any;
}

/** One page of a lead search. Note the array key is `subscriber`, as on the subscriber search. */
export interface LeadSearchPage {
  subscriber?: Lead[];
  /** The number of rows in THIS page. The lead search reports no `totalCount`. */
  resultSize?: number;
  status?: string;
  [k: string]: any;
}

/** Options accepted by the lead search endpoint. */
export interface LeadSearchOptions {
  searchBy?: string;
  searchString?: string;
  orderBy?: string;
  ascending?: boolean;
  startCount?: number;
  resultCount?: number;
}

/** Options accepted by the subscriber search endpoint. */
export interface SubscriberSearchOptions {
  /**
   * Account status to return. **Undocumented, and the default is a trap:** omitting it returns
   * ACTIVE accounts only, silently excluding closed ones, with no indication that anything was left
   * out. Verified live 2026-07-31 — a search reporting a total omitted every closed subscriber, and
   * they were reachable only via `status: 'Closed'`.
   *
   * Accepted values are `Active`, `Closed`, and `Inactive` — a **coarser vocabulary than the UI's**,
   * which additionally offers Delinquent, Pending Closed, Suspended and Pending Suspended. Those
   * four are query-rejected. There is **no "all" value**; to cover everything you must query each
   * status and merge, which is what `listAllSubscribers` does.
   *
   * An unrecognised status fails with `10PARWS0018 "Find Customer has been failed."` as an in-band
   * error at HTTP 200 — so a typo is loud, provided the caller checks for in-band errors.
   */
  status?: string;
  /** The field name to search on. OneBill documents no vocabulary of legal values. */
  searchBy?: string;
  /** The value to search for. OneBill supports one field at a time. */
  searchString?: string;
  orderBy?: string;
  ascending?: boolean;
  /** Row offset, not page index. */
  startCount?: number;
  /** Rows per page. */
  resultCount?: number;
}

/** A charge attached to a subscription offer. */
export interface SubscriptionCharge {
  /** `REC`, `USAGE`, or `ONE_TIME`. */
  type?: string;
  name?: string;
  cycleMode?: string;
  cycleUnit?: string;
  cycleWhen?: string;
  [k: string]: any;
}

/** One offer within a subscription. */
export interface SubscriptionOffer {
  name?: string;
  subsOfferId?: string;
  /** Decimal string, e.g. `"2.0000000000"`. */
  quantity?: string;
  status?: number;
  activationStartDate?: string;
  activationEndDate?: string;
  subscriptionCharge?: SubscriptionCharge[];
  [k: string]: any;
}

/** A subscription held by a subscriber. */
export interface Subscription {
  subscriptionId?: string;
  /**
   * Usually an opaque composite label, e.g. `SUB00000-PRODUCT-Tier` — but **not always**.
   *
   * Some products deliberately override it to carry a routable value, which is how a usage product
   * points at the PBX domain whose minutes it bills. Treating this field as universally opaque
   * misses that; treating it as universally meaningful is worse. Which products override it is
   * deployment-specific configuration — see `findUsageSubscriptions`.
   */
  subscriptionIdentifier?: string;
  accountId?: string;
  /**
   * Subscription state. Typed loosely on purpose: the published spec says number, and a string
   * (`"ACTIVE"`) has been observed on the wire. The vocabulary is undocumented either way, so this
   * library reads activation dates rather than interpreting it.
   */
  state?: number | string;
  quantity?: string;
  activationStartDate?: string;
  activationEndDate?: string;
  subscriptionOffer?: SubscriptionOffer[];
  /** Per-subscription key/value bag. */
  subsServiceAttribute?: { parameter?: string; value?: string; [k: string]: any }[];
  serviceAddress?: Rec;
  [k: string]: any;
}

/** The envelope returned by the subscriber-subscriptions endpoint. */
export interface SubscriptionsResponse {
  subscriptions?: Subscription[];
  resultSize?: number;
  status?: string;
  [k: string]: any;
}

/**
 * An order, which in OneBill is also how a **quote** is represented — a quote is an order in a
 * quote state, not a separate object.
 *
 * As with `Subscriber`, two endpoints return order-shaped objects at different levels of detail,
 * and this one interface covers both.
 *
 * **The state field is named differently on each.** Search rows carry `state`; the single-record
 * read carries `orderState`. Reading only one of them silently sees `undefined` half the time, so
 * both are declared here and {@link orderStateOf} reads whichever is present.
 */
export interface Order {
  /** The order number, e.g. `OR00000`. The identifier the REST paths accept. */
  orderNumber?: string;
  /** Numeric state, on **search rows**. See `ORDER_STATE_FILTERS`. */
  state?: number;
  /** Numeric state, on the **single-record read**. Same vocabulary as `state`. */
  orderState?: number | string;
  /**
   * Text status — **do not match on this.** The two endpoints spell it differently for the same
   * order: search rows return `"Quote Created"` and `"Quote Expired"`, while the single-record read
   * returns `"QuoteCreated"` and `"QuoteExpired"` with no space (verified live 2026-08-05). Code
   * comparing against one spelling works while iterating a list and silently stops working after a
   * `getOrder()`.
   *
   * Match on the numeric state instead — {@link orderStateOf} and {@link isQuoteOrder}.
   */
  orderStatus?: string;
  accountNumber?: string;
  accountName?: string;
  orderName?: string;
  orderId?: string;
  orderAmount?: string;
  taxAmount?: string;
  subtotal?: string;
  surchargeAmount?: string;
  surchargeTaxAmount?: string;
  couponDiscountAmount?: string;
  currency?: string;
  currencySymbol?: string;
  orderType?: number;
  itemCount?: number;
  createdDate?: string;
  createdBy?: string;
  fulfilledDate?: string;
  orderSubmissionDate?: string;
  /** Present on quotes: when the quote stops being valid. */
  expiryDate?: string;
  /** Present on quotes. Matches the `-N` suffix on `QuoteDocument.docName`. */
  quoteVersion?: number | string;
  /** Present on quotes. */
  isQuoteExpired?: boolean;
  /**
   * Present on quotes: whether SelfCare may show this quote. Only one of two switches: SelfCare also needs
   * its role's Quotes permission. It defaults on (48 of 52 quotes on a live tenant, 2026-12-17), so turning
   * on the role permission publishes nearly every existing quote at once.
   */
  selfcareVisibility?: boolean;
  /** Present on the single-record read. `accContactId` names the contact the order is for. */
  customerDetail?: Rec;
  /** The order's line items, each carrying its own charge and tax detail. */
  orderElement?: Rec[];
  sellerName?: string;
  submitter?: string;
  [k: string]: any;
}

/** One page of an order search. */
export interface OrderSearchPage {
  /** The rows in this page. Note the key is singular, as on the subscriber search. */
  order?: Order[];
  /** Total rows matching the query. Present on this endpoint — but see `SubscriberSearchPage.totalCount`. */
  totalCount?: number;
  startCount?: number;
  endCount?: number;
  status?: string;
  [k: string]: any;
}

/** Options accepted by the order search endpoint. */
export interface OrderSearchOptions {
  /**
   * The field to filter on. **The only pair observed to have any effect is
   * `searchBy: 'state'` with a numeric `searchString`.**
   *
   * Verified live 2026-08-05: `orderType`, `orderStatus`, `status`, `state`, `orderState`,
   * `orderCategory`, `includeQuote`, `includeQuotes`, `isQuote`, `quote` and `showQuote` are all
   * accepted and then **silently ignored** — every one returned the unfiltered result set. A filter
   * that does nothing and says nothing is the failure mode to design around here.
   */
  searchBy?: string;
  /** The value to filter by. With `searchBy: 'state'`, one of the `ORDER_STATE_FILTERS` codes. */
  searchString?: string;
  orderBy?: string;
  ascending?: boolean;
  /** Row offset, not page index. */
  startCount?: number;
  /** Rows per page. */
  resultCount?: number;
}

/**
 * The rendered PDF of an order or quote, as returned by the `quoteDocument` endpoint.
 *
 * `pdfBase64` is standard base64 of the PDF bytes — pass it to {@link quotePdfBytes} to get
 * something you can write to disk or return from a Worker.
 */
export interface QuoteDocument {
  /** Base64-encoded PDF. Observed to begin `JVBERi0` (`%PDF-`). */
  pdfBase64: string;
  /** OneBill's own name for the document, e.g. `OR00000-1`, where the suffix is the quote version. */
  docName?: string;
  /** The raw envelope, for anything this interface does not model. */
  raw?: Rec;
}

/** The envelope the `quoteDocument` endpoint actually returns. */
export interface QuoteDocumentResponse {
  quotePdf?: string;
  quoteDocName?: string;
  status?: string;
  [k: string]: any;
}

/**
 * Decode {@link QuoteDocument.pdfBase64} into the PDF's bytes.
 *
 * Uses `atob`, which is a Web API present in Workers, browsers and Node — deliberately not
 * `Buffer`, which would bind this library to Node. Write the result with `fs.writeFileSync`, hand
 * it to `new Response(bytes, ...)` in a Worker, or feed it to an e-signature API.
 *
 * Throws if the string is not valid base64 or does not decode to a PDF. Failing here is better
 * than handing a caller a corrupt file: OneBill answers with HTTP 200 even when something has gone
 * wrong, so a truncated or error-shaped payload would otherwise be written to disk as a `.pdf`
 * that no reader can open.
 */
export function quotePdfBytes(doc: QuoteDocument): Uint8Array {
  return decodePdfBase64(doc.pdfBase64, 'Quote document');
}

/**
 * Decode {@link InvoicePdf.pdfBase64} into the PDF's bytes.
 *
 * Same contract and same guarantees as {@link quotePdfBytes} — see it for why this validates
 * rather than trusting the payload.
 */
export function invoicePdfBytes(doc: InvoicePdf): Uint8Array {
  return decodePdfBase64(doc.pdfBase64, 'Invoice document');
}

/**
 * The shared decode behind {@link quotePdfBytes} and {@link invoicePdfBytes}.
 *
 * One implementation on purpose: both endpoints answer HTTP 200 when something has gone wrong, so
 * the validation is the whole value of these functions, and two copies of it would eventually be
 * two different amounts of validation.
 */
function decodePdfBase64(b64: unknown, what: string): Uint8Array {
  if (typeof b64 !== 'string' || b64 === '') {
    throw new Error(`${what} has no PDF payload`);
  }

  let binary: string;
  try {
    binary = atob(b64);
  } catch {
    throw new Error(`${what} payload is not valid base64`);
  }

  // Check the magic number BEFORE allocating, so a garbage payload — an HTML error page, say —
  // costs nothing. `%PDF-` was present on every document these endpoints returned.
  if (binary.slice(0, 5) !== '%PDF-') {
    throw new Error(
      `${what} payload is not a PDF (starts with ${JSON.stringify(binary.slice(0, 8))})`,
    );
  }

  // `atob` output is Latin-1 by specification, so every code unit is 0-255 and this is exact.
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Base64 to bytes, with no assertion about what the bytes are. */
function decodeBase64(b64: string, what: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(b64);
  } catch {
    throw new Error(`${what} payload is not valid base64`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * The order's state, from whichever field this particular response shape carries it in.
 *
 * Search rows use `state`, the single-record read uses `orderState`, and the single-record value
 * has been observed as both a number and a string. Normalized to a number here, or `undefined`
 * when neither field is present or the value is not numeric.
 */
export function orderStateOf(order: Order): number | undefined {
  const raw = order.state ?? order.orderState;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Every numeric state observed on a quote, across **both** response shapes.
 *
 * The union is necessary because the two endpoints do not agree on the number. Verified live
 * 2026-08-05, same orders read both ways:
 *
 * | search row | single-record read |
 * |---|---|
 * | `1034` "Quote Created" | `"1034"` "QuoteCreated" |
 * | `1034` "Quote Expired" | `"1007"` "QuoteExpired" |
 * | `1002` "Quote Expired" | `"1007"` "QuoteExpired" |
 * | `1035` "Quote Draft" | `"1035"` "QuoteDraft" |
 * | `1002` "Quote Sent" | `"1002"` "QuoteSent" |
 * | `1020` "Quote Verified" | `"1020"` "QuoteVerified" |
 * | not listed | `"1009"` "QuoteDeleted" |
 *
 * The last four were verified live 2026-12-21. `1035` is saved but not yet created. `1002` is sent to
 * the subscriber, either for e-signature or as a plain notification; the API does not say which.
 * `1020` is signed through OneBill's own e-signature step, and is still a quote until it is placed as
 * an order. `1009` is a quote discarded in the UI: no search lists it, not even a search for `1009`,
 * but `getOrder` still returns it and its PDFs stay retrievable.
 *
 * So an expired quote is state `1034`/`1002` when listed and `1007` when fetched. Non-quote orders
 * do **not** remap — 1005, 1006, 1016 and 1030 each came back unchanged from both endpoints — and
 * `1007` was never seen on a non-quote order, which is what makes including it safe rather than a
 * source of false positives.
 */
const QUOTE_STATES = new Set([1002, 1007, 1009, 1020, 1034, 1035]);

/**
 * Is this order a quote?
 *
 * Decided on the **numeric state**, deliberately, because every textual route is booby-trapped:
 * {@link Order.orderStatus} is spelled with a space on search rows and without one on the
 * single-record read (`"Quote Created"` vs `"QuoteCreated"`), so a string comparison is a bug
 * waiting for whichever endpoint the caller happened not to test against.
 *
 * Even the numbers disagree between the two shapes, so this matches the **union** of the states a
 * quote has been observed to hold — see {@link QUOTE_STATES}. That union is empirical rather than
 * documented; a deployment with quote states we have never seen would need them added, so treat it
 * as a lower bound rather than a closed vocabulary.
 *
 * Returns `false` when the state is absent rather than guessing, so a partially-populated record
 * never reads as a quote by accident.
 */
export function isQuoteOrder(order: Order): boolean {
  const state = orderStateOf(order);
  return state !== undefined && QUOTE_STATES.has(state);
}

// ---------------------------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------------------------

/**
 * A row from the invoice list endpoint.
 *
 * This is the thin summary shape. The rated detail — charge lines, and the individual usage events
 * behind a metered charge — lives only on the single-invoice read; see
 * `OneBillReadClient.getInvoiceDetail`.
 */
export interface Invoice {
  /** e.g. `INV00000`. The identifier the single-invoice endpoints take. */
  invoiceNumber: string;
  accountNumber?: string;
  /** ISO-8601 with offset, e.g. `2026-02-02T00:00:00-07:00`. */
  invoiceDate?: string;
  dueDate?: string;
  /** Invoice total including tax. */
  amount?: number;
  /** Outstanding balance. `0` once paid. */
  dueAmount?: number;
  /** `Due`, `Paid`, … */
  status?: string;
  currency?: string;
  billNumber?: string;
  invoiceGenerationPreference?: number;
  [k: string]: any;
}

/** One page of an invoice search. */
export interface InvoiceSearchPage {
  /** The rows in this page. Absent rather than empty when nothing matched. */
  invoice?: Invoice[];
  /** The number of rows in THIS page — not the total matching the query. */
  resultSize?: number;
  /**
   * **This endpoint does not report it.** Declared only so code shared with the subscriber and
   * order searches type-checks; verified absent live 2026-07-31 and again 2026-09-02.
   *
   * Pagination that stops when `totalCount` is missing therefore returns page one as the whole
   * result set here. See `listAllInvoices` for the rule that works either way.
   */
  totalCount?: number;
  /** Sum of `dueAmount` across the matched rows. */
  totalDueAmount?: number;
  status?: string;
  [k: string]: any;
}

/** Options accepted by the invoice search endpoint. */
export interface InvoiceSearchOptions {
  /**
   * Restrict to one account. **Optional** — omitting it lists invoices across the whole tenant,
   * which the published spec does not say (it documents `accountNumber` without marking it
   * optional). Verified live 2026-09-02: an unfiltered page returned rows for three distinct
   * accounts.
   */
  accountNumber?: string;
  /** Row offset, not page index. Honoured here — verified live. */
  startCount?: number;
  /** Rows per page, capped at 50 by the server. */
  resultCount?: number;
}

/**
 * The envelope the single-invoice endpoint returns. Which field is populated depends on the
 * `contentType` requested — see `OneBillReadClient.getInvoiceDetail` for the trap in that
 * parameter.
 */
export interface InvoiceDocumentResponse {
  /** `contentType=json`: the structured invoice. */
  invoice?: InvoiceDetail;
  /**
   * `contentType=xml`: the invoice as XML. **An array of chunks that must be joined** — every
   * sample so far has had exactly one element, so code that reads `invoiceXml[0]` looks correct
   * and would silently truncate the day it is not.
   */
  invoiceXml?: string[] | string;
  /** `contentType=pdf` (and the server's default when `contentType` is omitted): base64 PDF. */
  invoicePdf?: string;
  invoiceFileName?: string;
  savedInCloud?: boolean;
  /** `OK`, or `Bad Request` when the in-band validation failed. */
  status?: string;
  /** Present instead of a payload when the request was rejected in-band at HTTP 200. */
  validationResponse?: Rec;
  [k: string]: any;
}

/**
 * The structured invoice returned by `contentType=json`.
 *
 * **Deliberately thin.** The rated detail is buried four levels deep under a field that repeats its
 * own name (`accountInvoiceElements.accountInvoiceElements`), and every level is an array. Reach it
 * with `flattenInvoice` rather than walking this by hand — that walk is the part callers get wrong.
 */
export interface InvoiceDetail {
  invoiceNumber?: string;
  accountNumber?: string;
  /** `MM/dd/yyyy`. Note this is NOT the ISO shape the list endpoint returns. */
  invoiceDate?: string;
  invoiceDuedate?: string;
  /** Start of the billing period this invoice covers, `MM/dd/yyyy`. */
  cycleStart?: string;
  /** End of the billing period, `MM/dd/yyyy`. */
  cycleEnd?: string;
  /**
   * Charges before tax: charge lines + account-level surcharges + `totalDiscount`.
   * `reconcileInvoice` checks a flattened invoice against exactly this.
   */
  totalCurrentCharge?: number;
  /** Negative when a discount applies. Already reflected in `totalCurrentCharge`. */
  totalDiscount?: number;
  totalSurcharge?: number;
  currency?: string;
  currencyCode?: string;
  /** One entry per billed account — a parent invoice carries its children here too. */
  accountInvoiceElements?: Rec[];
  enhancedAccountSummary?: Rec;
  accountSummary?: Rec;
  [k: string]: any;
}

/**
 * A file attached to a subscriber — a contract, a tax exemption certificate, a receipt.
 *
 * This is an **attachment repository, not where OneBill's own rendered documents live**: every row
 * observed across a live tenant was hand-uploaded, and no generated artefact appears here, not even
 * invoices. Use `getInvoicePdf` for a rendered invoice.
 */
export interface SubscriberDocument {
  /** OneBill's identifier for the attachment. */
  id?: number | string;
  /**
   * The file name as uploaded, without an extension — e.g. `StateUseTaxExemption`.
   *
   * **In practice this is the only reliable handle on what a document is**, because
   * {@link SubscriberDocument.type} is frequently absent. See that field.
   */
  name?: string;
  /**
   * The document category chosen at upload — `Contract`, `Supporting Document`, `Quote`, `Invoice`,
   * `Receipt`, `Consent`.
   *
   * **Do not filter on this.** The upload form marks Document Type required, yet the API stopped
   * returning it: across a live tenant, every document uploaded from **2025-05-12** onward came
   * back with no `type` at all, while every one uploaded through **2024-11-22** carried it — a
   * clean split with zero overlap either side.
   *
   * It tracks neither the type chosen at upload nor the visibility flag. A document uploaded as an
   * externally-visible `Contract` came back untyped exactly as an internal `Supporting Document`
   * did, so "untyped" does not mean "internal" and does not mean "no type was chosen".
   *
   * The practical consequence: `documents.filter(d => d.type === 'Supporting Document')` silently
   * omits every *recent* document — which is precisely where a current tax exemption certificate
   * will be. Match on {@link SubscriberDocument.name} instead, and treat `type` as a hint that
   * exists only on older records.
   */
  type?: string;
  /** A free-text reference entered at upload. Optional in the form and usually empty. */
  number?: string;
  /** Format label, e.g. `PDF`. Not a MIME type. */
  contentType?: string;
  /** The file itself, base64-encoded. Decode with {@link subscriberDocumentBytes}. */
  content?: string;
  /** Size in bytes, as OneBill reports it. */
  contentSize?: number | string;
  /** Whether the document is marked internal-only in the portal. */
  isVisibilityInternal?: boolean;
  uploadedOn?: string;
  uploadedBy?: string;
  [k: string]: any;
}

/** A file to attach to a subscriber. See `OneBillWriteClient.uploadSubscriberDocument`. */
export interface NewSubscriberDocument {
  content: Uint8Array;
  /** Format label, not a MIME type: `pdf`. */
  contentType: string;
  /** `Contract`, `Supporting Document`, `Quote`, `Invoice`, `Receipt` or `Consent`. */
  type: string;
  name: string;
  /** A free-text reference, returned on later reads. */
  number?: string;
  fileName: string;
  /** `true` marks the document internal. `false` shows as visibility "All" in OneBill. */
  internal: boolean;
}

/**
 * The envelope the subscriber-documents endpoint returns.
 *
 * **`documents` is absent, not empty, when the account has none** — on a live tenant roughly half
 * the accounts omitted the key entirely. Code shaped as `res.documents.length` throws on the majority
 * case; `getSubscriberDocuments` normalises it to an array.
 */
export interface SubscriberDocumentsResponse {
  documents?: SubscriberDocument[] | SubscriberDocument;
  status?: string;
  [k: string]: any;
}

/**
 * Decode {@link SubscriberDocument.content} into the file's bytes.
 *
 * Validates the `%PDF-` magic number only when the document announces itself as a PDF — every row
 * observed so far did, but the upload form accepts other formats and rejecting them here would be
 * wrong. Everything else is decoded without a format assertion.
 */
export function subscriberDocumentBytes(doc: SubscriberDocument): Uint8Array {
  const b64 = doc?.content;
  if (typeof b64 !== 'string' || b64 === '') {
    throw new Error(
      `Subscriber document ${JSON.stringify(doc?.name ?? doc?.id ?? '(unnamed)')} has no content`,
    );
  }
  const isPdf = String(doc.contentType ?? '').trim().toUpperCase() === 'PDF';
  return isPdf
    ? decodePdfBase64(b64, `Subscriber document ${JSON.stringify(doc.name ?? '(unnamed)')}`)
    : decodeBase64(b64, `Subscriber document ${JSON.stringify(doc.name ?? '(unnamed)')}`);
}

/** A rendered invoice PDF, as returned by `contentType=pdf`. */
export interface InvoicePdf {
  /** Base64-encoded PDF. */
  pdfBase64: string;
  /** OneBill's own filename for the document. */
  fileName?: string;
  /** The raw envelope, for anything this interface does not model. */
  raw?: Rec;
}

/** One row of `ProductService/v1/products`. */
export interface ProductSummary { id?: string; code?: string; name?: string; categoryName?: string; status?: string; [k: string]: any }
/** One price plan under a product, from `ProductService/v1/products/{code}`. */
export interface PricePlanInfo { id?: string; code?: string; name?: string; pricePlanType?: string; priceplanStatus?: string; [k: string]: any }
export interface Product extends ProductSummary { pricePlanInfos?: PricePlanInfo[] }
export interface ProductsResponse { product?: ProductSummary[]; resultSize?: number; status?: string; [k: string]: any }

// ---------------------------------------------------------------------------------------------
// Order validation
// ---------------------------------------------------------------------------------------------

/** One line of a draft order for `validateOrder`. Field names and string-typed numbers are the wire's. */
export interface DraftOrderElement {
  /** `'2'` for a price plan, as observed on every plan line. */
  type: string;
  /** The price plan's id (`PricePlanInfo.id`), not its code. */
  referenceId: string;
  /** `'New'` for a new subscription. */
  actionType: string;
  quantity: string;
  /** ISO timestamp with offset, as the UI sends. */
  fulfilledDate?: string;
  term?: number;
  termMode?: string;
  /** An address id from the account's `address[]`. */
  shipAddId?: string;
  /** Percent off the line, e.g. `'10'`. OneBill's spelling. */
  overridenVariableDiscount?: string;
  /** End the discount after this many cycles. */
  discountCycle?: number;
  /** The cycles the discount applies to, e.g. `'3-5,7'`. */
  flexibleDiscountCycle?: string;
  /** Price overrides. A price below the charge's floor is refused. */
  overrideCharge?: { chargeId: string; chargeType: string; amount: number }[];
}

/**
 * A draft order for `validateOrder`. Closed on purpose: `validateOrder` sends only these fields, so
 * an order-level flag such as `orderState` or `billThisOrder` can never reach the endpoint through it.
 */
export interface DraftOrder {
  accountNumber: string;
  orderElement: DraftOrderElement[];
}

/** OneBill's pricing of a draft order: totals as decimal strings, with per-line detail in `element`. */
export interface OrderValidation {
  chargeDetail?: {
    grossAmount?: string;
    discountAmount?: string;
    subtotal?: string;
    taxAmount?: string;
    netAmount?: string;
    [k: string]: unknown;
  };
  element?: Rec[];
  [k: string]: any;
}

/** One reason OneBill refused a draft order. */
export interface OrderValidationProblem {
  /** e.g. `10ORD3113` for a price below the floor. */
  code: string;
  message: string;
  /** The values substituted into the message, e.g. the item and the floor. */
  values: string[];
}

/** `validateOrder`'s answer. */
export type OrderValidationResult =
  | { ok: true; validation: OrderValidation }
  | { ok: false; problems: OrderValidationProblem[] };
