# @dora/quote-cards-sdk · 0.1.0-alpha.8

Browse or clone the public source repository: <https://github.com/Dora-com-mx/quote-cards>.

The customer distribution is the versioned Quote Cards ZIP: load its relative ESM and CSS on your own origin without npm. The separately verifiable tarball is for bundlers, not registry publication. Once the exact local tarball has been verified and installed:

```js
import { mountQuoteCards, VERSION } from '@dora/quote-cards-sdk';
import '@dora/quote-cards-sdk/styles.css';
const cards = mountQuoteCards(document.querySelector('#quotes'), { offers: [] });
```

Use a dedicated container; mount replaces its children. The host validates prices, identities and permissions, maps data and handles continuation. Use `update` for the same context and `destroy` before switching customers. See the [API](API.md), [declarations](index.d.ts) and [release guide](RELEASE.md). Dora code is MIT licensed; see [third-party notices](THIRD_PARTY-NOTICES.md) for Backpack icons. Ships with no runtime or peer dependencies.
