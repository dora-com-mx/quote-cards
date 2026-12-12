import {mountQuoteCards, validateOffers, type ExploreOffer} from '@dora/quote-cards-sdk';
import '@dora/quote-cards-sdk/styles.css';

const offers = [
  {id:'demo-a', carrier:'Seguros de ejemplo', product:'Amplia', currency:'MXN',
   annual_quote:{total:8400}, monthly_quote:{total:9000, headline_price:750},
   coverage_details:[{key:'third_party_liability', label:'Responsabilidad civil', conditions:{status:'covered', limit_in_mxn:3000000}}]},
  {id:'demo-b', carrier:'Seguros de ejemplo', product:'Esencial', currency:'MXN',
   annual_quote:{total:6600}, monthly_quote:{total:7200, headline_price:600},
   coverage_details:[{key:'third_party_liability', label:'Responsabilidad civil', conditions:{status:'covered', limit_in_mxn:1500000}}]}
] satisfies ExploreOffer[];
const root = document.querySelector<HTMLElement>('#quotes');
const status = document.querySelector('#status');
if (!root || !status) throw new Error('Provide quotes and status elements.');
const issues = validateOffers(offers);
if (issues.length) throw new Error(`${issues[0].path}: ${issues[0].message}`);
export const cards = mountQuoteCards(root, {offers,
  onSave:({offer,pressed}) => { status.textContent = `${offer.product}: ${pressed ? 'guardado' : 'retirado'}`; },
  onContinue:({offer,frequency}) => { status.textContent = `${offer.product}: ${frequency}`; }
});
