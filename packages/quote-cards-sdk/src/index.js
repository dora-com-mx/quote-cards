export const VERSION = '0.1.0-alpha.7';

const mounts = new WeakMap();
const interactiveSelector = [
  'button', 'a[href]', 'input', 'select', 'textarea', 'summary', 'label',
  '[role="button"]', '[role="link"]', '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]'
].join(',');
const allowedThemes = new Set(['default', 'high-contrast']);
const statusCopy = Object.freeze({
  covered: 'Cubierta',
  not_covered: 'No cubierta',
  unknown: 'No informado por aseguradora',
  not_comparable: 'No comparable'
});

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined && value !== null) node.textContent = String(value);
  return node;
}
function button(className, label, testId) {
  const node = element('button', className, label);
  node.type = 'button';
  if (testId) node.dataset.testid = testId;
  return node;
}
function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
function validCount(value) {
  const number = validNumber(value);
  return number !== null && Number.isInteger(number) ? number : null;
}
const allowedCurrencies = new Set(['MXN', 'USD']);
const allowedFrequencies = new Set(['annual', 'monthly']);
function supportedCurrency(value) {
  const currency = value === null || value === undefined ? 'MXN' : value;
  if (!allowedCurrencies.has(currency)) throw new TypeError(`Unsupported currency: ${String(value)}`);
  return currency;
}
function supportedFrequency(value, path) {
  const frequency = value === null || value === undefined ? 'annual' : value;
  if (!allowedFrequencies.has(frequency)) {
    throw new TypeError(`Unsupported payment frequency at ${path}: ${String(value)}`);
  }
  return frequency;
}
function money(value, currency = 'MXN', currencyDisplay = 'symbol') {
  const number = validNumber(value);
  if (number === null) return 'No informado';
  return new Intl.NumberFormat('es-MX', {style: 'currency', currency: supportedCurrency(currency), currencyDisplay, maximumFractionDigits: 2}).format(number);
}
function compactMoney(value, currency = 'MXN', currencyDisplay = 'symbol') {
  const number = validNumber(value);
  if (number === null) return 'No informado';
  const format = (amount, maximumFractionDigits, suffix) => {
    const formatted = new Intl.NumberFormat('es-MX', {
      style: 'currency', currency: supportedCurrency(currency), currencyDisplay,
      minimumFractionDigits: 0, maximumFractionDigits
    }).format(amount);
    return `${formatted} ${suffix}`;
  };
  if (number >= 1_000_000) return format(number / 1_000_000, 2, 'M');
  if (number >= 1_000) return format(number / 1_000, 1, 'mil');
  return money(number, currency, currencyDisplay);
}
function offerId(offer) { return typeof offer?.id === 'string' ? offer.id : ''; }
function coverageStatus(coverage) {
  const value = coverage?.conditions?.status;
  return Object.hasOwn(statusCopy, value) ? value : 'unknown';
}
function coverageValue(coverage) {
  const status = coverageStatus(coverage);
  if (status !== 'covered') return statusCopy[status];
  const conditions = coverage?.conditions || {};
  const limit = validNumber(conditions.limit_in_mxn);
  if (limit !== null) return `${compactMoney(limit, 'MXN', 'code')} · Límite`;
  if (conditions.limit_in_mxn != null) return 'No informado';
  const deductible = validNumber(conditions.deductible_percentage);
  if (deductible !== null) return `${deductible}% · Deducible`;
  if (conditions.deductible_percentage != null) return 'No informado';
  return statusCopy.covered;
}
function hasSelection(win) {
  const selection = win.getSelection?.();
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim());
}
function isInteractive(target, card) {
  const match = target?.closest?.(interactiveSelector);
  return Boolean(match && match !== card && card.contains(match));
}
function cloneSet(values) { return new Set(Array.isArray(values) ? values.filter(x => typeof x === 'string') : []); }
function hasAnnualQuote(offer) {
  return Boolean(offer?.annual_quote) || Boolean(offer && Object.hasOwn(offer, 'annual_price'));
}
function activeQuote(offer, frequency) {
  if (frequency === 'monthly' && offer?.monthly_quote) return {frequency, quote: offer.monthly_quote};
  if (frequency === 'annual' && hasAnnualQuote(offer)) return {frequency, quote: offer.annual_quote || {total: offer.annual_price}};
  if (offer?.monthly_quote) return {frequency: 'monthly', quote: offer.monthly_quote};
  if (hasAnnualQuote(offer)) return {frequency: 'annual', quote: offer.annual_quote || {total: offer.annual_price}};
  return {frequency, quote: {}};
}
function paymentEntries(quote, frequency) {
  if (Array.isArray(quote?.payments)) {
    return quote.payments.map((payment, index) => ({
      label: typeof payment?.label === 'string' && payment.label ? payment.label : `Pago ${index + 1}`,
      amount: payment?.amount
    }));
  }
  if (frequency !== 'monthly') return [];
  return [
    {label: 'Primer pago', amount: quote?.first_payment},
    {label: validCount(quote?.subsequent_payments) === null ? 'Pagos posteriores (cantidad no informada)' : `${quote.subsequent_payments} pagos posteriores`, amount: quote?.subsequent_payment},
    {label: 'Total', amount: quote?.total}
  ];
}
function createPaymentSchedule(quote, frequency, currency, extraClass = '') {
  const entries = paymentEntries(quote, frequency);
  if (!entries.length) return null;
  const schedule = element('dl', `quote-card-payment-schedule ${extraClass}`.trim());
  schedule.dataset.testid = 'payment-schedule';
  for (const entry of entries) {
    const row = element('div', 'quote-card-payment-row');
    row.append(element('dt', '', entry.label), element('dd', '', money(entry.amount, currency)));
    schedule.append(row);
  }
  return schedule;
}
function taxCopy(offer) {
  if (offer?.tax_included === true) return 'impuestos incluidos';
  if (offer?.tax_included === false) return 'impuestos no incluidos';
  return 'impuestos no informados';
}
function invoke(callback, payload) {
  if (typeof callback !== 'function') return;
  callback(payload);
}
function conditionFacts(coverage) {
  const conditions = coverage?.conditions || {};
  const facts = [];
  const limit = validNumber(conditions.limit_in_mxn);
  const deductible = validNumber(conditions.deductible_percentage);
  if (limit !== null) facts.push(`Límite: ${money(limit, 'MXN', 'code')}`);
  else if (conditions.limit_in_mxn != null) facts.push('Límite: No informado');
  if (deductible !== null) facts.push(`Deducible: ${deductible}%`);
  else if (conditions.deductible_percentage != null) facts.push('Deducible: No informado');
  if (conditions.payout_type) facts.push(`Tipo de indemnización: ${conditions.payout_type}`);
  const conditionList = Array.isArray(conditions.conditions) ? conditions.conditions : [];
  const exclusionList = Array.isArray(conditions.exclusions) ? conditions.exclusions : [];
  conditionList.forEach(value => facts.push(`Condición: ${String(value)}`));
  exclusionList.forEach(value => facts.push(`Exclusión: ${String(value)}`));
  return facts;
}

function createFrequencyControl(instance, offer, frequency) {
  const available = [];
  if (offer.monthly_quote) available.push(['monthly', 'Mensual']);
  if (hasAnnualQuote(offer)) available.push(['annual', 'Anual']);
  if (available.length <= 1) {
    const label = available[0]?.[1] || (frequency === 'monthly' ? 'Mensual' : 'Anual');
    const only = element('p', 'quote-card-frequency-static', `Sólo ${label.toLocaleLowerCase('es-MX')}`);
    only.dataset.testid = 'offer-frequency-static';
    return only;
  }
  const group = element('div', 'quote-card-frequency');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', `Forma de pago para ${offer.carrier || 'la oferta'}`);
  for (const [value, label] of available) {
    const control = button('quote-card-frequency-tab', label, `offer-frequency-${value}`);
    control.setAttribute('aria-pressed', String(frequency === value));
    control.addEventListener('click', event => {
      event.stopPropagation();
      instance.state.frequencies.set(offer.id, value);
      invoke(instance.options.onFrequency, {offer, frequency: value});
      instance.render({focus: `[data-offer-id="${CSS.escape(offer.id)}"] [data-testid="offer-frequency-${value}"]`});
    });
    group.append(control);
  }
  return group;
}

function createPrice(instance, offer) {
  const active = activeQuote(offer, instance.state.frequencies.get(offer.id));
  const block = element('section', 'quote-card-price');
  block.dataset.frequency = active.frequency;
  const copy = element('div', 'quote-card-price-copy');
  if (active.frequency === 'monthly') {
    const total = validNumber(active.quote.total);
    const subsequent = validCount(active.quote.subsequent_payments);
    const average = total !== null && subsequent !== null ? total / (subsequent + 1) : null;
    copy.append(
      element('strong', 'quote-card-price-value', money(average ?? active.quote.headline_price, offer.currency)),
      element('span', 'quote-card-price-meta', `${offer.currency || 'MXN'} · ${average === null ? 'primer pago mensual' : 'promedio mensual'} · ${taxCopy(offer)}`)
    );
  } else {
    copy.append(
      element('strong', 'quote-card-price-value', money(active.quote.total ?? offer.annual_price, offer.currency)),
      element('span', 'quote-card-price-meta', `${offer.currency || 'MXN'} · total anual · ${taxCopy(offer)}`)
    );
  }
  block.append(copy, createFrequencyControl(instance, offer, active.frequency));
  const schedule = createPaymentSchedule(active.quote, active.frequency, offer.currency);
  if (schedule) block.append(schedule);
  return block;
}

function createCoverageSummary(instance, offer) {
  const section = element('section', 'quote-card-coverages');
  section.setAttribute('aria-label', 'Resumen de coberturas');
  const list = element('dl', 'quote-card-coverage-list');
  const coverages = Array.isArray(offer.coverage_details) ? offer.coverage_details : [];
  coverages.slice(0, 5).forEach((coverage, index) => {
    const row = element('div', `quote-card-coverage status-${coverageStatus(coverage)}`);
    row.dataset.sourceStatus = coverageStatus(coverage);
    const term = element('dt', '', coverage.label || coverage.key || 'Cobertura');
    const help = button('quote-card-help', '?');
    help.setAttribute('aria-label', `Ayuda sobre ${coverage.label || coverage.key || 'cobertura'}`);
    help.setAttribute('aria-expanded', 'false');
    const note = element('span', 'quote-card-help-note', conditionFacts(coverage).join('. ') || statusCopy[coverageStatus(coverage)]);
    note.id = `${instance.id}-help-${offer.id}-${index}`;
    note.hidden = true;
    help.setAttribute('aria-controls', note.id);
    help.addEventListener('click', event => {
      event.stopPropagation();
      const open = note.hidden;
      note.hidden = !open;
      help.setAttribute('aria-expanded', String(open));
    });
    term.append(help, note);
    const result = element('dd', '', coverageValue(coverage));
    result.setAttribute('aria-label', `${coverage.label || coverage.key}: ${coverageValue(coverage)}`);
    row.append(term, result);
    list.append(row);
  });
  section.append(list);
  return section;
}

function createCard(instance, offer) {
  const card = element('article', 'quote-card offer-card');
  card.dataset.testid = 'offer-card';
  card.dataset.offerId = offer.id;
  card.tabIndex = 0;
  card.setAttribute('aria-label', `${offer.carrier || 'Aseguradora'}, ${offer.product || 'producto'}. Abrir detalles`);
  const summary = element('div', 'quote-card-summary');
  const head = element('header', 'quote-card-head');
  const identity = element('div', 'quote-card-identity');
  identity.append(element('strong', 'quote-card-carrier', offer.carrier || 'Aseguradora'), element('span', 'quote-card-product', offer.product || 'Producto'));
  const iconActions = element('div', 'quote-card-icon-actions');
  const share = button('quote-card-icon-action', 'Compartir', 'share-offer');
  share.setAttribute('aria-label', `Compartir ${offer.carrier || 'oferta'}`);
  share.addEventListener('click', event => { event.stopPropagation(); invoke(instance.options.onShare, {offer}); });
  const save = button('quote-card-icon-action', 'Guardar', 'save-offer');
  const saved = instance.state.saved.has(offer.id);
  save.setAttribute('aria-pressed', String(saved));
  save.setAttribute('aria-label', `${saved ? 'Quitar de guardados' : 'Guardar'} ${offer.carrier || 'oferta'}`);
  save.addEventListener('click', event => {
    event.stopPropagation();
    const pressed = !instance.state.saved.has(offer.id);
    if (pressed) instance.state.saved.add(offer.id); else instance.state.saved.delete(offer.id);
    invoke(instance.options.onSave, {offer, pressed});
    instance.render({focus: `[data-offer-id="${CSS.escape(offer.id)}"] [data-testid="save-offer"]`});
  });
  iconActions.append(share, save);
  head.append(identity, iconActions, createPrice(instance, offer));
  summary.append(head, createCoverageSummary(instance, offer));
  const details = button('quote-card-details-trigger', 'Coberturas, exclusiones y precio', 'quote-details-trigger');
  details.setAttribute('aria-haspopup', 'dialog');
  details.addEventListener('click', event => { event.stopPropagation(); instance.openDetails(offer, details, 'explicit'); });
  summary.append(details);
  const footer = element('footer', 'quote-card-actions offer-actions');
  const compared = instance.state.compared.has(offer.id);
  const compare = button(`quote-card-action quote-card-compare${compared ? ' is-selected' : ''}`, compared ? '✓ Quitar' : 'Comparar', 'shortlist-toggle');
  compare.setAttribute('aria-pressed', String(compared));
  compare.addEventListener('click', event => {
    event.stopPropagation();
    const pressed = !instance.state.compared.has(offer.id);
    if (pressed) instance.state.compared.add(offer.id); else instance.state.compared.delete(offer.id);
    invoke(instance.options.onCompare, {offer, pressed});
    instance.render({focus: `[data-offer-id="${CSS.escape(offer.id)}"] [data-testid="shortlist-toggle"]`});
  });
  const choose = button('quote-card-action quote-card-primary', 'Elegir', 'issue-button');
  choose.setAttribute('aria-haspopup', 'dialog');
  choose.addEventListener('click', event => { event.stopPropagation(); instance.openDetails(offer, choose, 'primary'); });
  footer.append(compare, choose);
  card.append(summary, footer);
  card.addEventListener('click', event => {
    if (isInteractive(event.target, card) || hasSelection(instance.window)) return;
    instance.openDetails(offer, card, 'surface');
  });
  card.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target === card) {
      event.preventDefault();
      instance.openDetails(offer, card, 'surface');
    }
  });
  return card;
}

function allCoverageDefinitions(offers) {
  const map = new Map();
  for (const offer of offers) for (const coverage of offer.coverage_details || []) {
    if (!map.has(coverage.key)) map.set(coverage.key, coverage.label || coverage.key);
  }
  return map;
}
function comparisonTable(offers, selectedId, frequencies, className = '', comparisonFrequency = null) {
  const table = element('table', `quote-card-compare-table compare-table coverage-result-matrix ${className}`.trim());
  table.dataset.offerCount = String(offers.length);
  table.append(element('caption', 'quote-card-sr-only', 'Comparación de coberturas y precios'));
  const colgroup = document.createElement('colgroup');
  colgroup.append(element('col', 'compare-label-col'));
  offers.forEach(() => colgroup.append(element('col', 'compare-offer-col')));
  table.append(colgroup);
  const headRow = table.createTHead().insertRow();
  const labelHead = element('th', 'row-label compare-concept-head', 'Cobertura'); labelHead.scope = 'col'; headRow.append(labelHead);
  for (const offer of offers) {
    const requestedFrequency = comparisonFrequency || frequencies?.get(offer.id) || 'annual';
    const active = activeQuote(offer, requestedFrequency);
    const cell = element('th', `identity-cell compare-offer-head product-compare-head${offer.id === selectedId ? ' is-selected-product' : ''}`);
    cell.scope = 'col'; cell.dataset.offerId = offer.id;
    cell.dataset.frequency = active.frequency;
    if (offer.id === selectedId) cell.dataset.selectedProduct = 'true';
    const frequencyLabel = active.frequency === 'monthly' ? 'Mensual' : 'Anual';
    const requestedLabel = requestedFrequency === 'monthly' ? 'mensual' : 'anual';
    const frequencyCopy = active.frequency === requestedFrequency ? frequencyLabel : `${frequencyLabel} · ${requestedLabel} no disponible`;
    const name = !selectedId && offer.product ? `${offer.carrier || 'Aseguradora'} · ${offer.product}` : offer.product || offer.carrier;
    cell.append(
      element('span', 'compare-carrier product-compare-name', name),
      element('span', 'compare-frequency-label', frequencyCopy),
      element('strong', 'compare-header-price', money(active.quote.total ?? active.quote.headline_price, offer.currency))
    );
    if (offer.id === selectedId) cell.append(element('span', 'selected-product-badge', 'Seleccionado'));
    headRow.append(cell);
  }
  const body = table.createTBody();
  for (const [key, label] of allCoverageDefinitions(offers)) {
    const row = body.insertRow(); row.dataset.coverageKey = key;
    const heading = element('th', 'row-label', label); heading.scope = 'row'; row.append(heading);
    for (const offer of offers) {
      const coverage = (offer.coverage_details || []).find(item => item.key === key);
      const status = coverageStatus(coverage);
      const cell = element('td', `compare-value-cell status-${status}${offer.id === selectedId ? ' is-selected-product' : ''}`, coverageValue(coverage));
      cell.dataset.sourceStatus = status;
      if (offer.id === selectedId) cell.dataset.selectedProduct = 'true';
      cell.setAttribute('aria-label', `${offer.product || offer.carrier}, ${label}: ${coverageValue(coverage)}`);
      row.append(cell);
    }
  }
  return table;
}
function legend(extraClass = '') {
  const node = element('div', `quote-card-coverage-legend ${extraClass}`.trim());
  node.setAttribute('aria-label', 'Leyenda de coberturas');
  for (const [symbol, value] of [['✓','Cubierta'], ['—','No cubierta'], ['?','No informado por aseguradora'], ['≠','No comparable']]) {
    const item = element('span'); item.append(element('strong', '', symbol), document.createTextNode(` ${value}`)); node.append(item);
  }
  return node;
}
function setSynchronizedWidths(source, clone) {
  const sourceCells = [...source.querySelectorAll('thead th')];
  const cloneCells = [...clone.querySelectorAll('thead th')];
  const cloneColumns = [...clone.querySelectorAll('colgroup col')];
  sourceCells.forEach((cell, index) => {
    const width = cell.getBoundingClientRect().width;
    if (width > 0 && cloneCells[index]) {
      cloneCells[index].style.width = `${width}px`;
      cloneCells[index].style.minWidth = `${width}px`;
      cloneCells[index].style.maxWidth = `${width}px`;
      if (cloneColumns[index]) cloneColumns[index].style.width = `${width}px`;
    }
  });
  const width = source.getBoundingClientRect().width;
  if (width > 0) clone.style.width = `${width}px`;
}

function createDetailsDialog(instance, offer, trigger, source) {
  const dialog = element('dialog', 'quote-card-dialog quote-details-dialog');
  dialog.dataset.dialogKind = 'quote-details';
  const flow = element('div', 'quote-card-dialog-flow quote-details-flow');
  const head = element('header', 'quote-card-dialog-head');
  const title = element('h2', '', `${offer.carrier || 'Aseguradora'} · ${offer.product || 'Producto'}`);
  title.id = `${instance.id}-dialog-title-${++instance.dialogSequence}`;
  dialog.setAttribute('aria-labelledby', title.id);
  const close = button('quote-card-close', '×', 'quote-details-close');
  close.setAttribute('aria-label', 'Cerrar detalle de la cotización');
  head.append(title, close); flow.append(head);
  const coverageSection = element('section', 'quote-card-detail-section quote-card-detail-coverages');
  coverageSection.append(element('h3', '', 'Todas las coberturas'));
  const detailLegend = legend(); coverageSection.append(detailLegend);
  const siblings = instance.siblingsFor(offer);
  const active = activeQuote(offer, instance.state.frequencies.get(offer.id) || 'annual');
  const scroller = element('div', 'product-comparison-scroll');
  scroller.dataset.testid = 'product-comparison-scroll'; scroller.tabIndex = 0; scroller.setAttribute('role', 'region'); scroller.setAttribute('aria-label', `Comparación de productos de ${offer.carrier || 'la aseguradora'}`);
  const table = comparisonTable(siblings, offer.id, instance.state.frequencies, 'product-comparison-table', active.frequency);
  scroller.append(table);
  const visual = element('div', 'product-comparison-sticky-head');
  visual.dataset.testid = 'product-comparison-sticky-head'; visual.setAttribute('aria-hidden', 'true'); visual.hidden = true;
  const visualScroller = element('div', 'product-comparison-sticky-head-scroll');
  const stickyTable = table.cloneNode(false); stickyTable.classList.add('product-comparison-sticky-table');
  stickyTable.append(table.querySelector('colgroup').cloneNode(true), table.tHead.cloneNode(true));
  visualScroller.append(stickyTable); visual.append(visualScroller);
  coverageSection.append(visual, scroller);
  const exclusions = element('section', 'quote-card-detail-section');
  exclusions.append(element('h3', '', 'Exclusiones'));
  const exclusionList = element('ul');
  const exclusionsData = Array.isArray(offer.exclusions) && offer.exclusions.length ? offer.exclusions : ['Exclusiones no informadas.'];
  exclusionsData.forEach(value => exclusionList.append(element('li', '', value))); exclusions.append(exclusionList);
  const facts = element('section', 'quote-card-detail-section'); facts.append(element('h3', '', 'Condiciones y evidencia'));
  for (const coverage of offer.coverage_details || []) {
    const item = element('article', 'quote-card-detail-coverage-fact');
    item.append(element('h4', '', coverage.label || coverage.key), element('p', '', statusCopy[coverageStatus(coverage)]));
    const list = conditionFacts(coverage);
    if (list.length) { const ul = element('ul'); list.forEach(value => ul.append(element('li', '', value))); item.append(ul); }
    facts.append(item);
  }
  const price = element('section', 'quote-card-detail-section'); price.append(element('h3', '', 'Detalle del precio'));
  const selectedFrequency = active.frequency;
  const quote = active.quote;
  const grid = element('dl', 'quote-card-price-grid');
  const breakdown = offer.premium_breakdown?.[selectedFrequency] || {};
  for (const [key, label] of [['net','Prima neta'],['rights','Derechos de póliza'],['taxes','Impuestos'],['surcharges','Recargos'],['discount','Descuento'],['insured_amount','Suma asegurada'],['total','Total']]) {
    const value = breakdown[key] ?? (key === 'total' ? quote.total : null);
    if (value == null) continue;
    const row = element('div'); row.append(element('dt', '', label), element('dd', '', money(value, offer.currency))); grid.append(row);
  }
  price.append(grid);
  const detailSchedule = createPaymentSchedule(quote, selectedFrequency, offer.currency, 'quote-card-detail-payment-schedule');
  if (detailSchedule) price.append(detailSchedule);
  const continueButton = button('quote-card-continue', 'Continuar con esta oferta', 'continue-button');
  continueButton.addEventListener('click', event => { event.stopPropagation(); invoke(instance.options.onContinue, {offer, frequency: selectedFrequency}); });
  price.append(continueButton);
  flow.append(coverageSection, exclusions, facts, price); dialog.append(flow);
  let resizeObserver = null;
  let frame = 0;
  const syncScroll = () => { visualScroller.scrollLeft = scroller.scrollLeft; };
  const updateVisibility = () => {
    frame = 0;
    const headerHeight = head.getBoundingClientRect().height;
    visual.style.top = `${headerHeight}px`;
    const headRect = table.tHead.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    const gate = head.getBoundingClientRect().bottom;
    visual.hidden = !(headRect.top <= gate + 1 && tableRect.bottom > gate + headRect.height);
    setSynchronizedWidths(table, stickyTable);
    syncScroll();
  };
  const schedule = () => { if (!frame) frame = instance.window.setTimeout(updateVisibility, 0); };
  scroller.addEventListener('scroll', syncScroll, {passive:true});
  flow.addEventListener('scroll', schedule, {passive:true});
  instance.window.addEventListener('resize', schedule);
  if (typeof instance.window.ResizeObserver === 'function') {
    resizeObserver = new instance.window.ResizeObserver(schedule); resizeObserver.observe(head); resizeObserver.observe(flow); resizeObserver.observe(scroller); resizeObserver.observe(table);
  }
  const cleanup = () => {
    if (frame) instance.window.clearTimeout(frame);
    resizeObserver?.disconnect(); scroller.removeEventListener('scroll', syncScroll); flow.removeEventListener('scroll', schedule); instance.window.removeEventListener('resize', schedule);
  };
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (dialog.open) dialog.close();
    cleanup();
    instance.dialogCleanups.delete(finish);
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({preventScroll:true});
  };
  instance.dialogCleanups.add(finish);
  close.addEventListener('click', finish);
  dialog.addEventListener('close', finish, {once:true});
  dialog.addEventListener('cancel', () => {});
  instance.root.append(dialog);
  invoke(instance.options.onDetails, {offer, source});
  dialog.showModal();
  setSynchronizedWidths(table, stickyTable);
  schedule();
  close.focus({preventScroll:true});
  return dialog;
}

function createComparison(instance, selected) {
  const section = element('section', 'quote-card-comparison');
  const heading = element('div', 'quote-card-comparison-heading');
  heading.append(element('h2', '', 'Comparación de ofertas'), legend('comparison-coverage-legend'));
  section.append(heading);
  const scroller = element('div', 'quote-card-cross-comparison-scroll'); scroller.tabIndex = 0;
  scroller.append(comparisonTable(selected, '', instance.state.frequencies, 'cross-offer-comparison-table'));
  section.append(scroller);
  return section;
}

let sequence = 0;
function createInstance(container, initialOptions) {
  const instance = {
    id: `dora-quote-cards-${++sequence}`,
    container,
    window: container.ownerDocument.defaultView,
    root: element('div', 'dora-quote-cards'),
    options: {},
    destroyed: false,
    state: {saved:new Set(), compared:new Set(), frequencies:new Map()},
    dialogCleanups: new Set(),
    dialogSequence: 0,
    siblingsFor(offer) {
      const supplied = this.options.siblingsByOfferId?.[offer.id];
      const list = Array.isArray(supplied) ? supplied : [offer];
      const sameCarrier = list.filter(item => offerId(item) && item.carrier === offer.carrier);
      if (!sameCarrier.some(item => item.id === offer.id)) sameCarrier.unshift(offer);
      return sameCarrier.length ? sameCarrier : [offer];
    },
    openDetails(offer, trigger, source) { if (!this.destroyed) createDetailsDialog(this, offer, trigger, source); },
    render({focus} = {}) {
      if (this.destroyed) return;
      for (const cleanup of [...this.dialogCleanups]) cleanup();
      const fragment = document.createDocumentFragment();
      const selected = this.options.offers.filter(offer => this.state.compared.has(offer.id));
      if (selected.length >= 2) fragment.append(createComparison(this, selected));
      const grid = element('div', 'quote-card-grid');
      this.options.offers.forEach(offer => grid.append(createCard(this, offer)));
      fragment.append(grid);
      this.root.replaceChildren(fragment);
      if (focus) this.root.querySelector(focus)?.focus({preventScroll:true});
    }
  };
  instance.root.dataset.theme = allowedThemes.has(initialOptions?.theme) ? initialOptions.theme : 'default';
  return instance;
}

function validateOfferInput(offer) {
  supportedCurrency(offer?.currency);
  if (offer?.coverage_details != null && !Array.isArray(offer.coverage_details)) {
    throw new TypeError('offer.coverage_details must be an array');
  }
  for (const coverage of offer?.coverage_details || []) {
    if (!coverage || typeof coverage !== 'object') throw new TypeError('Every coverage detail must be an object');
  }
}
function validateFrequencyMap(value) {
  if (value === null || value === undefined) return [];
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('options.frequencyByOfferId must be an object');
  }
  return Object.entries(value).map(([id, frequency]) => [
    id,
    supportedFrequency(frequency, `options.frequencyByOfferId[${id}]`)
  ]);
}

function prepareInstance(container, current, next, first = false) {
  if (!next || !Array.isArray(next.offers)) throw new TypeError('options.offers must be an array');
  const ids = new Set();
  for (const offer of next.offers) {
    const id = offerId(offer);
    if (!id || ids.has(id)) throw new TypeError('Every offer requires a unique non-empty id');
    ids.add(id);
  }
  const candidate = createInstance(container, next);
  candidate.options = {...(current?.options || {}), ...next, offers:[...next.offers]};
  candidate.options.defaultFrequency = supportedFrequency(next.defaultFrequency, 'options.defaultFrequency');
  const frequencyEntries = validateFrequencyMap(candidate.options.frequencyByOfferId);
  candidate.dialogSequence = current?.dialogSequence || 0;
  candidate.state = current ? {
    saved: new Set(current.state.saved),
    compared: new Set(current.state.compared),
    frequencies: new Map(current.state.frequencies)
  } : {saved:new Set(), compared:new Set(), frequencies:new Map()};
  const suppliedOffers = [
    ...candidate.options.offers,
    ...Object.values(candidate.options.siblingsByOfferId || {}).flatMap(value => Array.isArray(value) ? value : [])
  ];
  suppliedOffers.forEach(validateOfferInput);
  candidate.root.dataset.theme = allowedThemes.has(candidate.options.theme) ? candidate.options.theme : 'default';
  if (first || Object.hasOwn(next, 'savedOfferIds')) candidate.state.saved = cloneSet(next.savedOfferIds);
  if (first || Object.hasOwn(next, 'comparedOfferIds')) candidate.state.compared = cloneSet(next.comparedOfferIds);
  candidate.state.saved = new Set([...candidate.state.saved].filter(id => ids.has(id)));
  candidate.state.compared = new Set([...candidate.state.compared].filter(id => ids.has(id)));
  candidate.state.frequencies = new Map([...candidate.state.frequencies].filter(([id]) => ids.has(id)));
  if (Object.hasOwn(next, 'frequencyByOfferId') && next.frequencyByOfferId != null) {
    for (const [id, value] of frequencyEntries) if (ids.has(id)) candidate.state.frequencies.set(id, value);
  }
  try {
    for (const offer of candidate.options.offers) {
      const requested = candidate.state.frequencies.get(offer.id) ?? candidate.options.defaultFrequency;
      candidate.state.frequencies.set(offer.id, activeQuote(offer, requested).frequency);
    }
    candidate.render();
  } catch (error) {
    candidate.destroyed = true;
    throw new TypeError(`Invalid quote card options: ${error instanceof Error ? error.message : String(error)}`);
  }
  return candidate;
}

function commitInstance(current, candidate, container) {
  if (!current) {
    container.replaceChildren(candidate.root);
    return candidate;
  }
  for (const cleanup of [...current.dialogCleanups]) cleanup();
  current.destroyed = true;
  const root = current.root;
  root.dataset.theme = candidate.root.dataset.theme;
  root.replaceChildren(...candidate.root.childNodes);
  candidate.root = root;
  return candidate;
}

export function mountQuoteCards(container, options = {}) {
  const ElementConstructor = container?.ownerDocument?.defaultView?.Element;
  if (!ElementConstructor || !(container instanceof ElementConstructor)) throw new TypeError('mountQuoteCards requires a DOM Element container');
  if (mounts.has(container)) throw new Error('Quote cards are already mounted in this container');
  let instance = commitInstance(null, prepareInstance(container, null, options, true), container);
  const handle = {
    update(nextOptions) {
      if (instance.destroyed) return;
      instance = commitInstance(instance, prepareInstance(container, instance, nextOptions), container);
    },
    getState() {
      return Object.freeze({
        savedOfferIds: Object.freeze([...instance.state.saved]),
        comparedOfferIds: Object.freeze([...instance.state.compared]),
        frequencyByOfferId: Object.freeze(Object.fromEntries(instance.state.frequencies))
      });
    },
    destroy() {
      if (instance.destroyed) return;
      instance.destroyed = true;
      for (const cleanup of [...instance.dialogCleanups]) cleanup();
      instance.root.remove();
      mounts.delete(container);
    }
  };
  mounts.set(container, handle);
  return handle;
}
