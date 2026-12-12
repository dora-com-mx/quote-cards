import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(p,'utf8');const json=p=>JSON.parse(read(p));
const skip=new Set(['artifacts','node_modules','packages/quote-cards-sdk/dist']);
function walk(dir=''){
  return readdirSync(dir||'.',{withFileTypes:true}).flatMap(e=>{
    const p=dir+e.name;assert.ok(!e.isSymbolicLink(),p);
    if(p==='.git' || (skip.has(p) && e.isDirectory()))return [];
    assert.ok(e.isFile()||e.isDirectory(),p);return e.isDirectory()?walk(p+'/'):[p];
  });
}
const allowed=read('audit/repo-allowlist.txt').trim().split('\n');
const paths=walk().sort();
execFileSync('python3',['-B','scripts/public_identity.py',...paths],{stdio:'inherit'});
assert.deepEqual(paths,allowed);
const hash=(b,alg='sha256')=>createHash(alg).update(b).digest('hex');
assert.deepEqual(allowed.filter(p=>p.startsWith('packages/quote-cards-sdk/src/')),['packages/quote-cards-sdk/src/index.js','packages/quote-cards-sdk/src/styles.css','packages/quote-cards-sdk/src/validation.js']);
const prefix='packages/quote-cards-sdk/';const pkg=json(prefix+'package.json');
const root=json('package.json');assert.equal(root.version,'0.1.0-alpha.9');
assert.equal(pkg.version,root.version);assert.ok(!('private' in pkg));assert.deepEqual(pkg.publishConfig,{access:'public',tag:'alpha'});assert.equal(root.private,true);
for(const key of ['scripts','dependencies','peerDependencies','optionalDependencies','bundledDependencies','devDependencies'])assert.ok(!(key in pkg));
assert.equal(read(prefix+'LICENSE'),read('LICENSE'));
const extraction=json('audit/extraction.json');
assert.equal(extraction.version,root.version);
assert.equal(extraction.supersedes,'0.1.0-alpha.8');
assert.equal(extraction.sourceLineage,'0.1.0-alpha.35.round52.1.optionA.1.confirmed.2.layout.17');
assert.equal(extraction.moduleAppend.path,prefix+'src/validation.js');
assert.equal(hash(readFileSync(extraction.moduleAppend.path)),extraction.moduleAppend.sha256);
const expected=[
  [
    "packages/quote-cards-sdk/src/index.js",
    "769596acc71862503afcad5aed5dd4c714ca32f65acbeccca7647484ecee587d",
    "VERSION literal and one comment normalization"
  ],
  [
    "packages/quote-cards-sdk/src/styles.css",
    "ff0a0891edc0b521ea8113982fc86429ae696c7b71261fd10ed90c33c3e50ea6",
    "Two-offer comparison: intrinsic table layout at viewport <= 340px and container >= 16rem"
  ],
  [
    "packages/quote-cards-sdk/index.d.ts",
    "7482a29e0e2f0d099ad2e53af2720cfcd689aa0021dea43cc3e69bf92f451e66",
    "VERSION literal and one comment normalization"
  ]
];
assert.deepEqual(extraction.files.map(r=>[r.path,r.originSha256,r.change]),expected);
const comments={
  "packages/quote-cards-sdk/src/index.js": [
    "/".repeat(2) + " Shared by coverage comparison matrices.",
    "/".repeat(2) + " Shared by SDK matrices and both Explore" + "2 host matrix renderers."
  ],
  "packages/quote-cards-sdk/index.d.ts": [
    "/" + "** Legacy configuration accepted; comparisons use the confirmed-only policy. */",
    "/" + "** Legacy configuration accepted; Explore" + "2 uses the confirmed-only comparison policy. */"
  ]
};
for(const row of extraction.files){
  let bytes=readFileSync(row.path);assert.equal(hash(bytes),row.sha256,row.path);
  if(row.path.endsWith('.ts')){
    assert.ok(Number.isInteger(row.appendBytes) && row.appendBytes > 0 && row.appendBytes < bytes.length);
    assert.equal(hash(bytes.subarray(-row.appendBytes)),row.appendSha256,row.path);
    bytes=bytes.subarray(0,-row.appendBytes);
  }
  let original=bytes;
  if(row.change==='VERSION literal and one comment normalization'){
    const decl=row.path.endsWith('.ts')?'export declare const VERSION: ':'export const VERSION = ';
    const literal=decl+"'"+root.version+"';";
    assert.ok(bytes.toString().startsWith(literal+'\n'));
    original=Buffer.concat([Buffer.from(decl+"'"+extraction.sourceLineage+"';"),bytes.subarray(literal.length)]);
    const [current,prior]=comments[row.path];
    const parts=original.toString('utf8').split(current);
    assert.equal(parts.length,2,row.path);
    original=Buffer.from(parts.join(prior));
  }
  if(row.path.endsWith('.css')){
    const {before,after}=row.transform;
    assert.equal(hash(bytes),'cfc35cf4cff108f6149326518f4009ccb680e7ea55d2760a46f97c8cd9ccdbb9',row.path);
    assert.equal(after, before.replace('table-layout: fixed;', 'table-layout: auto;'),row.path);
    assert.equal(after,"@media (max-width: 340px) { @container (min-width: 16rem) {\n  .dora-quote-cards dialog.quote-card-comparison-dialog table.cross-offer-comparison-table[data-offer-count=\"2\"] {\n    table-layout: auto; width: 100%; min-width: 0;",row.path);
    const parts=bytes.toString('utf8').split(after);
    assert.equal(parts.length,2,row.path);
    original=Buffer.from(parts.join(before));
  }
  assert.equal(hash(original),row.originSha256,row.path);
}
assert.equal(read(prefix+'THIRD_PARTY-NOTICES.md'),read('THIRD_PARTY-NOTICES.md'));
const packages=json('package-lock.json').packages;
assert.deepEqual(json('audit/license-inventory.json').distributed,[{"name": "@skyscanner/bpk-svgs", "version": "20.15.0", "license": "Apache-2.0"}]);
assert.deepEqual(json('audit/license-inventory.json').development,Object.entries(packages).filter(([p])=>p).map(([p,v])=>({name:p.slice(13),version:v.version,license:v.license})));
for(const [p,v] of Object.entries(packages))if(p){assert.equal(v.dev,true);assert.ok(v.resolved.startsWith('https://registry.npmjs.org/'));assert.ok(v.integrity.startsWith('sha512-'));}
for(const p of allowed)assert.doesNotMatch(read(p),/(?:\/home\/[^/\s]+\/|BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16})/,p);
console.log(`Verified ${allowed.length} source files`);
