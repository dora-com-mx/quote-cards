import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const distStep = flag => execFileSync('python3',['-B','scripts/artifacts.py',flag],{stdio:'inherit'});
distStep('--preflight');
const pkg = 'packages/quote-cards-sdk';
const probe = await build({entryPoints:[`${pkg}/src/index.js`], platform:'browser',format:'esm',target:'es2022',bundle:true,metafile:true,write:false});
assert.deepEqual(Object.keys(probe.metafile.inputs),[`${pkg}/src/index.js`]);
assert.deepEqual(Object.values(probe.metafile.outputs)[0].imports,[]);
// Ship the audited renderer plus the opt-in diagnostics as native ESM.
distStep('--write-dist');
const assembled = await build({entryPoints:[`${pkg}/dist/index.js`], platform:'browser',format:'esm',target:'es2022',bundle:true,metafile:true,write:false});
assert.deepEqual(Object.keys(assembled.metafile.inputs),[`${pkg}/dist/index.js`]);
assert.deepEqual(Object.values(assembled.metafile.outputs)[0].imports,[]);
