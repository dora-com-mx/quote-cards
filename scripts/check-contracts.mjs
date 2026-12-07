import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
export function checkContracts(root='packages/quote-cards-sdk/contracts/quote-operation-v1') {
  const names = ['common-v1.schema.json','coverage-v1.schema.json','operation-public-v1.schema.json'];
  assert.deepEqual(readdirSync(root).sort(),['manifest.json','schemas']);
  assert.deepEqual(readdirSync(path.join(root,'schemas')).sort(),names);
  const manifest=JSON.parse(readFileSync(path.join(root,'manifest.json')));
  assert.deepEqual(Object.keys(manifest).sort(),['formatVersion','originCommit','schemas']);
  assert.equal(manifest.formatVersion,1);
  assert.ok(Array.isArray(manifest.schemas));
  const provenance=JSON.parse(readFileSync('audit/extraction.json')).files;
  for(const item of manifest.schemas){
    assert.deepEqual(Object.keys(item).sort(),['gitBlob','originPath','path','sha256']);
    const source=provenance.find(record=>record.path==='packages/quote-cards-sdk/contracts/quote-operation-v1/'+item.path);
    assert.deepEqual([manifest.originCommit,item.originPath,item.gitBlob,item.sha256],[source.commit,source.originPath,source.blob,source.sha256]);
  }
  assert.deepEqual(manifest.schemas.map(x=>x.path), names.map(n=>'schemas/'+n));
  const docs=new Map();
  for(const item of manifest.schemas){
    const bytes=readFileSync(path.join(root,item.path));
    const doc=JSON.parse(bytes); assert.ok(!docs.has(doc.$id),'duplicate schema ID');
    assert.equal(doc.$id,'https://dora.example/schemas/quote-operation/v1/'+path.basename(item.path));
    docs.set(doc.$id,doc);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);
    assert.equal(createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex'),item.gitBlob);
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
if(process.argv[1]?.endsWith('/check-contracts.mjs'))checkContracts(process.argv[2]);
