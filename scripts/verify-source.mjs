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
assert.deepEqual(allowed.filter(p=>p.startsWith('packages/quote-cards-sdk/src/')),['packages/quote-cards-sdk/src/index.js','packages/quote-cards-sdk/src/styles.css']);
const prefix='packages/quote-cards-sdk/';const pkg=json(prefix+'package.json');
const root=json('package.json');assert.equal(root.version,'0.1.0-alpha.7');
assert.equal(pkg.version,root.version);assert.equal(pkg.private,true);assert.equal(root.private,true);
for(const key of ['scripts','dependencies','peerDependencies','optionalDependencies','bundledDependencies','devDependencies'])assert.ok(!(key in pkg));
assert.equal(read(prefix+'LICENSE'),read('LICENSE'));
for(const row of json('audit/extraction.json').files){
  const bytes=readFileSync(row.path);assert.equal(hash(bytes),row.sha256,row.path);
  if(row.change==='unchanged'||row.change==='VERSION literal only'){
    const origin=row.change==='unchanged'?bytes:Buffer.from(bytes.toString().replace(root.version,'0.1.0-alpha.3'));
    assert.equal(hash(origin),row.originSha256);assert.equal(hash(Buffer.concat([Buffer.from(`blob ${origin.length}\0`),origin]),'sha1'),row.blob);
  }
}
const packages=json('package-lock.json').packages;
assert.deepEqual(json('audit/license-inventory.json'),Object.entries(packages).filter(([p])=>p).map(([p,v])=>({name:p.slice(13),version:v.version,license:v.license})));
for(const [p,v] of Object.entries(packages))if(p){assert.equal(v.dev,true);assert.ok(v.resolved.startsWith('https://registry.npmjs.org/'));assert.ok(v.integrity.startsWith('sha512-'));}
for(const p of allowed)assert.doesNotMatch(read(p),/(?:\/home\/[^/\s]+\/|BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16})/,p);
console.log(`Verified ${allowed.length} source files`);
