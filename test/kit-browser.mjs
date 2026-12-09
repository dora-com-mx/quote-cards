import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const [executablePath,url]=process.argv.slice(2);
const browser=await chromium.launch({executablePath,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
try {
  const page=await browser.newPage();
  await page.emulateMedia({reducedMotion:'reduce'});
  const external=[];
  page.on('request',req=>{if(new URL(req.url()).origin!==new URL(url).origin)external.push(req.url());});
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
