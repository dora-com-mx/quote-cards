import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
export function checkContracts(root='packages/quote-cards-sdk/contracts/quote-operation-v1') {
  const names = ['common-v1.schema.json','coverage-v1.schema.json','operation-public-v1.schema.json'];
  assert.deepEqual(readdirSync(root).sort(),['manifest.json','schemas']);
  assert.deepEqual(readdirSync(path.join(root,'schemas')).sort(),names);
  const manifest=JSON.parse(readFileSync(path.join(root,'manifest.json')));
  assert.deepEqual(Object.keys(manifest).sort(),['formatVersion','schemas']);
  assert.equal(manifest.formatVersion,2);
  assert.ok(Array.isArray(manifest.schemas));
  for(const item of manifest.schemas)assert.deepEqual(Object.keys(item).sort(),['path','sha256']);
  assert.deepEqual(manifest.schemas.map(x=>x.path), names.map(n=>'schemas/'+n));
  assert.deepEqual(manifest.schemas.map(x=>x.sha256),[
  "457810f619af3c67b8a38614b3a316c361768575b4410090b91bbe19b6bd561d",
  "8a1eccc23820e83a05afb7b6c81a5f7a73fe39106d967b83ff4d4de6909f348b",
  "b9b404db4389ab53544e42d9aa6fac65daf050a5c8fa760bcb8aa13dbb5cfe5a"
]);
  const docs=new Map();
  for(const item of manifest.schemas){
    const bytes=readFileSync(path.join(root,item.path));
    const doc=JSON.parse(bytes); assert.ok(!docs.has(doc.$id),'duplicate schema ID');
    assert.equal(doc.$id,'https://dora.example/schemas/quote-operation/v1/'+path.basename(item.path));
    docs.set(doc.$id,doc);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);
  }
  function walk(node,id){
    if(!node || typeof node!=='object')return;
    if(Object.hasOwn(node,'$ref')){
      const url=new URL(node.$ref,id);const fragment=url.hash.slice(1);url.hash='';
      let target=docs.get(url.href);assert.ok(target,'non-local reference');
      if(fragment){assert.ok(fragment.startsWith('/'));for(const part of decodeURIComponent(fragment.slice(1)).split('/')){const key=part.replaceAll('~1','/').replaceAll('~0','~');assert.ok(Object.hasOwn(target,key),'unresolved pointer');target=target[key];}}
    }
    for(const child of Object.values(node))walk(child,id);
  }
  for(const [id,doc] of docs)walk(doc,id);
}
if(path.basename(process.argv[1] || '') === 'check-contracts.mjs')checkContracts(process.argv[2]);
