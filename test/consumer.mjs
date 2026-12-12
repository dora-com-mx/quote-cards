import {build} from 'esbuild';
import {chromium} from 'playwright-core';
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
  run(process.execPath,['--input-type=module','-e',`import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import path from 'node:path';const installed=pathToFileURL(path.resolve('node_modules/@dora/quote-cards-sdk/dist/index.js')).href;assert.equal(import.meta.resolve('@dora/quote-cards-sdk'),installed);const sdk=await import(installed);assert.deepEqual(Object.keys(sdk),['VERSION','comparisonFact','createCoverageBadge','mountQuoteCards','resolveCoveragePresentation','validateOffers']);assert.equal(sdk.VERSION,'0.1.0-alpha.9');`]);
  writeFileSync(path.join(dir,'consumer.ts'),readFileSync('test/types.ts','utf8').replace('../packages/quote-cards-sdk/dist/index.js','@dora/quote-cards-sdk'));
  run(process.execPath,[path.resolve('node_modules/typescript/bin/tsc'),'--noEmit','--strict','--module','nodenext','--typeRoots',path.resolve('node_modules/@types'),'consumer.ts',...['quickstart.ts','QuoteCards.ts'].map(name=>'node_modules/@dora/quote-cards-sdk/examples/'+name)]);
  const result=await build({absWorkingDir:dir,stdin:{contents:`export * from '@dora/quote-cards-sdk'; import '@dora/quote-cards-sdk/styles.css';`,resolveDir:dir},bundle:true,format:'esm',outfile:'app.js',metafile:true,write:false});
  assert.equal(result.outputFiles.length,2);for(const output of Object.values(result.metafile.outputs))assert.deepEqual(output.imports,[]);
  const example = name => './node_modules/@dora/quote-cards-sdk/examples/'+name;
  const reactHost = `import {createElement} from 'react'; import {createRoot} from 'react-dom/client';
    import {QuoteCards} from '${example('QuoteCards.ts')}';
    const root=createRoot(document.querySelector('#quotes'));
    window.renderCards=product=>root.render(createElement(QuoteCards,{options:{offers:[{id:'one',carrier:'Demo',product,annual_price:50}]}}));
    window.removeCards=()=>root.unmount(); window.renderCards('Primera');`;
  const guide=readFileSync(path.join(dir,'node_modules/@dora/quote-cards-sdk/README.md'),'utf8');
  const [,documentedEntry]=guide.match(/```js\n([\s\S]*?)\n```/);
  const executablePath=execFileSync('which',[process.env.CHROMIUM_BIN || 'chromium'],{encoding:'utf8'}).trim();
  const browser=await chromium.launch({executablePath});
  try {
    for (const [kind,contents] of [['guide',documentedEntry],['quickstart',`import '${example('quickstart.ts')}';`],['react',reactHost]]) {
      const bundle=await build({stdin:{contents,resolveDir:dir},nodePaths:[path.resolve('node_modules')],
        bundle:true,format:'iife',outfile:'app.js',write:false});
      const page=await browser.newPage(); page.setDefaultTimeout(5000);
      await page.setContent('<section id="quotes"></section><p id="status"></p>');
      await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text});
      await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text});
      const cards=page.getByTestId('offer-card'); await cards.first().waitFor();
      if(kind!=='react') {
        assert.equal(await cards.count(),2); await cards.first().getByTestId('save-offer').click();
        assert.equal(await page.locator('#status').innerText(),'Amplia: guardado');
      } else {
        await cards.first().getByText('Primera',{exact:true}).first().waitFor();
        await page.evaluate(()=>window.renderCards('Segunda'));
        await cards.first().getByText('Segunda',{exact:true}).first().waitFor();
        await page.evaluate(()=>window.removeCards()); assert.equal(await cards.count(),0);
      }
      await page.close();
    }
  } finally {await browser.close();}
} finally {rmSync(dir,{recursive:true,force:true});}
