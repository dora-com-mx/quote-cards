import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const distStep = flag => execFileSync('python3',['-B','scripts/artifacts.py',flag],{stdio:'inherit'});
distStep('--preflight');
const pkg = 'packages/quote-cards-sdk';
const probe = await build({entryPoints:[`${pkg}/src/index.js`], platform:'browser',format:'esm',target:'es2022',bundle:true,metafile:true,write:false});
assert.deepEqual(Object.keys(probe.metafile.inputs),[`${pkg}/src/index.js`]);
assert.deepEqual(Object.values(probe.metafile.outputs)[0].imports,[]);
// Already native ESM: ship the exact audited bytes, not a bundler wrapper.
distStep('--write-dist');
