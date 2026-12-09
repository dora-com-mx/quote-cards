import {mountQuoteCards} from '../index.js';

function sample(id, product, total, monthlyPayment) {
  return {id, carrier:'Aseguradora de ejemplo', product, currency:'MXN',
    annual_quote:{total, payments:[{label:'Pago único',amount:total}]}, monthly_quote:{headline_price:monthlyPayment, first_payment:monthlyPayment,
      subsequent_payment:monthlyPayment, subsequent_payments:11, total:12*monthlyPayment,
      payments:[{label:'Primer pago',amount:monthlyPayment},{label:'11 pagos posteriores',amount:monthlyPayment}]},
    exclusions:['Uso en competencias'],
    coverage_details:[
      ['third_party_liability','Responsabilidad civil',{limit_in_mxn:total*100}],
      ['medical_expenses','Gastos médicos',{limit_in_mxn:50000}],
      ['material_damage_total_loss','Pérdida total',{deductible_percentage:5}],
      ['material_damage_partial_loss','Pérdida parcial',{deductible_percentage:5}],
      ['total_theft','Robo total',{deductible_percentage:10}],
      ['roadside_assistance','Auxilio vial',{}], ['glass','Cristales',{status:id==='demo-a'?'unknown':'not_covered'}],
      ['legal_assistance','Asistencia legal',{}]
    ].map(([key,label,extra])=>({key,label,conditions:{status:'covered',...extra}}))};
}
const offers = [sample('demo-a','Paquete A',1200,115), sample('demo-b','Paquete B',2400,225)];
const report = message => { document.querySelector('#status').textContent = message; };
mountQuoteCards(document.querySelector('#quotes'), {
  offers, siblingsByOfferId:{'demo-a':[offers[1]],'demo-b':[offers[0]]},
  onSave:({offer,pressed})=>report(`${offer.product}: ${pressed?'guardado':'no guardado'} en esta vista.`),
  onCompare:({offer,pressed})=>report(`${offer.product}: ${pressed?'incluido':'retirado'} en comparación.`),
  onShare:({offer})=>report(`Compartir ${offer.product}: demostración local.`),
  onFrequency:({offer,frequency})=>report(`${offer.product}: ${frequency==='monthly'?'mensual':'anual'}.`),
  onDialogOpen:({kind})=>report(kind==='comparison'?'Comparación de finalistas.':'Detalles de la oferta.'),
  onDetails:({offer})=>report(`Detalles de ${offer.product}.`),
  onContinue:({offer,frequency})=>report(`Continuar con ${offer.product} (${frequency==='monthly'?'mensual':'anual'}): sin contratación.`)
});
