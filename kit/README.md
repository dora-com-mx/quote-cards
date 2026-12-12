# Quote Cards 0.1.0-alpha.9 · self-hosted kit

Browse or clone the public source repository: <https://github.com/Dora-com-mx/quote-cards>.

Compare the ZIP SHA-256 with the independently supplied release digest before extraction. From the extracted kit root run `sha256sum -c SHA256SUMS`. Serve the directory as static files, for example with `python3 -m http.server 8000 --bind 127.0.0.1`; visit `http://127.0.0.1:8000/example/`. Opening an HTML file directly is not supported.

Copy the kit's `index.js` and `quote-cards.css` to a versioned directory on your own origin. Keep `LICENSE` and `THIRD_PARTY-NOTICES.md`. From a page alongside those two files:

```html
<link rel="stylesheet" href="./quote-cards.css">
<section id="quotes" lang="es-MX"></section><p id="status" role="status"></p>
<script type="module">
import {mountQuoteCards} from './index.js';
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
</script>
```

Read `API.md` and `index.d.ts` in the ZIP for exact fields and lifecycle behavior. `contracts/` describes public quote-operation data; do not pass an operation envelope directly as mount options. The host chooses, validates and maps authorized presentation fields. The SDK supplies no backend, persistence or navigation. All example amounts and names are invented. The alpha is tested in Chromium; verify your target environments.
