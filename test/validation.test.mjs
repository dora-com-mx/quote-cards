import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOffers} from '../packages/quote-cards-sdk/dist/index.js';
const offer = {id:'private-id', carrier:'Example', product:'Amplia'};
test('partial offers and zero prices remain valid', () => {
  assert.deepEqual(validateOffers([Object.freeze({...offer, currency:null, monthly_quote:null, annual_price:0})]), []);
  assert.deepEqual(validateOffers([]), []);
});
test('fixed diagnostics locate inputs without quoting customer values', () => {
  const issues = validateOffers([offer, {...offer, carrier:' ', product:null, currency:'private-token', annual_quote:{total:-1}, monthly_quote:{total:0,payments:[{amount:Infinity}]}}]);
  assert.deepEqual(issues.map(({path,code})=>[path,code]), [
    ['offers[1].id','duplicate'], ['offers[1].carrier','invalid'], ['offers[1].product','missing'],
    ['offers[1].currency','unsupported'], ['offers[1].annual_quote.total','invalid'],
    ['offers[1].monthly_quote.payments[0].amount','invalid']]);
  assert.ok(issues.every(issue=>typeof issue.message==='string' && issue.message.length));
  assert.ok(!JSON.stringify(issues).includes('private'));
});
test('non-arrays, sparse rows and malformed prices are diagnosable', () => {
  assert.equal(validateOffers(null)[0].path,'offers');
  assert.deepEqual(validateOffers([, {annual_quote:{}, monthly_quote:42}]).map(i=>i.path),
    ['offers[0]', 'offers[1].id','offers[1].carrier','offers[1].product','offers[1].annual_quote.total','offers[1].monthly_quote']);
});

test('invalid optional price shapes identify the actual field', () => {
  const bad = {...offer, annual_price:NaN, annual_quote:{total:0,payments:42}, monthly_quote:{total:0,
    headline_price:'100',first_payment:-1,subsequent_payment:Infinity,subsequent_payments:1.5,payments:[null]}};
  assert.deepEqual(validateOffers([bad]).map(issue=>issue.path), [
    'offers[0].annual_price','offers[0].annual_quote.payments','offers[0].monthly_quote.headline_price',
    'offers[0].monthly_quote.first_payment','offers[0].monthly_quote.subsequent_payment',
    'offers[0].monthly_quote.subsequent_payments','offers[0].monthly_quote.payments[0]']);
});
