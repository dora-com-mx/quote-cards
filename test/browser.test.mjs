import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {chromium as browserType} from 'playwright-core';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromium = execFileSync('which',[process.env.CHROMIUM_BIN || 'chromium'],{encoding:'utf8'}).trim();
async function run(file, width = 1280, height = 1400) {
  const routes = new Map([['/probe', [file, 'text/html']], ...['index.js','quote-cards.css'].map(n => ['/'+n,[path.join(repo,'packages/quote-cards-sdk/dist',n),n.endsWith('.js')?'text/javascript':'text/css']])]);
  const server = createServer(async (req,res) => {
    const route = routes.get(req.url);
    if (!route) { res.writeHead(404).end(); return; }
    res.setHeader('content-type', route[1]+'; charset=utf-8'); res.end(await readFile(route[0]));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const browser = await browserType.launch({executablePath:chromium,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
    try {
      const page = await browser.newPage({viewport:{width,height}});
      await page.goto(`http://127.0.0.1:${server.address().port}/probe`);
      assertViewport(await page.evaluate(() => window.innerWidth), width);
      await page.waitForFunction(() => document.querySelector('#probe').textContent !== 'pending');
      const result = JSON.parse(await page.locator('#probe').textContent());
      assert.ok(!result.error, result.error);
      if (result.headers && result.travel > 1) {
        const region = page.locator('.quote-card-cross-comparison-scroll');
        assert.equal(await region.evaluate(n=>n.tabIndex),0);
        await region.focus();
        for (const [key,end] of [['ArrowRight',result.travel],['ArrowLeft',0]]) {
          for (let i=0;i<Math.ceil(result.travel/10)+4;i++) await page.keyboard.press(key);
          await page.waitForFunction(end=>Math.abs(document.querySelector('.quote-card-cross-comparison-scroll').scrollLeft-end)<=1,end);
        }
      }
      return result;
    } finally { await browser.close(); }
  } finally {server.close();}
}

function assertViewport(actual, requested) {
  assert.equal(actual, requested, `viewport mismatch: requested ${requested}, measured ${actual}`);
}

test('a wider browser viewport cannot certify a narrow fixture', async () => {
  const browser = await browserType.launch({executablePath:chromium});
  try {
    const page = await browser.newPage({viewport:{width:500,height:800}});
    const measured = await page.evaluate(() => window.innerWidth);
    assert.equal(measured,500);
    for (const width of [320,390]) assert.throws(() => assertViewport(measured,width), new RegExp('viewport mismatch'));
  } finally { await browser.close(); }
});

const offers = [
  {
    id: 'amplia-norte', carrier: 'Aseguradora Demo', product: 'Cobertura amplia con etiqueta deliberadamente larga',
    currency: 'USD', tax_included: true, annual_price: 11900,
    annual_quote: {headline_price: 11900, total: 11900, payments: [{label: 'Liquidación anual autorizada', amount: 11900}]},
    monthly_quote: {headline_price: 1850, first_payment: 1850, subsequent_payment: 990, subsequent_payments: 11, total: 12740, payments: [
      {label: 'Anticipo autorizado', amount: 1850},
      {label: '11 cargos subsecuentes', amount: 990},
      {label: 'Total mensual autoritativo', amount: 12740}
    ]},
    premium_breakdown: {annual: {total: 11900}, monthly: {total: 12740}},
    exclusions: ['No cubre uso de plataforma de transporte', 'Daños por competencias excluidos'],
    coverage_details: [
      {key: 'third_party_liability', label: 'Responsabilidad civil por daños a terceros con una etiqueta extensa', conditions: {status: 'covered', limit_in_mxn: 3500000, deductible_percentage: null, conditions: ['Sujeto a condiciones generales']}},
      {key: 'medical_expenses', label: 'Gastos médicos', conditions: {status: 'unknown', limit_in_mxn: null, deductible_percentage: null}},
      {key: 'glass', label: 'Cristales', conditions: {status: 'not_covered', limit_in_mxn: null, deductible_percentage: null}},
      {key: 'carrier_special', label: 'Cobertura especial', conditions: {status: 'not_comparable', limit_in_mxn: null, deductible_percentage: null}},
      {key: 'total_theft', label: 'Robo total', conditions: {status: 'covered', deductible_percentage: 10, limit_in_mxn: null, exclusions: ['Equipo especial']}}
    ]
  },
  {
    id: 'limitada-norte', carrier: 'Aseguradora Demo', product: 'Cobertura limitada', currency: 'MXN', tax_included: false,
    annual_price: 8800, annual_quote: {headline_price: 8800, total: 8800, payments: [{label: 'Pago único', amount: 8800}]},
    monthly_quote: null, premium_breakdown: {annual: {total: 8800}}, exclusions: ['Daños propios no cubiertos'],
    coverage_details: [
      {key: 'third_party_liability', label: 'Responsabilidad civil por daños a terceros con una etiqueta extensa', conditions: {status: 'covered', limit_in_mxn: 3000000}},
      {key: 'medical_expenses', label: 'Gastos médicos', conditions: {status: 'covered', limit_in_mxn: 450000}},
      {key: 'glass', label: 'Cristales', conditions: {status: 'unknown'}},
      {key: 'carrier_special', label: 'Cobertura especial', conditions: {status: 'not_comparable'}},
      {key: 'total_theft', label: 'Robo total', conditions: {status: 'covered', deductible_percentage: 10}}
    ]
  },
  {
    id: 'mensual-sur', carrier: 'Aseguradora Demo', product: 'Protección con ambas frecuencias', currency: 'MXN',
    annual_quote: {headline_price: 6100, total: 6100, payments: [{label: 'Pago anual alterno', amount: 6100}]},
    monthly_quote: {headline_price: 700, first_payment: 700, subsequent_payment: 560, subsequent_payments: 10, total: 6300},
    premium_breakdown: {annual: {total: 6100}, monthly: {net: 5400, taxes: 900, total: 6300}}, exclusions: [],
    coverage_details: [
      {key: 'third_party_liability', label: 'Responsabilidad civil por daños a terceros con una etiqueta extensa', conditions: {status: 'covered', limit_in_mxn: 2500000}},
      {key: 'medical_expenses', label: 'Gastos médicos', conditions: {status: 'covered', limit_in_mxn: 300000}},
      {key: 'glass', label: 'Cristales', conditions: {status: 'not_covered'}},
      {key: 'carrier_special', label: 'Cobertura especial', conditions: {status: 'not_comparable'}},
      {key: 'total_theft', label: 'Robo total', conditions: {status: 'covered', deductible_percentage: 15}}
    ]
  }
];

async function responsiveLayoutProbe(hostWidth, {viewportWidth = hostWidth, highZoom = false} = {}) {
  assert.ok(chromium, 'Chromium is required for rendered quote-card regressions; set CHROMIUM_BIN');
  const directory = await mkdtemp(path.join(tmpdir(), 'quote-cards-responsive-'));
  try {
    const moduleUrl = '/index.js';
    const cssUrl = '/quote-cards.css';
    const exactPriceOffer = {
      ...offers[0],
      annual_price: 12530.12,
      annual_quote: {...offers[0].annual_quote, headline_price: 12530.12, total: 12530.12, payments: [{label: 'Liquidación anual autorizada', amount: 12530.12}]}
    };
    const probeOffers = [exactPriceOffer, offers[1], offers[2]];
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${cssUrl}"><style>html{font-size:${highZoom ? '200%' : '100%'}}html,body{margin:0}#cards{width:${hostWidth}px;max-width:100%}</style></head><body><main id="cards"></main><pre id="probe">pending</pre>
      <script type="module">
      window.addEventListener('error', event => { document.querySelector('#probe').textContent=JSON.stringify({error:String(event.error?.stack || event.message)}); });
      import {mountQuoteCards} from ${JSON.stringify(moduleUrl)};
      const host=document.querySelector('#cards');
      mountQuoteCards(host,{offers:${JSON.stringify(probeOffers)}});
      const q=(s,r=document)=>r.querySelector(s); const qa=(s,r=document)=>[...r.querySelectorAll(s)];
      const textLines=node=>{const range=document.createRange();range.selectNodeContents(node);return new Set([...range.getClientRects()].filter(rect=>rect.width>0&&rect.height>0).map(rect=>Math.round(rect.top))).size;};
      const cards=qa('[data-testid="offer-card"]',host); const first=cards[0];
      const price=q('.quote-card-price-value',first);
      const actions=['share-offer','save-offer'].map(testid=>{const node=q('[data-testid="'+testid+'"]',first);return {testid,text:node.textContent,lines:textLines(node),scrollWidth:node.scrollWidth,clientWidth:node.clientWidth,width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height};});
      const unknown=q('.quote-card-coverage.status-unknown',first); const label=q('dt',unknown); const result=q('dd',unknown);
      const identity=q('.quote-card-carrier',first); const cardRect=first.getBoundingClientRect();
      const cardRects=cards.map(node=>{const rect=node.getBoundingClientRect();return {left:Math.round(rect.left),top:Math.round(rect.top),width:Math.round(rect.width),right:Math.round(rect.right)};});
      const controls=qa('button',host).map(node=>{const rect=node.getBoundingClientRect();return {testid:node.dataset.testid||'',width:Math.round(rect.width),height:Math.round(rect.height)};});
      const escapingChildren=qa('*',first).map(node=>{const rect=node.getBoundingClientRect();return {className:node.className?.toString?.()||node.tagName,left:rect.left,right:rect.right,width:rect.width,height:rect.height};}).filter(rect=>rect.width>0&&rect.height>0&&(rect.left<cardRect.left-.5||rect.right>cardRect.right+.5));
      const cardWidth=first.getBoundingClientRect().width;
      document.querySelector('#probe').textContent=JSON.stringify({
        hostWidth:host.getBoundingClientRect().width,viewportWidth:window.innerWidth,
        compactDisclosure:q('.quote-card-details-trigger',first).nextElementSibling===q('.quote-card-assistance-section',first),cardRects,columns:[...new Set(cardRects.map(rect=>rect.left))],
        price:{text:price.textContent,lines:textLines(price),scrollWidth:price.scrollWidth,clientWidth:price.clientWidth},actions,
        unknownCoverage:{labelWidth:label.getBoundingClientRect().width,resultWidth:result.getBoundingClientRect().width,resultShare:result.getBoundingClientRect().width/cardWidth,labelLines:textLines(label),resultLines:textLines(result)},
        controls,identityWidth:identity.getBoundingClientRect().width,escapingChildren,
        rootFontSize:getComputedStyle(document.documentElement).fontSize,componentFontSize:getComputedStyle(q('.dora-quote-cards',host)).fontSize,
        bodyOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,highZoom:${highZoom}
      });
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    const result = await run(file, viewportWidth);
    assertViewport(result.viewportWidth, viewportWidth);
    assert.equal(result.hostWidth, hostWidth);
    assert.equal(result.rootFontSize, highZoom ? '32px' : '16px');
    assert.equal(result.componentFontSize, result.rootFontSize);
    console.info('layout', JSON.stringify({viewport:result.viewportWidth,host:result.hostWidth,rootFont:result.rootFontSize,compact:result.compactDisclosure}));
    assert.equal(result.compactDisclosure, viewportWidth === 320, 'first disclosure placement');
    return result;
  } finally { await rm(directory, {recursive:true, force:true}); }
}

async function monetaryOverflowProbe(width = 320, viewport = 500, doubled = false, amount = Number.MAX_SAFE_INTEGER, restoreFixed = false) {
  assert.ok(chromium, 'Chromium is required for rendered quote-card regressions; set CHROMIUM_BIN');
  const directory = await mkdtemp(path.join(tmpdir(), 'quote-cards-money-'));
  try {
    const moduleUrl = '/index.js';
    const cssUrl = '/quote-cards.css';
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${cssUrl}"><style>html{font-size:${doubled ? 200 : 100}%}html,body{margin:0}#cards{width:${width}px;max-width:100%}</style></head><body><main id="cards"></main><pre id="probe">pending</pre>
      <script type="module">
      window.addEventListener('error', event => { document.querySelector('#probe').textContent=JSON.stringify({error:String(event.error?.stack || event.message)}); });
      import {mountQuoteCards} from ${JSON.stringify(moduleUrl)};
      const amount=${amount};
      const makeOffer=(id,currency,product)=>({id,carrier:'Aseguradora de prueba',product,currency,tax_included:true,annual_price:amount,annual_quote:{headline_price:amount,total:amount,payments:[{label:'Pago anual exacto',amount}]},premium_breakdown:{annual:{net:amount,taxes:amount,total:amount}},coverage_details:[]});
      const offers=[makeOffer('extreme-usd','USD','Extremo USD'),makeOffer('extreme-mxn','MXN','Extremo MXN')];
      const host=document.querySelector('#cards');
      mountQuoteCards(host,{offers,comparedOfferIds:offers.map(x=>x.id),siblingsByOfferId:{'extreme-usd':offers,'extreme-mxn':offers}});
      const q=(s,r=document)=>r.querySelector(s); const qa=(s,r=document)=>[...r.querySelectorAll(s)];
      const expected=Object.fromEntries(['USD','MXN'].map(currency=>[currency,new Intl.NumberFormat('es-MX',{style:'currency',currency,maximumFractionDigits:2}).format(amount)]));
      const describe=node=>({text:node.textContent,accessible:node.getAttribute('aria-label')||node.textContent,scrollWidth:node.scrollWidth,clientWidth:node.clientWidth,lines:(()=>{const range=document.createRange();range.selectNodeContents(node);return new Set([...range.getClientRects()].filter(rect=>rect.width>0&&rect.height>0).map(rect=>Math.round(rect.top))).size;})()});
      const summary=Object.fromEntries(offers.map(offer=>{const card=q('[data-testid="offer-card"][data-offer-id="'+offer.id+'"]',host);return [offer.currency,[describe(q('.quote-card-price-value',card)),...qa('.quote-card-payment-row dd',card).map(describe)]];}));
      q('[data-testid=compare-button]').click();
      const cross=qa('.cross-offer-comparison-table .compare-header-price',host).map(describe);
      q('[data-testid=comparison-close]').click();
      const details={};
      for(const offer of offers){
        const card=q('[data-testid="offer-card"][data-offer-id="'+offer.id+'"]',host);q('[data-testid="quote-details-trigger"]',card).click();
        const dialog=q('[data-dialog-kind="quote-details"][open]',host);
        details[offer.currency]=[...qa('.product-comparison-table .compare-header-price',dialog).map(describe),...qa('.quote-card-price-grid dd',dialog).map(describe),...qa('.quote-card-detail-payment-schedule dd',dialog).map(describe)];
        q('[data-testid="quote-details-close"]',dialog).click();await new Promise(resolve=>setTimeout(resolve,0));
      }
      const closedOverflow=document.documentElement.scrollWidth-document.documentElement.clientWidth;
      q('[data-testid=compare-button]').click();
      const region=q('.quote-card-cross-comparison-scroll');
      if (${restoreFixed}) region.querySelector('table').style.tableLayout='fixed';
      const bounds=n=>{const b=n.getBoundingClientRect();return [b.left,b.right];};
      const headers=qa('.compare-header-price',region).map(n=>{
        const range=document.createRange();range.selectNodeContents(n);
        return {ink:bounds(range),cell:bounds(n.closest('th')),lines:describe(n).lines,text:n.textContent};
      });
      const headerHeight=region.querySelector('thead').getBoundingClientRect().height;
      const close=q('[data-testid=comparison-close]',region.closest('dialog')).getBoundingClientRect();
      document.querySelector('#probe').textContent=JSON.stringify({expected,summary,cross,details,headers,
        closedOverflow,headerHeight, host:host.clientWidth,root:getComputedStyle(document.documentElement).fontSize,control:[close.width,close.height],
        travel:region.scrollWidth-region.clientWidth,region:bounds(region),bodyOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth});
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    return await run(file, viewport, 1600);
  } finally { await rm(directory, {recursive:true, force:true}); }
}

async function validationProbe() {
  assert.ok(chromium, 'Chromium is required for rendered quote-card regressions; set CHROMIUM_BIN');
  const directory = await mkdtemp(path.join(tmpdir(), 'quote-cards-validation-'));
  try {
    const moduleUrl = '/index.js';
    const validOffer = {...offers[0], currency:'MXN'};
    const html = `<!doctype html><html><body>
      <main id="mount-failure"><p id="sentinel">Contenido anfitrión</p></main><main id="update"></main><main id="numbers"></main><pre id="probe">pending</pre>
      <script type="module">
      window.addEventListener('error', event => { document.querySelector('#probe').textContent=JSON.stringify({error:String(event.error?.stack || event.message)}); });
      import {mountQuoteCards} from ${JSON.stringify(moduleUrl)};
      const validOffer=${JSON.stringify(validOffer)};
      const q=(s,r=document)=>r.querySelector(s); const qa=(s,r=document)=>[...r.querySelectorAll(s)];
      const mountHost=q('#mount-failure'); const beforeMount=mountHost.innerHTML;
      const invalidMounts=[
        ['currency-zzz',{offers:[{...validOffer,currency:'ZZZ'}]}],
        ['currency-whitespace',{offers:[{...validOffer,currency:' '}]}],
        ['currency-lowercase',{offers:[{...validOffer,currency:'mxn'}]}],
        ['default-weekly',{offers:[validOffer],defaultFrequency:'weekly'}],
        ['default-casing',{offers:[validOffer],defaultFrequency:'Monthly'}],
        ['default-boolean',{offers:[validOffer],defaultFrequency:true}],
        ['map-whitespace',{offers:[validOffer],frequencyByOfferId:{'amplia-norte':' '}}],
        ['map-array',{offers:[validOffer],frequencyByOfferId:{'amplia-norte':['monthly']}}],
        ['map-unknown-id',{offers:[validOffer],frequencyByOfferId:{'not-rendered':'weekly'}}]
      ];
      const mountFailures=[];
      for (const [name,options] of invalidMounts) {
        let error='';
        try { mountQuoteCards(mountHost,options); } catch (caught) { error=caught.name+': '+caught.message; }
        mountFailures.push({name,error,preserved:mountHost.innerHTML===beforeMount && q('#sentinel',mountHost)?.textContent==='Contenido anfitrión'});
      }
      const recoveredMount=mountQuoteCards(mountHost,{offers:[validOffer],defaultFrequency:null,frequencyByOfferId:{'amplia-norte':null}});
      const mountRecovered=qa('[data-testid="offer-card"]',mountHost).length===1 && recoveredMount.getState().frequencyByOfferId['amplia-norte']==='annual'; recoveredMount.destroy();

      const oldEvents=[]; const newEvents=[]; const updateHost=q('#update');
      const handle=mountQuoteCards(updateHost,{offers:[validOffer],theme:'high-contrast',onSave:event=>oldEvents.push(event.pressed)});
      q('[data-testid="save-offer"]',updateHost).click();
      const trigger=q('[data-testid="quote-details-trigger"]',updateHost); trigger.focus(); trigger.click();
      const dialog=q('[data-dialog-kind="quote-details"][open]',updateHost); const close=q('[data-testid="quote-details-close"]',dialog);
      const stateBefore=handle.getState(); const uiBefore=updateHost.innerHTML; const activeBefore=document.activeElement;
      const invalidUpdates=[
        ['currency-foo',{offers:[{...validOffer,currency:'FOO'}]}],
        ['default-whitespace',{offers:[validOffer],defaultFrequency:' '}],
        ['default-array',{offers:[validOffer],defaultFrequency:['annual']}],
        ['map-weekly',{offers:[validOffer],frequencyByOfferId:{'amplia-norte':'weekly'}}],
        ['map-boolean',{offers:[validOffer],frequencyByOfferId:{'amplia-norte':false}}]
      ];
      const updateFailures=[];
      for (const [name,options] of invalidUpdates) {
        let error='';
        try { handle.update({...options,savedOfferIds:[],theme:'default',onSave:event=>newEvents.push(event.pressed)}); } catch (caught) { error=caught.name+': '+caught.message; }
        const stateAfterFailure=handle.getState();
        updateFailures.push({name,error,preserved:{
          state:JSON.stringify(stateAfterFailure)===JSON.stringify(stateBefore), ui:updateHost.innerHTML===uiBefore,
          sameDialog:q('[data-dialog-kind="quote-details"][open]',updateHost)===dialog, focus:document.activeElement===activeBefore,
          theme:q('.dora-quote-cards',updateHost).dataset.theme
        }});
      }
      const dialogTitle=q('h2',dialog); const dialogName={labelledby:dialog.getAttribute('aria-labelledby'),titleId:dialogTitle.id,titleText:dialogTitle.textContent};
      close.click(); await new Promise(resolve=>setTimeout(resolve,0));
      const restoredAfterFailure=document.activeElement===trigger;
      q('[data-testid="save-offer"]',updateHost).click();
      const saveAfterFailure={oldEvents:[...oldEvents],newEvents:[...newEvents],state:handle.getState(),focus:document.activeElement?.dataset.testid,restoredAfterFailure};
      handle.update({offers:[{...validOffer,product:'Actualización válida'}],savedOfferIds:['amplia-norte'],onSave:event=>newEvents.push(event.pressed)});
      const validUpdate={text:updateHost.textContent,state:handle.getState()};

      const malformed=[true,false,'12',' ',[],[12],NaN,Infinity,-Infinity,-1];
      const malformedOffers=malformed.map((value,index)=>({
        id:'bad-'+index,carrier:'Prueba',product:'Valor '+index,currency:'MXN',annual_quote:{headline_price:99,total:value,payments:[{label:'Importe',amount:value}]},coverage_details:[]
      }));
      const badCounts=[true,false,'11',' ',[],[11],NaN,Infinity,-Infinity,-1,1.5];
      badCounts.forEach((value,index)=>malformedOffers.push({
        id:'count-'+index,carrier:'Prueba',product:'Conteo '+index,currency:'MXN',monthly_quote:{headline_price:700,first_payment:700,subsequent_payment:560,subsequent_payments:value,total:6300},coverage_details:[]
      }));
      mountQuoteCards(q('#numbers'),{offers:malformedOffers,defaultFrequency:'monthly'});
      const malformedText=malformed.map((_,index)=>q('[data-offer-id="bad-'+index+'"]',q('#numbers')).textContent);
      const countText=badCounts.map((_,index)=>q('[data-offer-id="count-'+index+'"]',q('#numbers')).textContent);
      q('#probe').textContent=JSON.stringify({mountFailures,mountRecovered,updateFailures,dialogName,saveAfterFailure,validUpdate,malformedText,countText});
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    return await run(file);
  } finally { await rm(directory, {recursive:true, force:true}); }
}

async function updateDefaultFrequencyProbe() {
  assert.ok(chromium, 'Chromium is required for rendered quote-card regressions; set CHROMIUM_BIN');
  const directory = await mkdtemp(path.join(tmpdir(), 'quote-cards-update-frequency-'));
  try {
    const moduleUrl = '/index.js';
    const retainedOffer = {...offers[0], id:'retained-frequency',carrier:'Norte',product:'Amplia'};
    const annualDefaultOffer = {...offers[2], id:'annual-default'};
    const nullDefaultOffer = {...offers[2], id:'null-default'};
    const monthlyDefaultOffer = {...offers[2], id:'monthly-default',carrier:'Sur',product:'Amplia'};
    const html = `<!doctype html><html><body><main id="cards"></main><pre id="probe">pending</pre>
      <script type="module">
      window.addEventListener('error', event => { document.querySelector('#probe').textContent=JSON.stringify({error:String(event.error?.stack || event.message)}); });
      import {mountQuoteCards} from ${JSON.stringify(moduleUrl)};
      const retainedOffer=${JSON.stringify(retainedOffer)};
      const annualDefaultOffer=${JSON.stringify(annualDefaultOffer)};
      const nullDefaultOffer=${JSON.stringify(nullDefaultOffer)};
      const monthlyDefaultOffer=${JSON.stringify(monthlyDefaultOffer)};
      const host=document.querySelector('#cards');
      const pair=[retainedOffer.id,monthlyDefaultOffer.id];
      const views=()=>({
        cards:Array.from(host.querySelectorAll('.quote-card-price'),e=>e.dataset.frequency),
        columns:Array.from(host.querySelectorAll('th[scope="col"].identity-cell'),e=>e.dataset.frequency),
        names:Array.from(host.querySelectorAll('th[scope="col"] .compare-carrier'),e=>e.textContent)
      });
      const handle=mountQuoteCards(host,{offers:[retainedOffer,monthlyDefaultOffer],comparedOfferIds:pair,defaultFrequency:'monthly'});
      host.querySelector('[data-testid=compare-button]').click();
      const mounted=views();
      handle.update({offers:[retainedOffer,annualDefaultOffer]});
      const afterOmitted=handle.getState().frequencyByOfferId;
      handle.update({offers:[retainedOffer,annualDefaultOffer,nullDefaultOffer],defaultFrequency:null});
      const afterNull=handle.getState().frequencyByOfferId;
      handle.update({offers:[retainedOffer,annualDefaultOffer,nullDefaultOffer,monthlyDefaultOffer],comparedOfferIds:pair,defaultFrequency:'monthly'});
      host.querySelector('[data-testid=compare-button]').click();
      const afterExplicit=handle.getState().frequencyByOfferId;
      document.querySelector('#probe').textContent=JSON.stringify({mounted,updated:views(),afterOmitted,afterNull,afterExplicit});
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    return await run(file);
  } finally { await rm(directory, {recursive:true, force:true}); }
}

test('omitted update default frequency is annual without resetting retained offer state', async () => {
  const p = await updateDefaultFrequencyProbe();
  const names=['Norte','Sur'];
  assert.deepEqual(p.mounted,{cards:['monthly','monthly'],columns:['monthly','monthly'],names});
  assert.deepEqual(p.updated,{cards:['monthly','annual','annual','monthly'],columns:['monthly','monthly'],names});
  assert.deepEqual(p.afterOmitted, {'retained-frequency':'monthly','annual-default':'annual'});
  assert.deepEqual(p.afterNull, {'retained-frequency':'monthly','annual-default':'annual','null-default':'annual'});
  assert.deepEqual(p.afterExplicit, {'retained-frequency':'monthly','annual-default':'annual','null-default':'annual','monthly-default':'monthly'});
});

test('responsive cards keep three bounded desktop columns and one narrow column', async () => {
  for (const [hostWidth, expectedColumns] of [[320,1],[390,1],[640,1],[1024,2],[1180,3],[1440,3]]) {
    const p = await responsiveLayoutProbe(hostWidth, {viewportWidth: hostWidth === 1180 ? 1440 : hostWidth});
    assert.equal(p.columns.length, expectedColumns, `${hostWidth}: ${JSON.stringify(p.cardRects)}`);
    if(hostWidth===1024){
      assert.deepEqual(p.escapingChildren, []);
      assert.ok(p.cardRects.every(r=>r.left>=0 && r.right<=p.hostWidth));
    }
    assert.ok(p.cardRects.every(rect => rect.width <= 390), `${hostWidth}: ${JSON.stringify(p.cardRects)}`);
    assert.equal(p.bodyOverflow, 0, `${hostWidth}: overflow ${p.bodyOverflow}`);
    assert.ok(p.controls.every(control => control.width >= 44 && control.height >= 44), `${hostWidth}: ${JSON.stringify(p.controls)}`);
  }
});

test('price and header actions remain readable rendered text at integration widths', async () => {
  for (const hostWidth of [320,390,640,1024,1440]) {
    const p = await responsiveLayoutProbe(hostWidth);
    assert.match(p.price.text, /12,530\.12/);
    assert.ok(p.price.lines >= 1, `${hostWidth}: ${JSON.stringify(p.price)}`);
    assert.ok(p.price.scrollWidth <= p.price.clientWidth, `${hostWidth}: ${JSON.stringify(p.price)}`);
    for (const action of p.actions) {
      assert.equal(action.lines, 1, `${hostWidth}: ${JSON.stringify(action)}`);
      assert.ok(action.scrollWidth <= action.clientWidth, `${hostWidth}: ${JSON.stringify(action)}`);
      assert.ok(action.width >= 44 && action.height >= 44, `${hostWidth}: ${JSON.stringify(action)}`);
    }
  }
});

test('maximum safe integer prices in a 320px embed in a 500px viewport', async () => {
  const p = await monetaryOverflowProbe(320);
  assert.equal(p.closedOverflow, 0, JSON.stringify(p));
  assert.equal(p.bodyOverflow, 0, JSON.stringify(p));
  assert.match(p.expected.USD, /9,007,199,254,740,991\.00/);
  assert.match(p.expected.MXN, /9,007,199,254,740,991\.00/);
  const nodes = [...p.summary.USD,...p.summary.MXN,...p.cross,...p.details.USD,...p.details.MXN];
  assert.ok(nodes.length >= 14, JSON.stringify(p));
  for (const node of nodes) {
    assert.ok(node.text === p.expected.USD || node.text === p.expected.MXN, JSON.stringify(node));
    assert.equal(node.accessible, node.text, JSON.stringify(node));
    assert.ok(node.scrollWidth <= node.clientWidth, JSON.stringify(node));
  }
  assert.ok(p.summary.USD[0].lines > 1, JSON.stringify(p.summary.USD[0]));
  assert.ok(p.summary.MXN[0].lines > 1, JSON.stringify(p.summary.MXN[0]));
});

function assertHeaderFit(headers){
  for(const h of headers){
    assert.equal(h.lines,1);
    assert.ok(h.ink[0]>=h.cell[0]-.5 && h.ink[1]<=h.cell[1]+.5,`clipped price: ${JSON.stringify(h)}`);
  }
  assert.ok(headers[0].ink[1]<=headers[1].ink[0]);
}
for (const doubled of [false,true]) test(`true 320 comparison prices at ${doubled?200:100}% root`, async () => {
  const p=await monetaryOverflowProbe(320,320,doubled);
  assert.equal(p.host,320); assert.equal(p.root,doubled?'32px':'16px');
  assert.equal(p.closedOverflow,0); assert.equal(p.bodyOverflow,0); assert.ok(p.control.every(n=>n>=44));
  assert.deepEqual(p.headers.map(h=>h.text),[p.expected.USD,p.expected.MXN]);
  assertHeaderFit(p.headers);
  assert.ok(p.travel>0 && p.region[0]>=0 && p.region[1]<=320);
  assert.ok(p.headers[0].ink[0]>=p.region[0] && p.headers[1].ink[1]-p.travel<=p.region[1]+1);
});
test('restoring fixed layout reproduces clipped true 320 prices', async()=>{
  const p=await monetaryOverflowProbe(320,320,false,Number.MAX_SAFE_INTEGER,true);
  assert.equal(p.travel,0);
  assert.throws(()=>assertHeaderFit(p.headers),new RegExp('clipped price'));
});
test('realistic prices retain compact true 320 comparison',async()=>{
  const p=await monetaryOverflowProbe(320,320,false,850.12);
  assertHeaderFit(p.headers);
  assert.equal(p.travel,0,JSON.stringify(p.headers));
  assert.deepEqual(p.headers.map(h=>h.lines),[1,1]);
  const original=await monetaryOverflowProbe(320,320,false,850.12,true);
  assert.deepEqual(p.headers,original.headers);
  assert.equal(p.headerHeight,original.headerHeight);
  assert.deepEqual(p.region,original.region);
  assert.deepEqual(p.control,original.control);
});

test('unknown coverage keeps balanced readable label and value tracks', async () => {
  const p = await responsiveLayoutProbe(390);
  assert.ok(p.unknownCoverage.labelWidth >= 120, JSON.stringify(p.unknownCoverage));
  assert.ok(p.unknownCoverage.resultShare <= .5, JSON.stringify(p.unknownCoverage));
  assert.ok(p.unknownCoverage.labelLines <= 3, JSON.stringify(p.unknownCoverage));
  assert.ok(p.unknownCoverage.resultLines <= 3, JSON.stringify(p.unknownCoverage));
});

test('actual 200% root text enlargement keeps identity, actions, and cards contained', async () => {
  for (const hostWidth of [320,390,640,1024,1440]) {
    const p = await responsiveLayoutProbe(hostWidth, {highZoom:true});
    assert.equal(p.highZoom, true);
    assert.equal(p.rootFontSize, '32px', JSON.stringify(p));
    assert.equal(p.componentFontSize, '32px', JSON.stringify(p));
    if(hostWidth<=640)assert.equal(p.columns.length, 1);
    if(hostWidth===1024){
      assert.equal(p.columns.length, 2);
      assert.ok(p.cardRects.every(r=>r.left>=0 && r.right<=p.hostWidth));
      assert.match(p.price.text, /12,530\.12/);
      assert.ok(p.actions.every(action=>action.lines===1));
    }
    assert.equal(p.bodyOverflow, 0, JSON.stringify(p));
    assert.ok(p.cardRects.every(rect => rect.width <= 390), JSON.stringify(p.cardRects));
    assert.ok(p.identityWidth >= 120, JSON.stringify(p));
    assert.deepEqual(p.escapingChildren, [], JSON.stringify(p.escapingChildren));
    assert.ok(p.price.scrollWidth <= p.price.clientWidth, JSON.stringify(p.price));
    assert.ok(p.actions.every(action => action.scrollWidth <= action.clientWidth), JSON.stringify(p.actions));
    assert.ok(p.controls.every(control => control.width >= 44 && control.height >= 44), JSON.stringify(p.controls));
  }
});

test('package declarations expose only presentation lifecycle and closed tokens', async () => {
  const declaration = await readFile(path.join(repo, 'packages/quote-cards-sdk/index.d.ts'), 'utf8');
  assert.match(declaration, /export declare const VERSION: '0\.1\.0-alpha\.8'/);
  assert.match(declaration, /mountQuoteCards/);
  assert.match(declaration, /update\(/);
  assert.match(declaration, /destroy\(\)/);
  assert.match(declaration, /export type QuoteCurrency = 'MXN' \| 'USD'/);
  assert.match(declaration, /export type PaymentFrequency = 'annual' \| 'monthly'/);
  assert.doesNotMatch(declaration, /currency\?: string/);
  assert.doesNotMatch(declaration, new RegExp('fetch|navigate|localStorage|innerHTML|css:', 'i'));
});

test('mount and update reject closed currency and frequency tokens transactionally and recover', async () => {
  const p = await validationProbe();
  const expectedMountErrors = {
    'currency-zzz': 'TypeError: Unsupported currency: ZZZ',
    'currency-whitespace': 'TypeError: Unsupported currency:  ',
    'currency-lowercase': 'TypeError: Unsupported currency: mxn',
    'default-weekly': 'TypeError: Unsupported payment frequency at options.defaultFrequency: weekly',
    'default-casing': 'TypeError: Unsupported payment frequency at options.defaultFrequency: Monthly',
    'default-boolean': 'TypeError: Unsupported payment frequency at options.defaultFrequency: true',
    'map-whitespace': 'TypeError: Unsupported payment frequency at options.frequencyByOfferId[amplia-norte]:  ',
    'map-array': 'TypeError: Unsupported payment frequency at options.frequencyByOfferId[amplia-norte]: monthly',
    'map-unknown-id': 'TypeError: Unsupported payment frequency at options.frequencyByOfferId[not-rendered]: weekly'
  };
  assert.deepEqual(Object.fromEntries(p.mountFailures.map(({name,error}) => [name,error])), expectedMountErrors);
  assert.ok(p.mountFailures.every(({preserved}) => preserved));
  assert.equal(p.mountRecovered, true);
  const expectedUpdateErrors = {
    'currency-foo': 'TypeError: Unsupported currency: FOO',
    'default-whitespace': 'TypeError: Unsupported payment frequency at options.defaultFrequency:  ',
    'default-array': 'TypeError: Unsupported payment frequency at options.defaultFrequency: annual',
    'map-weekly': 'TypeError: Unsupported payment frequency at options.frequencyByOfferId[amplia-norte]: weekly',
    'map-boolean': 'TypeError: Unsupported payment frequency at options.frequencyByOfferId[amplia-norte]: false'
  };
  assert.deepEqual(Object.fromEntries(p.updateFailures.map(({name,error}) => [name,error])), expectedUpdateErrors);
  for (const {preserved} of p.updateFailures) {
    assert.deepEqual(preserved, {state:true,ui:true,sameDialog:true,focus:true,theme:'high-contrast'});
  }
  assert.deepEqual(p.saveAfterFailure.oldEvents, [true,false]);
  assert.deepEqual(p.saveAfterFailure.newEvents, []);
  assert.deepEqual(p.saveAfterFailure.state.savedOfferIds, []);
  assert.equal(p.saveAfterFailure.focus, 'save-offer');
  assert.equal(p.saveAfterFailure.restoredAfterFailure, true);
  assert.match(p.validUpdate.text, /Actualización válida/);
  assert.deepEqual(p.validUpdate.state.savedOfferIds, ['amplia-norte']);
});

test('malformed numeric values render No informado without coercion', async () => {
  const p = await validationProbe();
  for (const text of p.malformedText) {
    assert.match(text, /No informado/);
    assert.doesNotMatch(text, /MXN\s*\$?\s*[01](?:\.00)?\b/);
  }
  for (const text of p.countText) {
    assert.match(text, /cantidad no informada/i);
    assert.doesNotMatch(text, /\b[01] pagos posteriores\b/i);
  }
});

test('details dialog has an accessible name associated with its heading', async () => {
  const p = await validationProbe();
  assert.ok(p.dialogName.titleId);
  assert.equal(p.dialogName.labelledby, p.dialogName.titleId);
  assert.match(p.dialogName.titleText, /Aseguradora Demo.*Cobertura amplia/);
});
