import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const [executablePath,url]=process.argv.slice(2);
const browser=await chromium.launch({executablePath,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
try {
  const page=await browser.newPage();
  await page.emulateMedia({reducedMotion:'reduce'});
  const external=[];
  page.on('request',req=>{if(new URL(req.url()).origin!==new URL(url).origin)external.push(req.url());});
  await page.goto(new URL('../quickstart.html',url).href);
  const pasted=page.getByTestId('offer-card'); await pasted.first().waitFor();
  assert.equal(await pasted.count(),2);
  await pasted.first().getByTestId('save-offer').click();
  assert.equal(await page.locator('#status').innerText(),'Amplia: guardado');
  await page.goto(url);
  const card=id=>page.locator(`article[data-testid="offer-card"][data-offer-id="${id}"]`);
  const a=card('demo-a');
  const status=page.locator('#status');
  await a.getByTestId('save-offer').click();
  assert.match(await status.innerText(),/guardado/);
  for(const id of ['demo-a','demo-b']){
    const toggle=card(id).getByTestId('shortlist-toggle');
    await toggle.evaluate(el=>el.scrollIntoView({block:'center'}));
    await toggle.click();
    assert.match(await status.innerText(),/incluido/);
  }
  assert.equal(await a.locator('.quote-card-coverage').count(),7);
  assert.equal(await page.locator('table').count(),0);
  await page.getByTestId('compare-button').click();
  const comparison=page.getByRole('dialog');
  const differences=comparison.getByTestId('differences-toggle');
  assert.ok(await differences.isChecked());
  const glass=comparison.locator('tr[data-coverage-key="glass"]');
  assert.equal(await glass.isVisible(),false);
  assert.ok(await comparison.locator('tr[data-coverage-key="third_party_liability"]').isVisible());
  await differences.uncheck(); assert.ok(await glass.isVisible());
  await page.keyboard.press('Escape'); await comparison.waitFor({state:'detached'});
  await a.getByTestId('offer-frequency-monthly').click();
  assert.match(await status.innerText(),/mensual/);
  assert.equal(await a.locator('.quote-card-price-value:not([aria-hidden])').innerText(),'$115.00');

  const trigger=a.getByTestId('quote-details-trigger');
  const dialog=page.getByRole('dialog',{name:/Aseguradora de ejemplo.*Paquete A/});
  for(const key of ['Enter','Space']){
    await trigger.focus();
    assert.ok(await trigger.evaluate(el=>el===document.activeElement));
    await page.keyboard.press(key);
    await dialog.waitFor();
    assert.match(await status.innerText(),/Detalles/);
    const modalHasFocus=()=>dialog.evaluate(el=>el.matches(':modal') && el.contains(document.activeElement));
    assert.ok(await modalHasFocus());
    await page.keyboard.press('Tab');
    assert.ok(await modalHasFocus());
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.ok(await trigger.evaluate(el=>el===document.activeElement));
  }
  await trigger.click();
  assert.deepEqual(await dialog.getByTestId('payment-schedule').locator('dt').allTextContents(),['Primer pago','11 pagos posteriores','Total']);
  await dialog.getByTestId('continue-button').click();
  assert.match(await status.innerText(),/\(mensual\): sin contratación/);
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  // Use the served kit exports and a second offer so first-card reuse fails.
  await page.evaluate(async()=>{
    const {mountQuoteCards}=await import('../index.js');
    const root=document.body.appendChild(document.createElement('section'));root.id='actions';
    const offers=['first','chosen'].map(id=>({id,carrier:'Local',product:id,annual_quote:{total:42}}));
    window.actionEvents=[];
    function record(kind, offer, source){
      const dialog=root.querySelector('dialog');
      window.actionEvents.push([kind,offer?.id,source,!!dialog,!!dialog?.open]);
    }
    window.actionHandle=mountQuoteCards(root,{offers,onShare:({offer})=>record('share',offer,null),
      onDetails:({offer,source})=>record('details',offer,source),onDialogOpen:({kind})=>record('open',null,kind)});
  });
  const chosen=card('chosen');
  await chosen.getByTestId('share-offer').click();
  assert.deepEqual(await page.evaluate(()=>window.actionEvents.splice(0)),[['share','chosen',null,false,false]]);
  for(const [source,target] of [['explicit',chosen.getByTestId('quote-details-trigger')],['primary',chosen.getByTestId('issue-button')],['surface',chosen],['host',null]]){
    if(target){ await target.focus(); await page.keyboard.press('Enter'); }
    else assert.equal(await page.evaluate(()=>window.actionHandle.openDetails('chosen')),true);
    const opened=page.locator('#actions').getByRole('dialog',{name:/Local.*chosen/});
    assert.ok(await opened.isVisible());
    assert.deepEqual(await page.evaluate(()=>window.actionEvents.splice(0)),[
      ['details','chosen',source,true,false],['open',undefined,'details',true,false]]);
    await page.keyboard.press('Escape');await opened.waitFor({state:'detached'});
    if(target) assert.ok(await target.evaluate(el=>el===document.activeElement));
  }
  await page.evaluate(()=>window.actionHandle.destroy());

  for(const frequency of ['annual','monthly']) for(const mode of ['empty','omitted','supplied']){
    await page.evaluate(async({frequency,mode})=>{
      const {mountQuoteCards}=await import('../index.js');
      const quote={total:42,first_payment:15,subsequent_payment:9,subsequent_payments:3};
      if(mode!=='omitted')quote.payments=mode==='empty'?[]:[{label:'Plan',amount:42}];
      const breakdown={net:12};if(mode!=='omitted')breakdown.total=mode==='empty'?42:48;
      window.paymentHandle=mountQuoteCards(document.querySelector('#actions'),{defaultFrequency:frequency,
        offers:[{id:'payment',carrier:'Local',product:'Plan',[frequency+'_quote']:quote,premium_breakdown:{[frequency]:breakdown}}]});
    },{frequency,mode});
    const payment=card('payment'), total='Total\n$42.00';
    const generated=mode==='omitted'&&frequency==='monthly';
    const labels=generated?['Primer pago','3 pagos posteriores','Total']:mode==='supplied'?['Plan']:[];
    assert.deepEqual(await payment.locator('.quote-card-payment-row dt').allTextContents(),labels);
    await payment.getByTestId('quote-details-trigger').click();
    const modal=page.locator('#actions').getByRole('dialog');
    const visibleRows=async selector=>{
      const rows=modal.locator(selector);const values=[];
      for(const row of await rows.all()){
        const pair=[];for(const tag of ['dt','dd']){assert.ok(await row.locator(tag).isVisible());pair.push(await row.locator(tag).textContent());}
        values.push(pair.join('\n'));
      }return values;
    };
    assert.deepEqual(await visibleRows('.quote-card-detail-payment-schedule > div'),generated?['Primer pago\n$15.00','3 pagos posteriores\n$9.00',total]:mode==='supplied'?['Plan\n$42.00',total]:[total]);
    assert.deepEqual(await visibleRows('.quote-card-premium-breakdown > div'),mode==='supplied'?['Prima neta\n$12.00','Total del desglose\n$48.00']:['Prima neta\n$12.00']);
    await page.evaluate(()=>window.paymentHandle.destroy());
  }
  const result=await page.evaluate(async()=>{
    const {mountQuoteCards}=await import('../index.js');
    const root=document.body.appendChild(document.createElement('section'));
    const offer={id:'a',carrier:'Local',product:'A',currency:'USD',annual_quote:{total:42},logo_url:'https://outside.invalid/logo.svg',
      coverage_details:[{key:'medical_expenses',label:'Gastos',conditions:{status:'covered',limit_in_mxn:1000}}]};
    const events=[];
    const handle=mountQuoteCards(root,{offers:[offer],onDetails:({source})=>events.push(source),onDialogOpen:({kind})=>events.push(kind)});
    const logoRejected=!root.querySelector('img');
    const missing=handle.openDetails('missing');
    const opened=handle.openDetails('a');
    const nested=handle.openDetails('a');
    const mxn=root.querySelector('dialog').textContent;
    handle.update({offers:[{...offer,logo_url:'/example/logo.svg'}],onDetails:()=>{events.push('update');handle.update({offers:[offer]});}});
    const local=root.querySelector('img');const logoAccepted=local?.alt==='' && local.src===location.origin+'/example/logo.svg';
    const cancelled=handle.openDetails('a');
    handle.update({offers:[offer],onDetails:()=>events.push('host'),onDialogOpen:()=>{events.push('destroy');handle.destroy();}});
    const destroyed=handle.openDetails('a');handle.destroy();
    return {logoAccepted,logoRejected,missing,opened,nested,mxn,cancelled,destroyed,events,empty:!root.childElementCount};
  });
  const {mxn,...observations}=result;
  assert.match(mxn,/MXN/);
  assert.deepEqual(observations,{logoAccepted:true,logoRejected:true,missing:false,opened:true,nested:false,cancelled:false,destroyed:false,
    events:['host','details','update','host','destroy'],empty:true});
  assert.deepEqual(external,[]);
  assert.ok(await a.evaluate(el=>{
    const target=el.querySelector('button');target.style.transition='opacity 2s';
    return matchMedia('(prefers-reduced-motion: reduce)').matches && parseFloat(getComputedStyle(target).transitionDuration)<=.001;
  }));
} finally {await browser.close();}
