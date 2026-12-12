# Quote cards API and data contract

The module exports `VERSION` (`'0.1.0-alpha.9'`) plus `validateOffers`, `comparisonFact`, `resolveCoveragePresentation`, `createCoverageBadge` and `mountQuoteCards(container: Element, options: QuoteCardsOptions): QuoteCardsHandle`. Types, including `ExploreOffer`, are exported from this package. For exact signatures see [index.d.ts](./index.d.ts); for installation see the [quickstart](./README.md).

## Mount options and local state

| Option | Meaning |
| --- | --- |
| `offers` (required) | Readonly array of `ExploreOffer`, in display order. Each top-level offer needs a unique, nonempty string `id`. Use stable IDs across updates. |
| `siblingsByOfferId` | Record keyed by selected offer ID, each value an ordered array of offers for the details comparison. Only entries with an ID and exactly matching `carrier` are shown. After filtering, the SDK checks for the selected offer by ID alone. If a sibling has that ID, its data supplies the selected comparison column instead of the top-level offer’s data. Duplicate siblings are not deduplicated and can produce repeated columns. Omit the selected top-level offer’s ID from its sibling array so the SDK prepends the selected offer itself, and deduplicate the remaining siblings by ID before passing the array. On a fresh mount, omitting the map shows only the selected offer. On update, omission retains the previous map. No lookup occurs. |
| `savedOfferIds`, `comparedOfferIds` | Optional arrays of IDs; initially empty. Explicit arrays replace local selections (use `[]` to clear). Unmatched IDs are discarded. Shortlisting does not open a table. Select at least two finalists and activate Comparar to open the comparison dialog. Solo diferencias starts checked; it compares customer-visible facts, not raw status differences. |
| `defaultFrequency` | `annual` or `monthly`. On **each** mount/update, omission or `null` means annual for offers without a retained or explicit frequency. It does not reset current selections. |
| `frequencyByOfferId` | Optional record of ID → requested frequency; an entry with `null` requests annual. Entries overlay retained state, not replace the map. Omitting the map, passing `null`, or passing `{}` does not clear retained choices. A valid request falls back to the available quote when only one exists. |
| `theme` | `default` (initial default) or `high-contrast`. Unknown runtime values fall back to `default`, unlike invalid currency/frequency tokens. |

**Frequency precedence:** An explicit `frequencyByOfferId` entry overrides retained state for that offer. Without an override, the SDK keeps the retained frequency if available; otherwise it uses `defaultFrequency` if supported, then annual if available, then the available quote. On mount and when an update introduces newly compared offers, frequencies resolve before either the cards or the comparison table renders. To preserve customer choices, do not resend blanket overrides on update; pass entries only for offers you intend to change.

### Callbacks (all optional)

| Callback | Payload | When |
| --- | --- | --- |
| `onSave` | `{offer, pressed}` | Save toggled; `pressed` is the new boolean state. |
| `onCompare` | `{offer, pressed}` | Comparison selection toggled; same boolean semantics. |
| `onShare` | `{offer}` | Share button activated. No sharing mechanism is invoked for you. |
| `onDetails` | `{offer, source}` | Local details activation: `explicit` for the details button, `primary` for Elegir, `surface` for the card, `host` for `openDetails`. Not a checkout event. |
| `onDialogOpen` | `{kind}` | Before showing a `details` or `comparison` dialog. |
| `onContinue` | `{offer, frequency}` | Continue activated inside details, with the displayed frequency. Does not close the dialog or navigate. |
| `onFrequency` | `{offer, frequency}` | Frequency button activated with `annual` or `monthly`. Not emitted for automatic fallback. |

Callbacks receive the host-supplied offer, are invoked synchronously, and are not awaited. There is no callback acknowledgement, retry or rollback protocol. Contain errors inside each callback: a synchronous exception interrupts the component’s event handler, and the SDK does not handle rejected promises. Reconcile durable decisions via `update` rather than treating a pressed state as confirmation.

`onDetails` runs **after** the dialog is attached to the DOM but **before** `showModal()` opens it. A synchronous update or destroy from a details callback can cancel the opening. The details hook precedes `onDialogOpen`.

### Handle lifecycle and failures

- Mount once per dedicated element. A non-DOM container throws `TypeError`; a second live mount in the same container throws `Error`. Separate containers have independent state.
- `update(options): void` requires `offers` **every time**. The component retains omitted callbacks, theme and siblings. It keeps saved/compared IDs and frequencies for remaining offers, prunes removed IDs, then applies explicit selections as described above. A successful update reuses the mount root but replaces the cards and closes open details. Do not retain child DOM references.
- When offers or authorization change, supply the complete, currently authorized `siblingsByOfferId` map. Even `update({offers: []})` retains the old map: if an ID returns, its stale same-carrier siblings can reappear in details.
- Mount/update prepare and render a detached candidate. Invalid offer IDs, non-array `offers`, non-array non-null `coverage_details`, non-object coverage entries, invalid frequency maps or unsupported currency/frequency tokens throw `TypeError`. Currency and coverage structure are checked for supplied siblings too; even frequency entries for unknown IDs must have valid tokens. Failed mount leaves the original children intact. Failed update leaves the previous UI, callbacks, state, dialog and focus intact. Retry in place only if the previous offers remain authorized and current. Otherwise follow the [context-switch procedure](#switching-quote-contexts). This is not exhaustive schema, arithmetic or business validation.
- `openDetails(offerId, {trigger, returnToParent}?)` opens details for a mounted ID; returns false for an unknown ID or a cancelled opening. Use `returnToParent: true` for a back action instead of continuation.
- `getState(): QuoteCardsState` returns a fresh frozen snapshot: readonly `savedOfferIds`, `comparedOfferIds` arrays and a readonly `frequencyByOfferId` record of resolved frequencies. Nothing is persisted by the SDK.
- `destroy(): void` closes dialogs, cleans up dialog listeners/observers, removes the mount root and releases the container. It does not clear an external live region. It is idempotent and does not restore pre-mount content. Updating a destroyed handle does nothing; mount again for a new instance.

#### Switching quote contexts

Capture the current generation token when starting a request. When authorization, freshness, customer or quote context changes:

1. Advance the generation to invalidate outstanding requests before clearing the view. Cancel those requests where possible.
2. Clear the external status (`status.textContent = ''`) and destroy the old handle with `cards.destroy()`.
3. Remount only with current authorized offers, a complete authorized siblings map and all callbacks bound to the new authorized context.

Immediately before any `cards.update(...)` or external live-region write from a response (including an error), verify that its token and authorized context are still current. Discard a late response for the old context; it must not repopulate the cards or status.

## Validate a projection

`validateOffers(value: unknown): OfferIssue[]` is optional, synchronous and DOM-free. For plain data it returns an array of `{path, code, message}` without echoing IDs, prices or other supplied values. For example, a second offer with a negative annual total reports `offers[1].annual_quote.total` with code `invalid`. Codes are `missing`, `invalid`, `duplicate` and `unsupported`. It checks identity, carrier, product, currency and supplied price structures; an absent quote is not a zero price. An empty list of issues is not proof of schema conformance, authorization, coverage correctness or pricing accuracy. Mount and update retain their existing behavior.

## Map an offer

Map only the fields your backend has already authorized and validated. For example, given an application DTO with an optional annual premium and an optional monthly plan, copy its supplied figures (including zero). Do not derive installments from annual totals or forward the raw envelope:

```js
function toOffer(row) {
  const offer = {id:row.quoteId, carrier:row.insurerName, product:row.planName, currency:row.currency};
  if (row.annualTotal != null) offer.annual_quote = {total:row.annualTotal};
  if (row.monthlyPlan != null) {
    offer.monthly_quote = {total:row.monthlyPlan.total, headline_price:row.monthlyPlan.headline,
      payments:row.monthlyPlan.payments.map(({label, amount}) => ({label, amount}))};
  }
  return offer;
}
```


Supply `id`, `carrier` and `product` strings. Currency is exactly `MXN` or `USD`; omitted/null means MXN, **not** “currency unknown”. Do not pass an unknown currency as null to get past validation. Tokens are case-sensitive and not trimmed. `tax_included: true` means included, `false` means excluded and omission means unreported. Never use false or zero as a placeholder for missing evidence.

### Prices and schedules

- `annual_quote` and `monthly_quote` are independent `QuotePrice` objects. Each supplied quote requires `total: number`. Omit an unavailable quote (`monthly_quote` also accepts `null`). `annual_price` is a legacy annual-only number: its *presence* counts as annual availability, so omit the property entirely when unavailable. With only one mode there is a static label instead of a toggle. With neither, the renderer can show a frequency label and `No informado`; withhold unusable offers rather than treating that label as evidence of availability.
- Annual card headline: `annual_quote.total`, falling back to `annual_price` if nullish. Monthly card headline: if `total` and `subsequent_payments` are valid, the displayed monthly **average** is `total / (subsequent_payments + 1)`; otherwise it displays `headline_price` with first-payment wording. Supply the authoritative first-payment headline when not supplying a count. It is not inferred from `payments[0]`, `first_payment` or an annual price. The average is display copy, not an installment schedule.
- On either quote, `payments` supplies ordered installment rows (`{label, amount}`). A nonempty string label is kept as supplied; otherwise row N is labeled `Pago N` (starting at 1). The card suppresses a single annual `Pago único` equal to the quote total. Details keeps all supplied rows and appends a separate `Total` row with the active quote total, even if a supplied row has that amount. No rows are summed or reconciled.
- An empty `payments: []` suppresses all card installment rows, including legacy monthly installments; at either frequency the details schedule then contains **only `Total`**. With `payments` omitted, annual likewise has no card installments and only `Total` in details. Monthly instead generates `Primer pago`, the subsequent-payment row (count or `cantidad no informada`), and `Total` from the monthly fields; details does not append another total. Never derive monthly terms by dividing annual by twelve.
- `premium_breakdown` may supply separate `annual` and `monthly` entries with `net`, `rights`, `taxes`, `surcharges`, `discount`, `insured_amount`, and `total`. Details lists only non-nullish active-frequency values. A missing breakdown total has **no breakdown row**; one equal to the quote total is also omitted. A different supplied total appears separately as `Total del desglose`. None of these cases replaces the schedule’s `Total`. Sibling comparison requests the selected frequency for every product; when only the other exists it shows that actual frequency and labels the requested one unavailable. Comparison headers display the active quote total (nullish fallback: headline price), not a computed monthly average.
- Use finite, non-negative JS numbers in currency units, not cents or formatted strings. Counts must also be integers. Zero is data. Invalid rendered numbers show `No informado`, not zero; no string coercion or currency conversion occurs. Premiums are formatted for `es-MX` in the offer currency.

### Coverage and exclusions

`coverage_details` is optional. Each entry supplies `key`, `label` and `conditions`. Use a stable, distinct key per coverage within an offer: comparison joins by key across the union of supplied coverages, not by label or position. Canonical rows and assistance are grouped on the card. Only confirmed coverage is positive. Unknown and not covered both display a negative indicator; not comparable is distinct. This is a customer projection, not evidence of exclusion. The raw status survives in `sourceStatus` and the input offer. Coverage limits remain MXN even on USD premium offers. Omitted values are not zero.

Only same-origin HTTP(S) `logo_url` values may supply a decorative image. Omit the field for a text identity. No carrier API, persistence or navigation is provided. The layout adapts to narrow and desktop containers; verify your content at 320, 390, 640 and 1440 pixels and at 200% root text size. Dialog tables have their own scroll regions.
