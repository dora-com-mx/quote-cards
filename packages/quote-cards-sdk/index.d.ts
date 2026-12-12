export declare const VERSION: '0.1.0-alpha.9';
export type CoverageStatus = 'covered' | 'not_covered' | 'unknown' | 'not_comparable';
/** Closed premium currency allowlist. Omitted or null currency defaults to MXN. */
export type QuoteCurrency = 'MXN' | 'USD';
/** Closed payment-frequency allowlist. Omitted or null frequency defaults to annual. */
export type PaymentFrequency = 'annual' | 'monthly';
export type QuoteCardsTheme = 'default' | 'high-contrast';

export interface CoveragePresentation {
  /** Legacy configuration accepted; comparisons use the confirmed-only policy. */
  unknownIndicator?: 'cross' | 'question';
}
/** Display only: unknown never becomes carrier-confirmed exclusion. */
export declare function resolveCoveragePresentation(status: CoverageStatus, configuration?: CoveragePresentation): Readonly<{sourceStatus: CoverageStatus; label: string; indicator: string; tone: 'success' | 'danger' | 'muted'}>;

export interface CoverageConditions {
  status: CoverageStatus;
  limit_in_mxn?: number | null;
  deductible_percentage?: number | null;
  payout_type?: string | null;
  conditions?: readonly string[];
  exclusions?: readonly string[];
}
export interface CoverageDetail {
  key: string;
  label: string;
  conditions: CoverageConditions;
}
export interface PaymentEntry {
  /** Entries retain supplied array order. A nonempty string label is displayed as supplied; an empty or non-string label displays Pago N, where N is the one-based array position. */
  label: string;
  amount: number;
}
export interface QuotePrice {
  headline_price?: number | null;
  total: number;
  /** Authoritative ordered schedule for either annual or monthly quotes. */
  payments?: readonly PaymentEntry[];
  /** Monthly schedule fallback when payments is not an array. */
  first_payment?: number | null;
  subsequent_payment?: number | null;
  /** Monthly schedule fallback count. Independently, even with payments[], a valid total and count yield the monthly headline total / (subsequent_payments + 1); otherwise headline_price is used. */
  subsequent_payments?: number | null;
}
export interface PremiumBreakdown {
  net?: number | null;
  rights?: number | null;
  taxes?: number | null;
  surcharges?: number | null;
  discount?: number | null;
  insured_amount?: number | null;
  total?: number | null;
}
export interface ExploreOffer {
  id: string;
  carrier: string;
  product: string;
  /** Optional decorative same-origin HTTP(S) image; external and executable URLs are ignored. */
  logo_url?: string;
  /** Exact closed token: MXN or USD. Omitted/null defaults to MXN; no casing normalization. */
  currency?: QuoteCurrency | null;
  tax_included?: boolean;
  annual_price?: number;
  annual_quote?: QuotePrice;
  monthly_quote?: QuotePrice | null;
  premium_breakdown?: Partial<Record<PaymentFrequency, PremiumBreakdown | null>>;
  coverage_details?: readonly CoverageDetail[];
  exclusions?: readonly string[];
  [publicPresentationField: string]: unknown;
}
export interface QuoteCardsState {
  readonly savedOfferIds: readonly string[];
  readonly comparedOfferIds: readonly string[];
  readonly frequencyByOfferId: Readonly<Record<string, PaymentFrequency>>;
}
export interface QuoteCardsOptions {
  offers: readonly ExploreOffer[];
  siblingsByOfferId?: Readonly<Record<string, readonly ExploreOffer[]>>;
  savedOfferIds?: readonly string[];
  comparedOfferIds?: readonly string[];
  /** Exact annual/monthly values; null values resolve to annual. */
  frequencyByOfferId?: Readonly<Record<string, PaymentFrequency | null>> | null;
  /** Exact annual/monthly token; omitted/null resolves to annual. */
  defaultFrequency?: PaymentFrequency | null;
  theme?: QuoteCardsTheme;
  /** Closed display policy; omitted update retains current policy, {} resets default. */
  coveragePresentation?: CoveragePresentation;
  onSave?: (event: {offer: ExploreOffer; pressed: boolean}) => void;
  onShare?: (event: {offer: ExploreOffer}) => void;
  onCompare?: (event: {offer: ExploreOffer; pressed: boolean}) => void;
  /** Lifecycle hook for host-owned asynchronous enrichment; no data authority. */
  onDialogOpen?: (event: {kind: 'details' | 'comparison'}) => void;
  onDetails?: (event: {offer: ExploreOffer; source: 'explicit' | 'primary' | 'surface' | 'host'}) => void;
  onContinue?: (event: {offer: ExploreOffer; frequency: PaymentFrequency}) => void;
  onFrequency?: (event: {offer: ExploreOffer; frequency: PaymentFrequency}) => void;
}
export interface QuoteCardsHandle {
  update(options: QuoteCardsOptions): void;
  /** Open canonical details for an exact mounted offer ID. Returns false for an
   * unknown ID, destroyed or disconnected mount, dialog already open in the mount,
   * details creation already in progress, or a synchronously cancelled opening.
   * A pending comparison before showModal is not guarded. Invalid options can throw;
   * callback exceptions propagate after cleanup. returnToParent replaces continuation
   * with a close/back action (no provider mutation). */
  openDetails(offerId: string, options?: {trigger?: Element | null; returnToParent?: boolean}): boolean;
  getState(): QuoteCardsState;
  destroy(): void;
}
export declare function mountQuoteCards(container: Element, options: QuoteCardsOptions): QuoteCardsHandle;

export declare function createCoverageBadge(status: CoverageStatus, value: string, qualifier: string | undefined, label: string, symbol?: boolean): HTMLSpanElement;

export declare function comparisonFact(key: string, coverage?: CoverageDetail): {value: string; detail: string; aria: string; symbol: boolean; sourceStatus: CoverageStatus; compareKey: string};

/** Opt-in diagnostics for offer identity and pricing. Does not authorize or mutate offers. */
export interface OfferIssue {
  path: string;
  code: 'missing' | 'invalid' | 'duplicate' | 'unsupported';
  message: string;
}
export declare function validateOffers(offers: unknown): OfferIssue[];
