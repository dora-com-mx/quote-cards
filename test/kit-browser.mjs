import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const [executablePath,url]=process.argv.slice(2);
const browser=await chromium.launch({executablePath,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
try {
  const page=await browser.newPage();
  await page.goto(url);
  const card=id=>page.locator(`article[data-testid="offer-card"][data-offer-id="${id}"]`);
  const a=card('demo-a');
  const status=page.locator('#status');
  await a.getByTestId('save-offer').click();
  assert.match(await status.innerText(),/guardado/);
  for(const id of ['demo-a','demo-b']){
    await card(id).getByTestId('shortlist-toggle').click();
    assert.match(await status.innerText(),/incluido/);
  }
  await a.getByTestId('offer-frequency-monthly').click();
  assert.match(await status.innerText(),/mensual/);
  assert.equal(await a.locator('.quote-card-price-value').innerText(),'$115.00');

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
  await dialog.getByTestId('continue-button').click();
  assert.match(await status.innerText(),/\(mensual\): sin contratación/);
} finally {await browser.close();}
