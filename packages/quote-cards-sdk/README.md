# @dora/quote-cards-sdk · 0.1.0-alpha.9

Browse or clone the public source repository: <https://github.com/Dora-com-mx/quote-cards>.

After the versioned release assets are available, install the exact package in a bundler project:

```sh
npm install --ignore-scripts https://github.com/dora-com-mx/quote-cards/releases/download/v0.1.0-alpha.9/dora-quote-cards-sdk-0.1.0-alpha.9.tgz
```

For offline use, install the verified local TGZ instead. Use `npm install --ignore-scripts @dora/quote-cards-sdk@alpha` only if that registry tag has been confirmed to point to 0.1.0-alpha.9. The ZIP alternative needs no package manager: <https://github.com/dora-com-mx/quote-cards/releases/download/v0.1.0-alpha.9/quote-cards-0.1.0-alpha.9.zip>.

## First mount

Add these elements to your page:

```html
<section id="quotes"></section><p id="status" role="status"></p>
```

In the bundler entry module:

```js
import {mountQuoteCards} from '@dora/quote-cards-sdk';
import '@dora/quote-cards-sdk/styles.css';
const offers = [
  {id:'demo-a', carrier:'Seguros de ejemplo', product:'Amplia', currency:'MXN',
   annual_quote:{total:8400}, monthly_quote:{total:9000, headline_price:750},
   coverage_details:[{key:'third_party_liability', label:'Responsabilidad civil', conditions:{status:'covered', limit_in_mxn:3000000}}]},
  {id:'demo-b', carrier:'Seguros de ejemplo', product:'Esencial', currency:'MXN',
   annual_quote:{total:6600}, monthly_quote:{total:7200, headline_price:600},
   coverage_details:[{key:'third_party_liability', label:'Responsabilidad civil', conditions:{status:'covered', limit_in_mxn:1500000}}]}
];
const root = document.querySelector('#quotes');
const status = document.querySelector('#status');
const cards = mountQuoteCards(root, {offers,
  onSave:({offer,pressed}) => { status.textContent = `${offer.product}: ${pressed ? 'guardado' : 'retirado'}`; },
  onContinue:({offer,frequency}) => { status.textContent = `${offer.product}: ${frequency}`; }
});
```

For TypeScript copy [the typed quickstart](examples/quickstart.ts). In a React client component copy [QuoteCards](examples/QuoteCards.ts): pass new immutable options to update within one context, and key the component by authorized quote context to destroy the old mount on a switch. React belongs to the host, not the SDK. See [API and mapping](API.md), [declarations](index.d.ts) and [release guide](RELEASE.md).
