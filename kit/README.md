# Quote Cards 0.1.0-alpha.8 · self-hosted kit

Browse or clone the public source repository: <https://github.com/Dora-com-mx/quote-cards>.

Compare the ZIP SHA-256 with the independently supplied release digest before extraction. From the extracted kit root run `sha256sum -c SHA256SUMS`. Serve the directory as static files, for example with `python3 -m http.server 8000 --bind 127.0.0.1`; visit `http://127.0.0.1:8000/example/`. Opening an HTML file directly is not supported.

Copy the kit's `index.js` and `quote-cards.css` to a versioned directory on your own origin. Keep `LICENSE` and `THIRD_PARTY-NOTICES.md`. From a page alongside those two files:

```html
<link rel="stylesheet" href="./quote-cards.css">
<section id="offers" lang="es-MX"></section>
<script type="module">
  import {mountQuoteCards} from './index.js';
  const cards = mountQuoteCards(document.querySelector('#offers'), {offers: []});
  // When your host has validated offers: cards.update({offers: yourOffers}).
  // Before changing customer context: cards.destroy().
</script>
```

Read `API.md` and `index.d.ts` in the ZIP for exact fields and lifecycle behavior. `contracts/` describes public quote-operation data; do not pass an operation envelope directly as mount options. The host chooses, validates and maps authorized presentation fields. The SDK supplies no backend, persistence or navigation. All example amounts and names are invented. The alpha is tested in Chromium; verify your target environments.
