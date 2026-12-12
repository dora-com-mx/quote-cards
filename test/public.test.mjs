import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFileSync,existsSync,mkdtempSync,cpSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {checkContracts} from '../scripts/check-contracts.mjs';
import * as sdk from '../packages/quote-cards-sdk/dist/index.js';
const read=p=>readFileSync(p,'utf8');const json=p=>JSON.parse(read(p));
const pkg='packages/quote-cards-sdk';
test('export surface and byte-identical build',()=>{
  assert.deepEqual(Object.keys(sdk),['VERSION','comparisonFact','createCoverageBadge','mountQuoteCards','resolveCoveragePresentation','validateOffers']);assert.equal(sdk.VERSION,'0.1.0-alpha.9');
  assert.equal(read(`${pkg}/dist/index.js`),read(`${pkg}/src/index.js`)+'\n'+read(`${pkg}/src/validation.js`));
  for(const [a,b] of [['src/styles.css','dist/quote-cards.css'],['index.d.ts','dist/index.d.ts']])assert.equal(read(`${pkg}/${a}`),read(`${pkg}/${b}`));
});
test('contract closure and manifest integrity',()=>{
  checkContracts();const tmp=mkdtempSync(path.join(tmpdir(),'contracts-'));
  try {
    const original=read(`${pkg}/contracts/quote-operation-v1/manifest.json`);
    cpSync(`${pkg}/contracts/quote-operation-v1`,tmp,{recursive:true});
    const file=path.join(tmp,'manifest.json');
    for(const mutate of [m=>m.formatVersion=999,m=>m.extra=true,m=>m.schemas[0].extra=true]){
      const manifest=JSON.parse(original);mutate(manifest);writeFileSync(file,JSON.stringify(manifest));
      assert.throws(()=>checkContracts(tmp));
    }
    writeFileSync(file,original);
    const f=path.join(tmp,'schemas/coverage-v1.schema.json');writeFileSync(f,read(f)+' ');assert.throws(()=>checkContracts(tmp));}finally{rmSync(tmp,{recursive:true,force:true});}
});
test('API guide documents comparison frequency resolution',()=>{
  const api=read(`${pkg}/API.md`);
  assert.match(api,/explicit `frequencyByOfferId` entry overrides retained state.*retained frequency if available.*`defaultFrequency` if supported, then annual if available, then the available quote/);
  assert.match(api,/On mount.*newly compared offers.*before either the cards or the comparison table renders/);
  assert.match(api,/preserve customer choices, do not resend blanket overrides/);
  assert.doesNotMatch(api,/table renders before the cards|supply an explicit `frequencyByOfferId` entry for each/);
});
test('documentation links, pinned version and maintainer commands',()=>{
  const scripts=json('package.json').scripts;
  for(const file of ['README.md','kit/README.md',...['README.md','API.md','RELEASE.md'].map(n=>pkg+'/'+n)]){
    const text=read(file);assert.ok(text.includes(sdk.VERSION),file);
    for(const [,target] of text.matchAll(/\]\(([^)]+)\)/g)){
      const [rel,anchor]=target.split('#');const dest=rel?path.join(path.dirname(file),rel):file;
      assert.ok(existsSync(dest),dest);if(anchor)assert.ok(read(dest).toLowerCase().includes(anchor.replaceAll('-',' ')),anchor);
    }
    for(const [,target] of text.matchAll(/npm run ([\w:-]+)/g))assert.ok(Object.hasOwn(scripts,target),target);
    assert.doesNotMatch(text,/private distributor|no redistribution|alpha\.3/);
  }
  assert.ok(read('README.md').includes('audit/release-hashes.json'));
});

test('visible comparison equality retains source status and MXN evidence',()=>{
  const fact=(status,limit_in_mxn)=>sdk.comparisonFact('medical_expenses',{conditions:{status,limit_in_mxn}});
  assert.equal(fact('unknown').compareKey,fact('not_covered').compareKey);
  assert.notEqual(fact('unknown').sourceStatus,fact('not_covered').sourceStatus);
  assert.notEqual(fact('covered','0').compareKey,fact('covered',0).compareKey);
  assert.match(fact('covered',0).aria,/0 MXN/);
});

test('standalone page matches packaged guide',()=>{
  const page=file=>read(file).match(/```html\n([\s\S]*?)\n```/)[1];
  assert.equal(page('README.md'),page('kit/README.md'));
});
