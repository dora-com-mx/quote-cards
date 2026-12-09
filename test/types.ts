import {comparisonFact, createCoverageBadge, resolveCoveragePresentation, mountQuoteCards, VERSION, type ExploreOffer, type QuoteCardsOptions, type QuoteCurrency} from '../packages/quote-cards-sdk/dist/index.js';
VERSION satisfies '0.1.0-alpha.8';
const currency: QuoteCurrency = 'USD';
const offer: ExploreOffer = {
  id: 'quote-1', carrier: 'Aseguradora', product: 'Amplia', currency,
  annual_quote: {total: 12000, payments: [{label:'Pago anual', amount:12000}]},
  monthly_quote: {total: 13200, payments: [{label:'Primer pago', amount:2200}, {label:'11 pagos posteriores', amount:1000}]},
  coverage_details: [{key:'liability', label:'Responsabilidad civil', conditions:{status:'covered', limit_in_mxn:3000000}}]
};
comparisonFact('liability',offer.coverage_details?.[0]).compareKey satisfies string;
createCoverageBadge('unknown','×',undefined,'Sin confirmar') satisfies HTMLSpanElement;
resolveCoveragePresentation('unknown').sourceStatus satisfies string;
const options: QuoteCardsOptions = {
  offers: [offer], theme: 'default',
  onDetails(event) { event.source satisfies 'explicit' | 'primary' | 'surface' | 'host'; },
  onDialogOpen(event) { event.kind satisfies 'details' | 'comparison'; },
  onFrequency(event) { event.frequency satisfies 'annual' | 'monthly'; }
};
const handle = mountQuoteCards(document.createElement('div'), options);
handle.update({...options, savedOfferIds:['quote-1']});
handle.getState().savedOfferIds satisfies readonly string[];
handle.openDetails('quote-1', {returnToParent:true}) satisfies boolean;
handle.destroy();
// @ts-expect-error arbitrary CSS is not an accepted theme token
options.theme = 'body{display:none}';
// @ts-expect-error currency tokens are closed to MXN and USD
const unsupportedCurrency: ExploreOffer = {...offer, currency:'CAD'};
void unsupportedCurrency;
// @ts-expect-error payment frequency tokens are closed to annual and monthly
options.defaultFrequency = 'weekly';
// @ts-expect-error per-offer payment frequency tokens are closed
options.frequencyByOfferId = {'quote-1':'Monthly'};
// @ts-expect-error navigation is host-owned and not part of this presentation API
options.onNavigate = () => {};
