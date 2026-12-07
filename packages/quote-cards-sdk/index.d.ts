export declare const VERSION: '0.1.0-alpha.7';
export type CoverageStatus = 'covered' | 'not_covered' | 'unknown' | 'not_comparable';
/** Closed premium currency allowlist. Omitted or null currency defaults to MXN. */
export type QuoteCurrency = 'MXN' | 'USD';
/** Closed payment-frequency allowlist. Omitted or null frequency defaults to annual. */
export type PaymentFrequency = 'annual' | 'monthly';
export type QuoteCardsTheme = 'default' | 'high-contrast';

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
  /** Host-authoritative display label. Entries render in supplied order. */
  label: string;
  amount: number;
}
export interface QuotePrice {
  headline_price?: number | null;
  total: number;
  /** Authoritative ordered schedule for either annual or monthly quotes. */
  payments?: readonly PaymentEntry[];
  /** First amount in the legacy monthly schedule; unused when payments is supplied. */
  first_payment?: number | null;
  /** Recurring amount in the legacy monthly schedule; unused when payments is supplied. */
  subsequent_payment?: number | null;
  /** Count for legacy monthly schedule rows when payments is absent. With or without
   * payments, a valid count and total give a monthly headline of total / (count + 1). */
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
  onSave?: (event: {offer: ExploreOffer; pressed: boolean}) => void;
  onShare?: (event: {offer: ExploreOffer}) => void;
  onCompare?: (event: {offer: ExploreOffer; pressed: boolean}) => void;
  onDetails?: (event: {offer: ExploreOffer; source: 'explicit' | 'primary' | 'surface'}) => void;
  onContinue?: (event: {offer: ExploreOffer; frequency: PaymentFrequency}) => void;
  onFrequency?: (event: {offer: ExploreOffer; frequency: PaymentFrequency}) => void;
}
export interface QuoteCardsHandle {
  update(options: QuoteCardsOptions): void;
  getState(): QuoteCardsState;
  destroy(): void;
}
export declare function mountQuoteCards(container: Element, options: QuoteCardsOptions): QuoteCardsHandle;
