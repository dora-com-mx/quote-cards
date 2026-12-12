# Quote Cards

Render Spanish quote cards from offers your application already has. Customers self-host `quote-cards-0.1.0-alpha.9.zip`; no npm account, registry install, framework or build step is required. This is the public source and verification project intended for `Dora-com-mx/quote-cards`, not a quoting service.

Use the version-matched pins in `audit/release-hashes.json` from a trusted checkout.

## Start here: install the ZIP

1. Obtain the versioned ZIP and its independently trusted release SHA-256. Before extracting, compare `sha256sum quote-cards-0.1.0-alpha.9.zip` with that digest. Stop on mismatch. The filename alone does not identify approved bytes.
2. In the extracted `quote-cards-0.1.0-alpha.9/` directory, run `sha256sum -c SHA256SUMS`, then `python3 -m http.server 8000 --bind 127.0.0.1`. Open `http://127.0.0.1:8000/example/` and try saving, comparing, switching payment frequency and continuing from details.
3. Follow the [kit guide](kit/README.md) to mount into your own page. Keep the [MIT license](LICENSE) when redistributing. See the [API and data contract](packages/quote-cards-sdk/API.md) for callbacks, failed updates and safe context switches.

The host supplies authorized, current offer data, payment schedules and sibling products. It owns authentication, persistence, sharing, navigation and any eventual transaction. The renderer makes no backend requests, issues no policy and never turns a click into authorization. The example contains invented offers, not carrier quotes.

After the versioned release assets are available, install the exact package in a bundler project:

```sh
npm install --ignore-scripts https://github.com/dora-com-mx/quote-cards/releases/download/v0.1.0-alpha.9/dora-quote-cards-sdk-0.1.0-alpha.9.tgz
```

For offline use, install the verified local TGZ instead. Use `npm install --ignore-scripts @dora/quote-cards-sdk@alpha` only if that registry tag has been confirmed to point to 0.1.0-alpha.9. The ZIP alternative needs no package manager: <https://github.com/dora-com-mx/quote-cards/releases/download/v0.1.0-alpha.9/quote-cards-0.1.0-alpha.9.zip>.

## Two-card quickstart

Save this page beside the extracted module and stylesheet; serve it over HTTP. The offers are invented.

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

Bundler and React hosts: see the [package quickstart](packages/quote-cards-sdk/README.md).

## Build and verify from source

Maintainers: use Node 22.15.0, npm 10.9.2, Python 3.12+ and a Chromium executable (`CHROMIUM_BIN`, default `chromium`). From the repository root:

```sh
npm ci
npm run source
npm run contracts
npm run build
npm run typecheck
npm test
npm run pack:sdk
npm run kit
npm run verify:release
```

To test a tarball directly, run `node test/consumer.mjs <tarball-path> <expected-sha256>` from this checkout. Supply the digest from an independently trusted release pin, not from the file being tested. The test installs a private copy offline only after verification.

Release verification needs a clean commit. It writes locally built archives under `artifacts/` and their receipt under `artifacts/receipts/`. For existing files, use `python3 scripts/verify-release.py --accept artifacts --receipt-dir "$(cd .. && pwd -P)/accepted-receipts"` with a fresh output directory in a trusted parent outside the input, against the matching trusted checkout; see [release notes](packages/quote-cards-sdk/RELEASE.md). The SDK package targets the `alpha` dist-tag; the repository root remains private.

The Chromium layout checks measure the actual viewport at 320, 390, 640 and 1440 CSS pixels with normal and doubled root text. Maximum-safe-integer USD and MXN prices are checked separately in a 320-pixel embed in a 500-pixel viewport and in a true 320-pixel viewport. With normal or doubled root text, oversized comparison headers stay unbroken and can be reached by scrolling the comparison region.

This is alpha 0.1.0-alpha.9. Layout and lifecycle tests run in Chromium. In the packaged example, Chromium tests open the named details modal with Enter and Space, check focus inside it before and after Tab, then dismiss it with Escape and check that focus returns to the same details button. This is not a cross-browser certification or a support SLA. Test your own browsers, assistive technology, content and container sizes before rollout. Report reproducible component issues against the public source without customer data.

0.1.0-alpha.9 supersedes 0.1.0-alpha.8.
