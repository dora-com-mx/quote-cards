import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chromium = process.env.CHROMIUM_BIN || 'chromium';
async function run(command, args) {
  const file = fileURLToPath(args.pop());
  const routes = new Map([['/probe', [file, 'text/html']], ...['index.js','quote-cards.css'].map(n => ['/'+n,[path.join(repo,'packages/quote-cards-sdk/dist',n),n.endsWith('.js')?'text/javascript':'text/css']])]);
  const server = createServer(async (req,res) => {
    const route = routes.get(req.url);
    if (!route) { res.writeHead(404).end(); return; }
    res.setHeader('content-type', route[1]+'; charset=utf-8'); res.end(await readFile(route[0]));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const result = await promisify(execFile)(command,[...args,'--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',`http://127.0.0.1:${server.address().port}/probe`],{maxBuffer:8000000,timeout:60000});
    return {...result,status:0};
  } finally {server.close();}
}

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

async function browserProbe(width = 390, {highZoom = false, reducedMotion = false} = {}) {
  assert.ok(chromium, 'Chromium is required for rendered quote-card regressions; set CHROMIUM_BIN');
  const directory = await mkdtemp(path.join(tmpdir(), 'quote-cards-browser-'));
  try {
    const moduleUrl = '/index.js';
    const cssUrl = '/quote-cards.css';
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${cssUrl}"><style>body{margin:0}#one{width:${width}px;max-width:100%}#two{display:none}.motion-target{animation:probe-motion 2s infinite;transition:opacity 2s;scroll-behavior:smooth}@keyframes probe-motion{to{opacity:.5}}</style></head><body>
      <button id="host-button">Botón anfitrión</button><div id="host-card" class="quote-card">Tarjeta anfitriona</div><div id="host-dialog" class="quote-card-dialog">Diálogo anfitrión</div><div id="host-scroll" class="product-comparison-scroll"><span id="host-badge" class="selected-product-badge">Insignia anfitriona</span></div><main id="one"></main><aside id="two"></aside><pre id="probe">pending</pre>
      <script type="module">
      window.addEventListener('error', event => { document.querySelector('#probe').textContent=JSON.stringify({error:String(event.error?.stack || event.message)}); });
      import {mountQuoteCards} from ${JSON.stringify(moduleUrl)};
      const offers=${JSON.stringify(offers)};
      const events=[];
      const callbacks={
        onSave:x=>events.push(['save',x.offer.id,x.pressed]), onShare:x=>events.push(['share',x.offer.id]),
        onCompare:x=>events.push(['compare',x.offer.id,x.pressed]), onDetails:x=>events.push(['details',x.offer.id,x.source]),
        onContinue:x=>events.push(['continue',x.offer.id]), onFrequency:x=>events.push(['frequency',x.offer.id,x.frequency])
      };
      const one=mountQuoteCards(document.querySelector('#one'),{offers,siblingsByOfferId:{'amplia-norte':[offers[0],offers[2],offers[1]]},...callbacks});
      const two=mountQuoteCards(document.querySelector('#two'),{offers:[offers[1]]});
      const q=(s,r=document)=>r.querySelector(s); const qa=(s,r=document)=>[...r.querySelectorAll(s)];
      const settle=()=>new Promise(resolve=>setTimeout(resolve,100));
      if (${highZoom}) document.querySelector('#one .dora-quote-cards').style.fontSize='32px';
      const hostButton=q('#host-button'); hostButton.focus();
      const hostButtonFocus={focusVisible:hostButton.matches(':focus-visible'),outlineWidth:getComputedStyle(hostButton).outlineWidth,outlineColor:getComputedStyle(hostButton).outlineColor};
      const hostCardStyle=getComputedStyle(q('#host-card')); const hostDialogStyle=getComputedStyle(q('#host-dialog')); const hostScrollStyle=getComputedStyle(q('#host-scroll')); const hostBadgeStyle=getComputedStyle(q('#host-badge'));
      const hostCollision={card:{borderRadius:hostCardStyle.borderRadius,boxShadow:hostCardStyle.boxShadow,overflow:hostCardStyle.overflow},dialog:{position:hostDialogStyle.position,borderRadius:hostDialogStyle.borderRadius,boxShadow:hostDialogStyle.boxShadow},scroll:{overflowX:hostScrollStyle.overflowX,borderRadius:hostScrollStyle.borderRadius},badge:{display:hostBadgeStyle.display,marginTop:hostBadgeStyle.marginTop}};
      const unscopedSelectors=[]; const inspectRules=rules=>{for(const rule of rules){if(rule.selectorText){for(const selector of rule.selectorText.split(',')){if(!selector.trim().startsWith('.dora-quote-cards')) unscopedSelectors.push(selector.trim());}}if(rule.cssRules) inspectRules(rule.cssRules);}}; inspectRules(document.styleSheets[0].cssRules);
      let card=q('[data-offer-id="amplia-norte"]');
      const annualCardText=card.textContent;
      const annualPremiumValue=q('.quote-card-price-value',card).textContent;
      const coverageLimitSummary=q('.quote-card-coverage dd',card).textContent;
      q('[data-testid="save-offer"]',card).click();
      card=q('[data-offer-id="amplia-norte"]'); q('[data-testid="share-offer"]',card).click();
      q('[data-testid="shortlist-toggle"]',card).click();
      card=q('[data-offer-id="amplia-norte"]'); q('[data-testid="offer-frequency-monthly"]',card).click();
      card=q('[data-offer-id="amplia-norte"]');
      const monthlyText=card.textContent;
      q('.quote-card-help',card).click();
      const beforeInteractive=qa('[data-dialog-kind="quote-details"][open]').length;
      q('[data-testid="quote-details-trigger"]',card).focus(); q('[data-testid="quote-details-trigger"]',card).click();
      const dialog=q('[data-dialog-kind="quote-details"][open]');
      const flow=q('.quote-card-dialog-flow',dialog); const dialogHead=q('.quote-card-dialog-head',dialog);
      const semanticHead=Boolean(q('.product-comparison-scroll > .product-comparison-table thead',dialog));
      const sticky=q('[data-testid="product-comparison-sticky-head"]',dialog);
      const comparisonPrices=qa('.product-comparison-table .compare-header-price',dialog).map(x=>x.textContent);
      const comparisonFrequencies=qa('.product-comparison-scroll .identity-cell',dialog).map(x=>x.dataset.frequency);
      const comparisonFrequencyLabels=qa('.product-comparison-scroll .compare-frequency-label',dialog).map(x=>x.textContent);
      const detailPriceText=q('.quote-card-price-grid',dialog).textContent;
      const detailPaymentText=q('.quote-card-detail-payment-schedule',dialog)?.textContent || '';
      const coverageLimitFacts=q('.quote-card-detail-coverage-fact',dialog).textContent;
      const productScroller=q('[data-testid="product-comparison-scroll"]',dialog);
      const stickyScroller=q('.product-comparison-sticky-head-scroll',dialog);
      productScroller.scrollLeft=120; productScroller.dispatchEvent(new Event('scroll')); await settle();
      const semanticHeadNode=q('.product-comparison-table thead',productScroller);
      const scrollPastStickyThreshold=()=>{
        flow.scrollTop+=semanticHeadNode.getBoundingClientRect().top-dialogHead.getBoundingClientRect().bottom+24;
        flow.dispatchEvent(new Event('scroll'));
      };
      scrollPastStickyThreshold(); await settle();
      const stickyWidths=qa('.product-comparison-scroll > .product-comparison-table thead th',dialog).map(x=>Math.round(x.getBoundingClientRect().width));
      const visualWidths=qa('.product-comparison-sticky-table thead th',dialog).map(x=>Math.round(x.getBoundingClientRect().width));
      const horizontalSync={source:productScroller.scrollLeft,sticky:stickyScroller.scrollLeft};
      const stickyState={visible:!sticky.hidden,top:parseFloat(getComputedStyle(sticky).top),headerHeight:dialogHead.getBoundingClientRect().height,flowScrollTop:flow.scrollTop,dialogScrollTop:dialog.scrollTop};
      document.documentElement.style.fontSize='27px'; window.dispatchEvent(new Event('resize'));
      scrollPastStickyThreshold(); await settle();
      const visualHead=q('.product-comparison-sticky-table thead',sticky);
      const visualRect=visualHead.getBoundingClientRect();
      const reflowHeader={sameComparison:sticky.parentElement===productScroller.parentElement,
        visible:!sticky.hidden && visualHead.checkVisibility({visibilityProperty:true,opacityProperty:true}),
        width:visualRect.width,height:visualRect.height};
      const stickyWidthsAfterReflow=qa('th',semanticHeadNode).map(x=>x.getBoundingClientRect().width);
      const visualWidthsAfterReflow=qa('th',visualHead).map(x=>x.getBoundingClientRect().width);
      q('[data-testid="quote-details-close"]',dialog).click();
      document.documentElement.style.removeProperty('font-size');
      await new Promise(resolve => setTimeout(resolve, 0));
      const restoredExplicit=document.activeElement?.dataset.testid;
      card=q('[data-offer-id="amplia-norte"]'); const primary=q('[data-testid="issue-button"]',card); primary.focus(); primary.click(); q('[data-testid="quote-details-close"]',q('[data-dialog-kind="quote-details"][open]')).click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const restoredPrimary=document.activeElement?.dataset.testid;
      card=q('[data-offer-id="amplia-norte"]'); card.focus(); card.querySelector('.quote-card-summary').click(); q('[data-testid="quote-details-close"]',q('[data-dialog-kind="quote-details"][open]')).click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const restoredSurface=document.activeElement === card;
      card=q('[data-offer-id="amplia-norte"]'); const selection=getSelection(); const range=document.createRange(); range.selectNodeContents(card.querySelector('.quote-card-product')); selection.removeAllRanges(); selection.addRange(range); card.querySelector('.quote-card-product').click(); selection.removeAllRanges();
      const afterSelection=qa('[data-dialog-kind="quote-details"][open]').length;
      const secondCard=q('[data-offer-id="limitada-norte"]',document.querySelector('#one')); q('[data-testid="shortlist-toggle"]',secondCard).click();
      const cross=q('.quote-card-comparison',document.querySelector('#one'));
      const crossLegend=q('.comparison-coverage-legend',cross); const crossHead=q('.cross-offer-comparison-table thead',cross);
      const crossStyle=getComputedStyle(crossLegend);
      const crossLegendStyle={position:crossStyle.position,top:crossStyle.top,zIndex:crossStyle.zIndex,marginTop:crossStyle.marginTop,backgroundColor:crossStyle.backgroundColor};
      const crossState={exists:Boolean(cross),legendClearsHeader:crossLegend.getBoundingClientRect().bottom<=crossHead.getBoundingClientRect().top+1,horizontalScroll:q('.quote-card-cross-comparison-scroll',cross).scrollWidth>q('.quote-card-cross-comparison-scroll',cross).clientWidth,cardsPresent:qa('[data-testid="offer-card"]',document.querySelector('#one')).length,comparisonPresent:Boolean(q('.cross-offer-comparison-table',cross))};
      let legacyMonthlyCard=q('[data-offer-id="mensual-sur"]',document.querySelector('#one')); q('[data-testid="offer-frequency-monthly"]',legacyMonthlyCard).click(); legacyMonthlyCard=q('[data-offer-id="mensual-sur"]',document.querySelector('#one')); const legacyMonthlyText=legacyMonthlyCard.textContent;
      const taxCopy=Object.fromEntries(qa('[data-testid="offer-card"]',document.querySelector('#one')).map(node=>[node.dataset.offerId,q('.quote-card-price-meta',node).textContent]));
      q('[data-testid="quote-details-trigger"]',document.querySelector('#two')).click();
      const annualDetailDialog=q('[data-dialog-kind="quote-details"][open]',document.querySelector('#two'));
      const annualDetailPaymentText=q('.quote-card-detail-payment-schedule',annualDetailDialog)?.textContent || '';
      q('[data-testid="quote-details-close"]',annualDetailDialog).click();
      card=q('[data-testid="offer-card"][data-offer-id="amplia-norte"]',document.querySelector('#one')); const motionTarget=q('[data-testid="save-offer"]',card); motionTarget.classList.add('motion-target'); const motionStyle=getComputedStyle(motionTarget);
      const reducedMotionState={matches:matchMedia('(prefers-reduced-motion: reduce)').matches,animationDuration:motionStyle.animationDuration,transitionDuration:motionStyle.transitionDuration,scrollBehavior:motionStyle.scrollBehavior};
      const stateBeforeUpdate=one.getState();
      one.update({offers:[offers[0]],savedOfferIds:['amplia-norte'],comparedOfferIds:[]});
      const stateAfterUpdate=one.getState();
      const updatedCards=qa('[data-testid="offer-card"]',document.querySelector('#one')).length;
      two.destroy(); two.destroy();
      const result={
        events, beforeInteractive, monthlyText, semanticHead, stickyAria:sticky?.getAttribute('aria-hidden'), stickyWidths, visualWidths, reflowHeader,
        restoredExplicit, restoredPrimary, restoredSurface, afterSelection, crossState, stateBeforeUpdate, stateAfterUpdate, updatedCards, secondDestroyed:document.querySelector('#two').childElementCount,
        comparisonPrices, comparisonFrequencies, comparisonFrequencyLabels, detailPriceText, detailPaymentText, annualCardText, annualPremiumValue, coverageLimitSummary, coverageLimitFacts, annualDetailPaymentText, legacyMonthlyText, horizontalSync, stickyState, stickyWidthsAfterReflow, visualWidthsAfterReflow, hostButtonFocus, hostCollision, unscopedSelectors, taxCopy, reducedMotionState,
        savePressed:q('[data-testid="save-offer"]',document.querySelector('#one')).getAttribute('aria-pressed'),
        comparePressed:q('[data-testid="shortlist-toggle"]',document.querySelector('#one')).getAttribute('aria-pressed'),
        compareSelected:q('[data-testid="shortlist-toggle"]',document.querySelector('#one')).classList.contains('is-selected'),
        cardWidth:Math.round(q('[data-testid="offer-card"]',document.querySelector('#one')).getBoundingClientRect().width),
        bodyOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
        controls:qa('button',document.querySelector('#one')).map(x=>Math.round(x.getBoundingClientRect().height)),
        legend:crossLegendStyle, zoom:${highZoom}
      };
      document.querySelector('#probe').textContent=JSON.stringify(result);
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    const args=['--headless=new','--no-sandbox','--disable-gpu',`--window-size=${width},1200`,'--virtual-time-budget=3500'];
    if (reducedMotion) args.push('--force-prefers-reduced-motion=reduce');
    args.push('--dump-dom',pathToFileURL(file).href);
    const result = await run(chromium, args);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const match = result.stdout.match(/<pre id="probe">([^<]+)<\/pre>/);
    assert.ok(match && match[1] !== 'pending', result.stdout);
    const parsed = JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    assert.ok(!parsed.error, parsed.error);
    return parsed;
  } finally { await rm(directory, {recursive:true, force:true}); }
}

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
      const identity=q('.quote-card-identity',first); const cardRect=first.getBoundingClientRect();
      const cardRects=cards.map(node=>{const rect=node.getBoundingClientRect();return {left:Math.round(rect.left),top:Math.round(rect.top),width:Math.round(rect.width),right:Math.round(rect.right)};});
      const controls=qa('button',host).map(node=>{const rect=node.getBoundingClientRect();return {testid:node.dataset.testid||'',width:Math.round(rect.width),height:Math.round(rect.height)};});
      const escapingChildren=qa('*',first).map(node=>{const rect=node.getBoundingClientRect();return {className:node.className?.toString?.()||node.tagName,left:rect.left,right:rect.right,width:rect.width,height:rect.height};}).filter(rect=>rect.width>0&&rect.height>0&&(rect.left<cardRect.left-.5||rect.right>cardRect.right+.5));
      const cardWidth=first.getBoundingClientRect().width;
      document.querySelector('#probe').textContent=JSON.stringify({
        hostWidth:${hostWidth},viewportWidth:${viewportWidth},cardRects,columns:[...new Set(cardRects.map(rect=>rect.left))],
        price:{text:price.textContent,lines:textLines(price),scrollWidth:price.scrollWidth,clientWidth:price.clientWidth},actions,
        unknownCoverage:{labelWidth:label.getBoundingClientRect().width,resultWidth:result.getBoundingClientRect().width,resultShare:result.getBoundingClientRect().width/cardWidth,labelLines:textLines(label),resultLines:textLines(result)},
        controls,identityWidth:identity.getBoundingClientRect().width,escapingChildren,
        rootFontSize:getComputedStyle(document.documentElement).fontSize,componentFontSize:getComputedStyle(q('.dora-quote-cards',host)).fontSize,
        bodyOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,highZoom:${highZoom}
      });
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    const result = await run(chromium, ['--headless=new','--no-sandbox','--disable-gpu',`--window-size=${viewportWidth},1400`,'--virtual-time-budget=2500','--dump-dom',pathToFileURL(file).href]);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const match = result.stdout.match(/<pre id="probe">([^<]+)<\/pre>/);
    assert.ok(match && match[1] !== 'pending', result.stdout);
    const parsed = JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    assert.ok(!parsed.error, parsed.error);
    return parsed;
  } finally { await rm(directory, {recursive:true, force:true}); }
}

async function monetaryOverflowProbe(width = 320) {
  assert.ok(chromium, 'Chromium is required for rendered quote-card regressions; set CHROMIUM_BIN');
  const directory = await mkdtemp(path.join(tmpdir(), 'quote-cards-money-'));
  try {
    const moduleUrl = '/index.js';
    const cssUrl = '/quote-cards.css';
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${cssUrl}"><style>html,body{margin:0}#cards{width:${width}px;max-width:100%}</style></head><body><main id="cards"></main><pre id="probe">pending</pre>
      <script type="module">
      window.addEventListener('error', event => { document.querySelector('#probe').textContent=JSON.stringify({error:String(event.error?.stack || event.message)}); });
      import {mountQuoteCards} from ${JSON.stringify(moduleUrl)};
      const amount=Number.MAX_SAFE_INTEGER;
      const makeOffer=(id,currency,product)=>({id,carrier:'Aseguradora de prueba',product,currency,tax_included:true,annual_price:amount,annual_quote:{headline_price:amount,total:amount,payments:[{label:'Pago anual exacto',amount}]},premium_breakdown:{annual:{net:amount,taxes:amount,total:amount}},coverage_details:[]});
      const offers=[makeOffer('extreme-usd','USD','Extremo USD'),makeOffer('extreme-mxn','MXN','Extremo MXN')];
      const host=document.querySelector('#cards');
      mountQuoteCards(host,{offers,comparedOfferIds:offers.map(x=>x.id),siblingsByOfferId:{'extreme-usd':offers,'extreme-mxn':offers}});
      const q=(s,r=document)=>r.querySelector(s); const qa=(s,r=document)=>[...r.querySelectorAll(s)];
      const expected=Object.fromEntries(['USD','MXN'].map(currency=>[currency,new Intl.NumberFormat('es-MX',{style:'currency',currency,maximumFractionDigits:2}).format(amount)]));
      const describe=node=>({text:node.textContent,accessible:node.getAttribute('aria-label')||node.textContent,scrollWidth:node.scrollWidth,clientWidth:node.clientWidth,lines:(()=>{const range=document.createRange();range.selectNodeContents(node);return new Set([...range.getClientRects()].filter(rect=>rect.width>0&&rect.height>0).map(rect=>Math.round(rect.top))).size;})()});
      const summary=Object.fromEntries(offers.map(offer=>{const card=q('[data-testid="offer-card"][data-offer-id="'+offer.id+'"]',host);return [offer.currency,[describe(q('.quote-card-price-value',card)),...qa('.quote-card-payment-row dd',card).map(describe)]];}));
      const cross=qa('.cross-offer-comparison-table .compare-header-price',host).map(describe);
      const details={};
      for(const offer of offers){
        const card=q('[data-testid="offer-card"][data-offer-id="'+offer.id+'"]',host);q('[data-testid="quote-details-trigger"]',card).click();
        const dialog=q('[data-dialog-kind="quote-details"][open]',host);
        details[offer.currency]=[...qa('.product-comparison-table .compare-header-price',dialog).map(describe),...qa('.quote-card-price-grid dd',dialog).map(describe),...qa('.quote-card-detail-payment-schedule dd',dialog).map(describe)];
        q('[data-testid="quote-details-close"]',dialog).click();await new Promise(resolve=>setTimeout(resolve,0));
      }
      document.querySelector('#probe').textContent=JSON.stringify({expected,summary,cross,details,bodyOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth});
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    const result = await run(chromium, ['--headless=new','--no-sandbox','--disable-gpu',`--window-size=${width},1600`,'--virtual-time-budget=3000','--dump-dom',pathToFileURL(file).href]);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const match = result.stdout.match(/<pre id="probe">([^<]+)<\/pre>/);
    assert.ok(match && match[1] !== 'pending', result.stdout);
    const parsed = JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    assert.ok(!parsed.error, parsed.error);
    return parsed;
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
    const result = await run(chromium, ['--headless=new','--no-sandbox','--disable-gpu','--virtual-time-budget=2500','--dump-dom',pathToFileURL(file).href]);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const match = result.stdout.match(/<pre id="probe">([^<]+)<\/pre>/);
    assert.ok(match && match[1] !== 'pending', result.stdout);
    const parsed = JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    assert.ok(!parsed.error, parsed.error);
    return parsed;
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
      const mounted=views();
      handle.update({offers:[retainedOffer,annualDefaultOffer]});
      const afterOmitted=handle.getState().frequencyByOfferId;
      handle.update({offers:[retainedOffer,annualDefaultOffer,nullDefaultOffer],defaultFrequency:null});
      const afterNull=handle.getState().frequencyByOfferId;
      handle.update({offers:[retainedOffer,annualDefaultOffer,nullDefaultOffer,monthlyDefaultOffer],comparedOfferIds:pair,defaultFrequency:'monthly'});
      const afterExplicit=handle.getState().frequencyByOfferId;
      document.querySelector('#probe').textContent=JSON.stringify({mounted,updated:views(),afterOmitted,afterNull,afterExplicit});
      </script></body></html>`;
    const file = path.join(directory, 'probe.html');
    await writeFile(file, html);
    const result = await run(chromium, ['--headless=new','--no-sandbox','--disable-gpu','--virtual-time-budget=2500','--dump-dom',pathToFileURL(file).href]);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const match = result.stdout.match(/<pre id="probe">([^<]+)<\/pre>/);
    assert.ok(match && match[1] !== 'pending', result.stdout);
    const parsed = JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
    assert.ok(!parsed.error, parsed.error);
    return parsed;
  } finally { await rm(directory, {recursive:true, force:true}); }
}

test('rendered cards use closed callbacks and canonical details activation', async () => {
  const p = await browserProbe();
  assert.deepEqual(p.events.slice(0, 4).map(x=>x[0]), ['save','share','compare','frequency']);
  assert.equal(p.beforeInteractive, 0);
  assert.deepEqual(p.events.filter(x=>x[0] === 'details').map(x=>x[2]), ['explicit','primary','surface']);
  assert.equal(p.events.filter(x=>x[0] === 'continue').length, 0);
  assert.equal(p.afterSelection, 0);
  assert.deepEqual(p.crossState, {exists:true, legendClearsHeader:true, horizontalScroll:true,cardsPresent:3,comparisonPresent:true});
  assert.equal(p.restoredExplicit, 'quote-details-trigger');
  assert.equal(p.restoredPrimary, 'issue-button');
  assert.equal(p.restoredSurface, true);
  assert.equal(p.savePressed, 'true');
  assert.equal(p.comparePressed, 'false');
  assert.equal(p.compareSelected, false);
});

test('rendered monthly economics and coverage statuses remain explicit', async () => {
  const p = await browserProbe();
  assert.match(p.monthlyText, /promedio mensual/i);
  assert.match(p.monthlyText, /Anticipo autorizado/);
  assert.match(p.monthlyText, /11 cargos subsecuentes/);
  assert.match(p.monthlyText, /Total mensual autoritativo/);
  assert.ok(p.monthlyText.indexOf('Anticipo autorizado') < p.monthlyText.indexOf('11 cargos subsecuentes'));
  assert.ok(p.monthlyText.indexOf('11 cargos subsecuentes') < p.monthlyText.indexOf('Total mensual autoritativo'));
  assert.match(p.detailPaymentText, /Anticipo autorizado/);
  assert.match(p.detailPaymentText, /11 cargos subsecuentes/);
  assert.match(p.detailPaymentText, /Total mensual autoritativo/);
  assert.match(p.annualCardText, /Liquidación anual autorizada/);
  assert.match(p.annualDetailPaymentText, /Pago único/);
  assert.match(p.legacyMonthlyText, /Primer pago/);
  assert.match(p.legacyMonthlyText, /10 pagos posteriores/);
  assert.match(p.legacyMonthlyText, /Total/);
  assert.doesNotMatch(p.monthlyText, /\$992/); // annual 11900 / 12 must never be synthesized
  assert.match(p.monthlyText, /No informado por aseguradora/);
  assert.match(p.monthlyText, /No comparable/);
});

test('rendered MXN coverage limits stay MXN when the premium currency differs', async () => {
  const p = await browserProbe();
  assert.match(p.annualPremiumValue, /USD(?:&nbsp;|\s)11,900\.00/);
  assert.match(p.annualCardText, /USD/);
  assert.match(p.detailPriceText, /USD/);
  assert.match(p.coverageLimitSummary, /MXN(?:&nbsp;|\s)3\.5 M · Límite/);
  assert.doesNotMatch(p.coverageLimitSummary, /USD/);
  assert.match(p.coverageLimitFacts, /Límite:\s*MXN(?:&nbsp;|\s)3,500,000\.00/);
  assert.doesNotMatch(p.coverageLimitFacts, /USD/);
});

function assertReflowAlignment(p) {
  assert.equal(p.reflowHeader.sameComparison, true, 'visual and semantic headers must belong to the same comparison');
  assert.ok(p.reflowHeader.visible && p.reflowHeader.width > 0 && p.reflowHeader.height > 0, JSON.stringify(p.reflowHeader));
  assert.ok(p.visualWidthsAfterReflow.length > 0 && p.visualWidthsAfterReflow.every(width => width > 0), 'visual columns must have rendered width');
  assert.equal(p.visualWidthsAfterReflow.length, p.stickyWidthsAfterReflow.length);
  p.visualWidthsAfterReflow.forEach((width, index) => assert.ok(Math.abs(width-p.stickyWidthsAfterReflow[index]) <= 1, `reflow ${index}: ${width} vs ${p.stickyWidthsAfterReflow[index]}`));
}

test('rendered dialog keeps semantic and synchronized visual headers', async () => {
  const p = await browserProbe(390);
  assert.equal(p.semanticHead, true);
  assert.equal(p.stickyAria, 'true');
  assert.equal(p.visualWidths.length, p.stickyWidths.length);
  p.visualWidths.forEach((width, index) => assert.ok(Math.abs(width-p.stickyWidths[index]) <= 1, `${index}: ${width} vs ${p.stickyWidths[index]}`));
  assertReflowAlignment(p);
  assert.ok(p.stickyState.flowScrollTop > 0);
  assert.equal(p.stickyState.dialogScrollTop, 0);
  assert.equal(p.stickyState.visible, true, JSON.stringify(p.stickyState));
  assert.ok(Math.abs(p.stickyState.top-p.stickyState.headerHeight) <= 1, JSON.stringify(p.stickyState));
  assert.ok(p.horizontalSync.source > 0, JSON.stringify(p.horizontalSync));
  assert.equal(p.horizontalSync.sticky, p.horizontalSync.source);
  assert.deepEqual(p.legend, {position:'static',top:'auto',zIndex:'auto',marginTop:'0px',backgroundColor:'rgba(0, 0, 0, 0)'});
});

test('rendered comparison uses selected monthly data without annual fallback', async () => {
  const p = await browserProbe(640);
  assert.deepEqual(p.comparisonFrequencies, ['monthly','monthly','annual']);
  assert.match(p.comparisonPrices[0], /12[,.]?740/);
  assert.match(p.comparisonPrices[1], /6[,.]?300/);
  assert.match(p.comparisonPrices[2], /8[,.]?800/);
  assert.doesNotMatch(p.comparisonPrices.slice(0, 2).join(' '), /11[,.]?900|6[,.]?100|No informado/);
  assert.deepEqual(p.comparisonFrequencyLabels, ['Mensual', 'Mensual', 'Anual · mensual no disponible']);
  assert.match(p.detailPriceText, /12[,.]?740/);
  assert.doesNotMatch(p.detailPriceText, /11[,.]?900/);
});

test('rendered tax copy preserves true, false, and unknown states', async () => {
  const p = await browserProbe();
  assert.match(p.taxCopy['amplia-norte'], /impuestos incluidos/i);
  assert.match(p.taxCopy['limitada-norte'], /impuestos no incluidos/i);
  assert.match(p.taxCopy['mensual-sur'], /impuestos no informados/i);
});

test('update prunes stale frequencies and component focus CSS stays isolated', async () => {
  const p = await browserProbe();
  assert.deepEqual(Object.keys(p.stateBeforeUpdate.frequencyByOfferId).sort(), ['amplia-norte','limitada-norte','mensual-sur']);
  assert.deepEqual(p.stateAfterUpdate.frequencyByOfferId, {'amplia-norte':'monthly'});
  assert.equal(p.hostButtonFocus.focusVisible, true);
  assert.notEqual(p.hostButtonFocus.outlineWidth, '3px');
  assert.notEqual(p.hostButtonFocus.outlineColor, 'rgba(94, 53, 230, 0.45)');
  assert.deepEqual(p.unscopedSelectors, []);
  assert.deepEqual(p.hostCollision, {
    card: {borderRadius:'0px',boxShadow:'none',overflow:'visible'},
    dialog: {position:'static',borderRadius:'0px',boxShadow:'none'},
    scroll: {overflowX:'visible',borderRadius:'0px'},
    badge: {display:'inline',marginTop:'0px'}
  });
});

test('omitted update default frequency is annual without resetting retained offer state', async () => {
  const p = await updateDefaultFrequencyProbe();
  const names=['Norte · Amplia','Sur · Amplia'];
  assert.deepEqual(p.mounted,{cards:['monthly','monthly'],columns:['monthly','monthly'],names});
  assert.deepEqual(p.updated,{cards:['monthly','annual','annual','monthly'],columns:['monthly','monthly'],names});
  assert.deepEqual(p.afterOmitted, {'retained-frequency':'monthly','annual-default':'annual'});
  assert.deepEqual(p.afterNull, {'retained-frequency':'monthly','annual-default':'annual','null-default':'annual'});
  assert.deepEqual(p.afterExplicit, {'retained-frequency':'monthly','annual-default':'annual','null-default':'annual','monthly-default':'monthly'});
});

test('high zoom reflow keeps cards, comparison, overflow, and sticky geometry intact', async () => {
  const p = await browserProbe(390, {highZoom:true});
  assert.equal(p.zoom, true);
  assertReflowAlignment(p);
  assert.equal(p.crossState.cardsPresent, 3);
  assert.equal(p.crossState.comparisonPresent, true);
  assert.equal(p.bodyOverflow, 0);
  assert.ok(p.cardWidth <= 390, String(p.cardWidth));
  assert.equal(p.stickyState.visible, true, JSON.stringify(p.stickyState));
  assert.ok(p.stickyState.headerHeight > 64, JSON.stringify(p.stickyState));
  assert.ok(Math.abs(p.stickyState.top-p.stickyState.headerHeight) <= 1, JSON.stringify(p.stickyState));
});

test('reduced-motion media behavior is rendered in Chromium', async () => {
  const p = await browserProbe(390, {reducedMotion:true});
  assert.equal(p.reducedMotionState.matches, true);
  assert.equal(p.reducedMotionState.scrollBehavior, 'auto');
  assert.ok(parseFloat(p.reducedMotionState.animationDuration) <= .001, JSON.stringify(p.reducedMotionState));
  assert.ok(parseFloat(p.reducedMotionState.transitionDuration) <= .001, JSON.stringify(p.reducedMotionState));
});

test('responsive geometry, update, isolation, and idempotent destroy hold in Chromium', async () => {
  for (const width of [320,390,640,1440]) {
    const p = await browserProbe(width);
    assert.ok(p.cardWidth <= 390 && p.cardWidth <= width, `${width}: ${p.cardWidth}`);
    assert.ok(p.controls.every(height => height >= 44), `${width}: ${p.controls}`);
    assert.equal(p.bodyOverflow, 0, `${width}: overflow ${p.bodyOverflow}`);
    assert.equal(p.updatedCards, 1);
    assert.equal(p.secondDestroyed, 0);
  }
});

test('responsive cards keep three bounded desktop columns and one narrow column', async () => {
  for (const [hostWidth, expectedColumns] of [[320,1],[390,1],[640,1],[1180,3],[1440,3]]) {
    const p = await responsiveLayoutProbe(hostWidth, {viewportWidth: hostWidth === 1180 ? 1440 : hostWidth});
    assert.equal(p.columns.length, expectedColumns, `${hostWidth}: ${JSON.stringify(p.cardRects)}`);
    assert.ok(p.cardRects.every(rect => rect.width <= 390), `${hostWidth}: ${JSON.stringify(p.cardRects)}`);
    assert.equal(p.bodyOverflow, 0, `${hostWidth}: overflow ${p.bodyOverflow}`);
    assert.ok(p.controls.every(control => control.width >= 44 && control.height >= 44), `${hostWidth}: ${JSON.stringify(p.controls)}`);
  }
});

test('price and header actions remain readable rendered text at integration widths', async () => {
  for (const hostWidth of [320,390,640,1440]) {
    const p = await responsiveLayoutProbe(hostWidth);
    assert.match(p.price.text, /12,530\.12/);
    assert.equal(p.price.lines, 1, `${hostWidth}: ${JSON.stringify(p.price)}`);
    assert.ok(p.price.scrollWidth <= p.price.clientWidth, `${hostWidth}: ${JSON.stringify(p.price)}`);
    for (const action of p.actions) {
      assert.equal(action.lines, 1, `${hostWidth}: ${JSON.stringify(action)}`);
      assert.ok(action.scrollWidth <= action.clientWidth, `${hostWidth}: ${JSON.stringify(action)}`);
      assert.ok(action.width >= 44 && action.height >= 44, `${hostWidth}: ${JSON.stringify(action)}`);
    }
  }
});

test('maximum safe integer prices preserve exact USD and MXN text without clipping', async () => {
  const p = await monetaryOverflowProbe(320);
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

test('unknown coverage keeps balanced readable label and value tracks', async () => {
  const p = await responsiveLayoutProbe(390);
  assert.ok(p.unknownCoverage.labelWidth >= 120, JSON.stringify(p.unknownCoverage));
  assert.ok(p.unknownCoverage.resultShare <= .5, JSON.stringify(p.unknownCoverage));
  assert.ok(p.unknownCoverage.labelLines <= 3, JSON.stringify(p.unknownCoverage));
  assert.ok(p.unknownCoverage.resultLines <= 3, JSON.stringify(p.unknownCoverage));
});

test('actual 200% root text enlargement keeps identity, actions, and cards contained', async () => {
  for (const hostWidth of [320,390,640]) {
    const p = await responsiveLayoutProbe(hostWidth, {highZoom:true});
    assert.equal(p.highZoom, true);
    assert.equal(p.rootFontSize, '32px', JSON.stringify(p));
    assert.equal(p.componentFontSize, '32px', JSON.stringify(p));
    assert.equal(p.columns.length, 1);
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
  assert.match(declaration, /export declare const VERSION: '0\.1\.0-alpha\.7'/);
  assert.match(declaration, /mountQuoteCards/);
  assert.match(declaration, /update\(/);
  assert.match(declaration, /destroy\(\)/);
  assert.match(declaration, /export type QuoteCurrency = 'MXN' \| 'USD'/);
  assert.match(declaration, /export type PaymentFrequency = 'annual' \| 'monthly'/);
  assert.doesNotMatch(declaration, /currency\?: string/);
  assert.doesNotMatch(declaration, /fetch|navigate|localStorage|innerHTML|css:/i);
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
