import {mountQuoteCards} from '../index.js';

function sample(id, product, total, monthlyPayment) {
  return {id, carrier:'Aseguradora de ejemplo', product, currency:'MXN',
    annual_quote:{total}, monthly_quote:{headline_price:monthlyPayment, first_payment:monthlyPayment,
      subsequent_payment:monthlyPayment, subsequent_payments:11, total:12*monthlyPayment,
      payments:[{label:'Cada uno de 12 pagos',amount:monthlyPayment}]},
    coverage_details:[{key:'auxilio',label:'Asistencia',conditions:{status:'covered',limit_in_mxn:total}}]};
}
const offers = [sample('demo-a','Paquete A',1200,115), sample('demo-b','Paquete B',2400,225)];
const report = message => { document.querySelector('#status').textContent = message; };
mountQuoteCards(document.querySelector('#quotes'), {
  offers, siblingsByOfferId:{'demo-a':[offers[1]],'demo-b':[offers[0]]},
  onSave:({offer,pressed})=>report(`${offer.product}: ${pressed?'guardado':'no guardado'} en esta vista.`),
  onCompare:({offer,pressed})=>report(`${offer.product}: ${pressed?'incluido':'retirado'} en comparación.`),
  onShare:({offer})=>report(`Compartir ${offer.product}: demostración local.`),
  onFrequency:({offer,frequency})=>report(`${offer.product}: ${frequency==='monthly'?'mensual':'anual'}.`),
  onDetails:({offer})=>report(`Detalles de ${offer.product}.`),
  onContinue:({offer,frequency})=>report(`Continuar con ${offer.product} (${frequency==='monthly'?'mensual':'anual'}): sin contratación.`)
});
