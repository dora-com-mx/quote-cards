# Quote Cards 0.1.0-alpha.8

The primary artifact is `quote-cards-0.1.0-alpha.8.zip`. Validate its SHA-256 against a trusted release receipt before extraction. Internal checksums detect damage but do not authenticate the publisher. Keep the entire versioned directory for rollback, including its MIT license; switch module and CSS together.

For bundler hosts the companion `dora-quote-cards-sdk-0.1.0-alpha.8.tgz` exposes the same renderer. From the matching trusted source tree build with `npm ci` and `npm run build`; verify an existing pair with `python3 scripts/verify-release.py --accept artifacts --receipt-dir "$(cd .. && pwd -P)/accepted-receipts"`. Choose a new directory name in a trusted parent outside the input directory. Verification reads the existing archives without writing into the input directory or repacking them. Do not execute code or lifecycle scripts from unverified archives. In a host project, place the accepted package in `vendor/` and run `npm install --offline --ignore-scripts ./vendor/dora-quote-cards-sdk-0.1.0-alpha.8.tgz` (other host dependencies must already be cached). Retain the verified tarball, host lockfile and deployment for rollback. Neither artifact is published to npm.

0.1.0-alpha.8 supersedes 0.1.0-alpha.7, which used an obsolete renderer lineage.


The audited extraction changes the public VERSION literal and one nonfunctional comparison comment in each of the JavaScript and declaration inputs. The verifier reverses those exact substitutions and checks the original input hashes. CSS and executable behavior are unchanged.
