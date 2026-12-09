import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,mkdtempSync,openSync,readFileSync,readSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const [tarball,pin]=process.argv.slice(2);
assert.ok(process.argv.length===4 && /^[0-9a-f]{64}$/.test(pin),'usage: node test/consumer.mjs <tarball> <expected-sha256>');
const fd=openSync(tarball,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
let bytes;
try {
  const stat=fstatSync(fd);
  assert.ok(stat.isFile(),'expected regular file');
  assert.ok(stat.size<=2_000_000,'tarball exceeds 2,000,000 bytes');
  bytes=Buffer.alloc(stat.size);
  const hash=createHash('sha256');
  for(let offset=0;offset<bytes.length;){
    const count=readSync(fd,bytes,offset,Math.min(65536,bytes.length-offset),null);
    assert.ok(count>0,'tarball shrank during verification');
    hash.update(bytes.subarray(offset,offset+count));
    offset+=count;
  }
  assert.equal(readSync(fd,Buffer.alloc(1),0,1,null),0,'tarball grew during verification');
  assert.equal(hash.digest('hex'),pin,'tarball SHA-256 mismatch');
} finally {closeSync(fd);}

const dir=mkdtempSync(path.join(tmpdir(),'quote-consumer-'));
try {
  writeFileSync(path.join(dir,'verified.tgz'),bytes,{mode:0o600,flag:'wx'});
  const run=(cmd,args)=>execFileSync(cmd,args,{cwd:dir,stdio:'inherit'});
  writeFileSync(path.join(dir,'package.json'),JSON.stringify({name:'test-host',private:true,type:'module'}));
  const flags=['--offline','--ignore-scripts','--no-fund','--no-audit','--cache',path.join(dir,'cache')];
  run('npm',['install','--package-lock-only',...flags,'./verified.tgz']);run('npm',['ci',...flags]);
  run(process.execPath,['--input-type=module','-e',`import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import path from 'node:path';const installed=pathToFileURL(path.resolve('node_modules/@dora/quote-cards-sdk/dist/index.js')).href;assert.equal(import.meta.resolve('@dora/quote-cards-sdk'),installed);const sdk=await import(installed);assert.deepEqual(Object.keys(sdk),['VERSION','comparisonFact','createCoverageBadge','mountQuoteCards','resolveCoveragePresentation']);assert.equal(sdk.VERSION,'0.1.0-alpha.8');`]);
  writeFileSync(path.join(dir,'consumer.ts'),readFileSync('test/types.ts','utf8').replace('../packages/quote-cards-sdk/dist/index.js','@dora/quote-cards-sdk'));
  run(process.execPath,[path.resolve('node_modules/typescript/bin/tsc'),'--noEmit','--strict','--module','nodenext','consumer.ts']);
  const result=await build({absWorkingDir:dir,stdin:{contents:`export * from '@dora/quote-cards-sdk'; import '@dora/quote-cards-sdk/styles.css';`,resolveDir:dir},bundle:true,format:'esm',outfile:'app.js',metafile:true,write:false});
  assert.equal(result.outputFiles.length,2);for(const output of Object.values(result.metafile.outputs))assert.deepEqual(output.imports,[]);
} finally {rmSync(dir,{recursive:true,force:true});}
