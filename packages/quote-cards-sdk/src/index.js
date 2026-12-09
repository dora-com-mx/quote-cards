export const VERSION = '0.1.0-alpha.8';

const mounts = new WeakMap();
const interactiveSelector = [
  'button', 'a[href]', 'input', 'select', 'textarea', 'summary', 'label',
  '[role="button"]', '[role="link"]', '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]'
].join(',');
const allowedThemes = new Set(['default', 'high-contrast']);
const statusCopy = Object.freeze({
  covered: 'Cubierta',
  not_covered: 'No cubierta',
  unknown: 'No cubierta',
  not_comparable: 'No comparable'
});

// Display policy never changes authoritative source status or evidence.
function normalizeCoveragePresentation(value) {
  if (value === undefined) return Object.freeze({unknownIndicator: 'cross'});
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Reflect.ownKeys(value).some(key => key !== 'unknownIndicator')
      || (Object.hasOwn(value, 'unknownIndicator') && !['cross', 'question'].includes(value.unknownIndicator))) {
    throw new TypeError("coveragePresentation must contain only unknownIndicator: 'cross' | 'question'");
  }
  return Object.freeze({unknownIndicator: Object.hasOwn(value, 'unknownIndicator') ? value.unknownIndicator : 'cross'});
}
export function resolveCoveragePresentation(status, configuration) {
  normalizeCoveragePresentation(configuration);
  const sourceStatus = Object.hasOwn(statusCopy, status) ? status : 'unknown';
  // Keep sourceStatus for evidence; only confirmed coverage is positive.
  return Object.freeze({
    sourceStatus, label: statusCopy[sourceStatus],
    indicator: {covered: '✓', not_covered: '×', unknown: '×', not_comparable: '≠'}[sourceStatus],
    tone: sourceStatus === 'not_comparable' ? 'muted' : sourceStatus === 'covered' ? 'success' : 'danger'
  });
}
function statusIndicator(status, policy) {
  const presentation = resolveCoveragePresentation(status, policy);
  const node = element('span', `quote-card-status-indicator quote-card-status-${presentation.tone}`, presentation.indicator);
  node.dataset.sourceStatus = presentation.sourceStatus;
  node.title = presentation.label;
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', presentation.label);
  return node;
}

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
// Keep one exact text amount; fractional digits are visually subordinate only.
function headlineMoney(value, currency) {
  const node = element('strong', 'quote-card-price-value');
  const text = money(value, currency);
  const match = /^(.*)(\.\d{2})$/.exec(text);
  if (match) {
    const integer = match[1];
    const start = integer.search(/[0-9]/);
    if (start > 0) node.append(element('span', 'quote-card-price-currency', integer.slice(0, start)));
    node.append(document.createTextNode(integer.slice(Math.max(0, start))), element('span', 'quote-card-price-cents', match[2]));
  }
  else node.textContent = text;
  return node;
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
// One semantic formatter feeds the separate visual value and qualifier tracks.
function coverageValueNode(coverage, policy, context = {}) {
  const node = element('span', 'quote-card-value');
  const value = coverageValue(coverage);
  const status = coverageStatus(coverage);
  // Only an affirmative, unqualified assistance value means “Incluido”.
  // Numeric limits/deductibles and every non-covered source state stay intact.
  if (context.card && (status === 'unknown' || status === 'not_covered')) {
    const negative = element('span', 'quote-card-value-negative');
    const glyph = element('span', 'quote-card-negative-glyph', '×');
    glyph.setAttribute('aria-hidden', 'true');
    negative.append(glyph, document.createTextNode(' No cubierta'));
    node.append(negative);
    return node;
  }
  if (context.assistance && status === 'covered' && value === statusCopy.covered) {
    node.append(element('span', 'quote-card-value-main', 'Incluido'));
    return node;
  }
  if (status !== 'not_comparable' && (status !== 'covered' || value === statusCopy.covered)) {
    node.append(statusIndicator(status, policy));
    return node;
  }
  const parts = value.split(' · ');
  const main = element('span', 'quote-card-value-main');
  if (parts[0].startsWith('MXN')) {
    if (context.card || context.qualifier === 'Límite') main.textContent = `$${parts[0].slice(4)}`;
    else main.append(element('span', 'quote-card-value-currency', parts[0].slice(0, 4)), document.createTextNode(parts[0].slice(4)));
  } else main.textContent = parts[0];
  node.append(main);
  if (parts.length > 1 && context.qualifier !== parts[1]) node.append(...(context.card ? [] : [element('span', 'quote-card-sr-only', ' · ')]), element('span', 'quote-card-value-qualifier', parts.slice(1).join(' · ')));
  return node;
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
    if (extraClass) {
      row.append(element('dt', '', entry.label), element('dd', '', money(entry.amount, currency)));
      schedule.append(row);
      continue;
    }
    const cell = element('dd', 'quote-card-payment-cell');
    const amount = element('div', 'quote-card-payment-amount');
    amount.append(element('span', 'quote-card-payment-value', money(entry.amount, currency)));
    amount.tabIndex = -1;
    amount.setAttribute('role', 'region');
    amount.setAttribute('aria-label', `Importe: ${entry.label}; desplaza horizontalmente para ver el importe completo`);
    // Generated visual guidance does not alter the definition's exact money text.
    const hint = element('span', 'quote-card-price-scroll-hint quote-card-payment-scroll-hint');
    hint.setAttribute('aria-hidden', 'true');
    hint.hidden = true;
    cell.append(amount, hint);
    row.append(element('dt', '', entry.label), cell);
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

function priceSummary(active, offer) {
  if (active.frequency === 'annual') return {amount: active.quote.total ?? offer.annual_price, label: 'total anual'};
  const total = validNumber(active.quote.total);
  const subsequent = validCount(active.quote.subsequent_payments);
  const average = total !== null && subsequent !== null ? total / (subsequent + 1) : null;
  return {amount: average ?? active.quote.headline_price, label: average === null ? 'primer pago mensual' : 'promedio mensual'};
}

function createPrice(instance, offer) {
  const frequency = instance.state.frequencies.get(offer.id) || instance.options.defaultFrequency || 'annual';
  const active = activeQuote(offer, frequency);
  instance.state.frequencies.set(offer.id, active.frequency);
  const block = element('section', 'quote-card-price');
  block.dataset.frequency = active.frequency;
  const copy = element('div', 'quote-card-price-copy');
  // Keep the exact amount on one readable line, even at doubled root fonts.
  // Native scrolling retains every digit when its intrinsic width exceeds the card.
  copy.tabIndex = -1;
  copy.dataset.amountLabel = `Importe de ${offer.carrier}`;
  const {amount, label} = priceSummary(active, offer);
  copy.append(headlineMoney(amount, offer.currency));
  if (offer.monthly_quote && hasAnnualQuote(offer)) {
    // A non-painted sizing item keeps the line break independent of selection.
    const other = activeQuote(offer, active.frequency === 'monthly' ? 'annual' : 'monthly');
    const reserve = headlineMoney(priceSummary(other, offer).amount, offer.currency);
    reserve.classList.add('quote-card-price-reserve');
    reserve.setAttribute('aria-hidden', 'true');
    copy.append(reserve);
  }
  const meta = element('span', 'quote-card-price-meta', `${offer.currency || 'MXN'} · ${label} · ${taxCopy(offer)}`);
  const hint = element('span', 'quote-card-price-scroll-hint', '↔ Desplaza para ver el importe completo');
  hint.hidden = true;
  block.append(copy, hint, createFrequencyControl(instance, offer, active.frequency), meta);
  const schedule = createPaymentSchedule(active.quote, active.frequency, offer.currency);
  if (schedule && !(active.frequency === 'annual' && active.quote.payments?.length === 1 && active.quote.payments[0].label === 'Pago único' && active.quote.payments[0].amount === active.quote.total)) block.append(schedule);
  return block;
}

function createCoverageSummary(instance, offer) {
  const section = element('section', 'quote-card-coverages');
  section.setAttribute('aria-label', 'Resumen de coberturas');
  const list = element('dl', 'quote-card-coverage-list');
  const coverages = Array.isArray(offer.coverage_details) ? offer.coverage_details : [];
  const primaryKeys = ['third_party_liability', 'medical_expenses', 'material_damage_total_loss', 'material_damage_partial_loss', 'total_theft'];
  const assistanceKeys = ['roadside_assistance', 'glass', 'legal_assistance'];
  const selected = [...primaryKeys, ...assistanceKeys].map(key => coverages.find(item => item.key === key)).filter(Boolean);
  // Preserve consumer-specific summary facts rather than silently dropping them.
  for (const item of coverages.slice(0, 5)) if (!selected.includes(item)) selected.push(item);
  const total = selected.find(item => item.key === 'material_damage_total_loss');
  const partial = selected.find(item => item.key === 'material_damage_partial_loss');
  const sameDamage = total && partial && customerSignature(total) === customerSignature(partial);
  const assistance = element('dl', 'quote-card-assistance');
  selected.filter(item => !(sameDamage && item === partial)).forEach((coverage, index) => {
    const row = element('div', `quote-card-coverage status-${coverageStatus(coverage)}`);
    row.dataset.sourceStatus = coverageStatus(coverage);
    const shortLabel = coverage.key === 'third_party_liability' ? 'RC daños a terceros' : sameDamage && coverage === total ? 'Daños materiales' : coverage.label || coverage.key || 'Cobertura';
    row.dataset.coverageKey = coverage.key;
    const term = element('dt');
    const help = button('quote-card-help', '');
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
    help.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !note.hidden) {
        event.preventDefault(); event.stopPropagation();
        note.hidden = true; help.setAttribute('aria-expanded', 'false');
      }
    });
    term.append(document.createTextNode(shortLabel), help, note);
    const result = element('dd'); result.append(coverageValueNode(coverage, instance.options.coveragePresentation, {card: true, assistance: assistanceKeys.includes(coverage.key)}));
    result.setAttribute('aria-label', `${coverage.label || coverage.key}: ${coverageValue(coverage)}`);
    row.append(term, result);
    (assistanceKeys.includes(coverage.key) ? assistance : list).append(row);
  });
  section.append(list);
  if (assistance.childElementCount) {
    const assistanceSection = element('section', 'quote-card-assistance-section');
    assistanceSection.append(element('h3', '', 'Asistencias'), assistance);
    section.append(assistanceSection);
  }
  return section;
}

// Keep the single disclosure in reading order without rebuilding the card on resize.
function placeFirstDisclosure(card, compact) {
  const assistance = card?.querySelector('.quote-card-assistance-section');
  if (!assistance) return;
  const trigger = card.querySelector('.quote-card-details-trigger');
  const parent = compact ? assistance.parentElement : card.querySelector('.quote-card-summary');
  const before = compact ? assistance : null;
  if (trigger.parentElement === parent && trigger.nextElementSibling === before) return;
  if (parent.isConnected && trigger.isConnected && parent.moveBefore) {
    parent.moveBefore(trigger, before);
  } else {
    const focused = trigger.getRootNode().activeElement === trigger;
    parent.insertBefore(trigger, before);
    if (focused) trigger.focus({preventScroll: true});
  }
}

// Backpack lg icons, @skyscanner/bpk-svgs 20.15.0 (Apache-2.0, see README).
const actionPaths = {
  "share--android": "M17.248 3.002a2.998 2.998 0 1 1-1.542 5.57 1.27 1.27 0 0 0-1.278-.096l-4.113 2.351a1.28 1.28 0 0 0-.567 1.15v.047a1.27 1.27 0 0 0 .567 1.15l4.114 2.35a1.27 1.27 0 0 0 1.277-.096A2.998 2.998 0 1 1 14.25 18v-.024a1.27 1.27 0 0 0-.567-1.149l-4.113-2.35a1.27 1.27 0 0 0-1.277.094 2.998 2.998 0 1 1 0-5.143 1.27 1.27 0 0 0 1.276.096l4.114-2.35a1.28 1.28 0 0 0 .567-1.15V6a3 3 0 0 1 2.998-2.998",
  "heart--outline": "M20.391 4.649a4.77 4.77 0 0 0-6.62-.577l-1.136.959a.98.98 0 0 1-1.27 0l-1.135-.96a4.77 4.77 0 0 0-6.62.578 5.51 5.51 0 0 0-1.39 5.408c.855 3.72 5.28 7.895 8.62 10.537a1.86 1.86 0 0 0 2.32 0c3.34-2.642 7.765-6.816 8.62-10.537a5.52 5.52 0 0 0-1.389-5.408m-.519 4.79-.022.073-.017.073a13.3 13.3 0 0 1-3.475 5.38 40 40 0 0 1-3.75 3.464.95.95 0 0 1-1.216 0 40 40 0 0 1-3.75-3.464 13.3 13.3 0 0 1-3.475-5.38l-.017-.073-.022-.072a3.42 3.42 0 0 1 .88-3.323v-.001a3.26 3.26 0 0 1 1.943-1.05 3.05 3.05 0 0 1 2.074.647l1.704 1.44a1.96 1.96 0 0 0 2.542 0l1.705-1.44a3.04 3.04 0 0 1 2.073-.646 3.24 3.24 0 0 1 1.943 1.05 3.42 3.42 0 0 1 .88 3.323z",
  "heart": "M10.23 4.072a4.77 4.77 0 0 0-6.62.577 5.51 5.51 0 0 0-1.39 5.408c.855 3.72 5.28 7.895 8.62 10.537a1.86 1.86 0 0 0 2.32 0c3.34-2.642 7.765-6.816 8.62-10.537a5.52 5.52 0 0 0-1.389-5.408 4.77 4.77 0 0 0-6.62-.577l-1.126.95a1 1 0 0 1-1.29 0z"
};
function actionIcon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', actionPaths[name]);
  svg.append(path);
  return svg;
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
  // Images are decorative and restricted to this host's non-executable HTTP assets.
  if (typeof offer.logo_url === 'string') {
    const url = new URL(offer.logo_url, instance.window.location.href);
    if (['http:', 'https:'].includes(url.protocol) && url.origin === instance.window.location.origin) {
      const logo = element('img', 'quote-card-logo'); logo.src = url.href; logo.alt = ''; logo.width = 60; logo.height = 32;
      logo.addEventListener('error', () => logo.remove(), {once: true}); identity.append(logo);
    }
  }
  identity.append(element('strong', 'quote-card-carrier', offer.carrier || 'Aseguradora'), element('span', 'quote-card-product quote-card-sr-only', offer.product || 'Producto'));
  const iconActions = element('div', 'quote-card-icon-actions');
  const share = button('quote-card-icon-action', '', 'share-offer');
  share.append(actionIcon('share--android'));
  share.setAttribute('aria-label', `Compartir ${offer.carrier || 'oferta'}`);
  share.addEventListener('click', event => { event.stopPropagation(); invoke(instance.options.onShare, {offer}); });
  const save = button('quote-card-icon-action', '', 'save-offer');
  const saved = instance.state.saved.has(offer.id);
  save.append(actionIcon(saved ? 'heart' : 'heart--outline'));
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
  const compare = button(`quote-card-action quote-card-compare${compared ? ' is-selected' : ''}`, compared ? 'Quitar' : 'Comparar', 'shortlist-toggle');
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
// Shared by SDK matrices and both Explore2 host matrix renderers.
export function createCoverageBadge(status, value, qualifier, label, symbol = false) {
  const p = resolveCoveragePresentation(status);
  const badge = element('span', 'coverage-cell-badge');
  badge.dataset.tone = p.tone;
  badge.dataset.symbol = String(symbol);
  badge.dataset.sourceStatus = p.sourceStatus;
  badge.title = label; badge.setAttribute('role', 'img'); badge.setAttribute('aria-label', label);
  badge.append(element('span', 'coverage-badge-main', value));
  if (qualifier) badge.append(element('span', 'coverage-badge-qualifier', qualifier));
  return badge;
}
function customerSignature(coverage) {
  const status = coverageStatus(coverage);
  if (status === 'unknown' || status === 'not_covered') return 'not_covered';
  const c = coverage?.conditions || {};
  return JSON.stringify([status, c.limit_in_mxn ?? null, c.deductible_percentage ?? null, ...conditionFacts(coverage)]);
}
// Compare only facts presented in the cell, not the evidence accordion.
export function comparisonFact(key, coverage) {
  const status = coverageStatus(coverage);
  const presentation = resolveCoveragePresentation(status);
  const fact = (value, detail, aria, symbol = false) => ({value, detail, aria, symbol, sourceStatus: status, compareKey: aria});
  if (status !== 'covered') return fact(presentation.indicator, '', presentation.label, true);
  const expectsLimit = ['third_party_liability', 'medical_expenses'].includes(key);
  const expectsDeductible = ['material_damage_total_loss', 'material_damage_partial_loss', 'total_theft'].includes(key);
  const limit = validNumber(coverage?.conditions?.limit_in_mxn);
  const deductible = validNumber(coverage?.conditions?.deductible_percentage);
  const parts = [];
  if (limit !== null) parts.push([compactMoney(limit), 'Límite', `límite ${limit} MXN`]);
  if (deductible !== null) parts.push([`${deductible}%`, 'Deducible', `deducible ${deductible}%`]);
  const missing = expectsLimit && limit === null ? 'Límite' : expectsDeductible && deductible === null ? 'Deducible' : null;
  if (missing) parts.push(['Sin dato', missing, `${missing.toLowerCase()} no informado`]);
  if (!parts.length) return fact(presentation.indicator, '', presentation.label, true);
  const [first, second] = parts;
  const detail = second ? `${first[1]} · ${second[0] === 'Sin dato' ? second[2] : second[0] + ' ' + second[1]}` : first[1];
  return fact(first[0], detail, `Cubierta; ${parts.map(p => p[2]).join('; ')}`);
}
function comparisonTable(offers, selectedId, frequencies, className = '', comparisonFrequency = null, policy) {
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
    const name = element('span', 'compare-carrier product-compare-name', selectedId ? offer.product || offer.carrier : offer.carrier || 'Aseguradora');
    const frequency = element('span', 'compare-frequency-label', frequencyCopy);
    if (selectedId) {
      // Generic presentation group; text order and the owning TH stay unchanged.
      const group = element('span', 'product-name-frequency-group');
      group.append(name, frequency); cell.append(group);
    } else cell.append(name, frequency);
    cell.append(element('strong', 'compare-header-price', money(active.quote.total ?? active.quote.headline_price, offer.currency)));
    if (offer.id === selectedId) cell.insertBefore(element('span', 'selected-product-badge', 'Seleccionado'), cell.querySelector('.compare-header-price'));
    headRow.append(cell);
  }
  const body = table.createTBody();
  for (const [key, label] of allCoverageDefinitions(offers)) {
    const row = body.insertRow(); row.dataset.coverageKey = key;
    const facts = offers.map(offer => comparisonFact(key, (offer.coverage_details || []).find(item => item.key === key)));
    row.dataset.different = String(new Set(facts.map(f => f.compareKey)).size > 1);
    const qualifiers = facts.map(f => f.value === 'Sin dato' ? '' : f.detail);
    const qualifier = qualifiers.length && qualifiers.every(value => value === qualifiers[0]) && ['Límite', 'Deducible'].includes(qualifiers[0]) ? qualifiers[0] : null;
    const heading = element('th', 'row-label'); heading.append(element('strong', 'quote-card-row-label', label)); heading.scope = 'row'; row.append(heading);
    if (qualifier) heading.append(element('span', 'quote-card-row-context', qualifier === 'Límite' ? 'Límite (MXN)' : qualifier));
    for (const [i, offer] of offers.entries()) {
      const {sourceStatus: status, value, detail, aria: valueLabel, symbol} = facts[i];
      const cell = element('td', `compare-value-cell status-${status}${offer.id === selectedId ? ' is-selected-product' : ''}`);
      cell.append(createCoverageBadge(status, value, detail === qualifier ? '' : detail, valueLabel, symbol));
      cell.title = valueLabel;
      cell.dataset.sourceStatus = status;
      if (offer.id === selectedId) cell.dataset.selectedProduct = 'true';
      cell.setAttribute('aria-label', `${offer.carrier || 'Aseguradora'}, ${offer.product || 'Producto'}, ${label}: ${valueLabel}`);
      row.append(cell);
    }
  }
  return table;
}
function differencesControl(table) {
  const label = element('label', 'quote-card-differences');
  const input = element('input'); input.type = 'checkbox'; input.checked = true;
  input.dataset.testid = 'differences-toggle';
  const empty = element('p', 'quote-card-no-differences', 'Sin diferencias en las coberturas informadas. Puedes consultar todas las coberturas.');
  const apply = () => {
    const rows = [...table.tBodies[0].rows];
    rows.forEach(row => { row.hidden = input.checked && row.dataset.different !== 'true'; });
    empty.hidden = rows.some(row => !row.hidden);
  };
  input.addEventListener('change', apply); apply();
  label.append(input, document.createTextNode('Solo diferencias'));
  const controls = element('div', 'quote-card-comparison-controls'); controls.append(label, empty);
  return controls;
}
function legend(policy, extraClass = '') {
  const node = element('div', `quote-card-coverage-legend ${extraClass}`.trim());
  node.setAttribute('aria-label', 'Leyenda de coberturas');
  for (const status of ['covered', 'not_covered', 'not_comparable']) {
    const presentation = resolveCoveragePresentation(status, policy);
    const item = element('span', 'quote-card-legend-entry');
    item.title = presentation.label;
    item.setAttribute('aria-label', presentation.label);
    const glyph = statusIndicator(status, policy); glyph.classList.add('coverage-legend-symbol'); glyph.dataset.tone = presentation.tone;
    glyph.dataset.glyph = glyph.textContent;
    glyph.replaceChildren(element('span', 'coverage-legend-ink', glyph.textContent));
    item.append(glyph, document.createTextNode(` ${presentation.label}`)); node.append(item);
  }
  node.append(element('p', 'quote-card-coverage-scope', 'Para esta comparación, solo se considera cubierta una cobertura confirmada por la aseguradora.'));
  return node;
}
// Measure current glyph bands without ever toggling through native flow. The
// name keeps its width and wrapping in both presentations, so classification is
// idempotent and uses the existing dialog resize/scroll lifecycle only.
function syncHeaderRolePacking(table, clone, view) {
  const bands = node => {
    const range = node.ownerDocument.createRange(); range.selectNodeContents(node);
    const result = [];
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height) continue;
      let band = result.find(b => Math.abs(b.top - rect.top) < .5 && Math.abs(b.bottom - rect.bottom) < .5);
      if (!band) result.push(band = {top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right});
      else { band.left = Math.min(band.left, rect.left); band.right = Math.max(band.right, rect.right); }
    }
    return result.sort((a, b) => a.top - b.top).map(b => b.right - b.left);
  };
  const inScope = view.getComputedStyle(table.ownerDocument.documentElement).fontSize === '16px'
    && view.getComputedStyle(table).getPropertyValue('--role-packing-scope').trim() === '1';
  const clones = [...clone.querySelectorAll('thead th[data-offer-id]')];
  for (const cell of table.querySelectorAll('thead th[data-offer-id]')) {
    let packed = false;
    const name = cell.querySelector('.product-compare-name');
    const frequency = cell.querySelector('.compare-frequency-label');
    const badge = cell.querySelector('.selected-product-badge');
    if (inScope && cell.classList.contains('is-selected-product') && name && frequency && badge) {
      const style = view.getComputedStyle(name), cellStyle = view.getComputedStyle(cell);
      // Unsupported text structures/bidi stay in readable native flow.
      const simple = name.childNodes.length === 1 && name.firstChild.nodeType === 3
        && frequency.childNodes.length === 1 && frequency.firstChild.nodeType === 3
        && /^[A-Za-zÀ-ÖØ-öø-ÿ ]+$/.test(name.textContent)
        && style.direction === 'ltr' && style.writingMode === 'horizontal-tb';
      if (simple && ['Anual', 'Mensual'].includes(frequency.textContent)) {
        const names = bands(name), frequencies = bands(frequency);
        const contentWidth = cell.getBoundingClientRect().width - parseFloat(cellStyle.paddingLeft)
          - parseFloat(cellStyle.paddingRight) - parseFloat(cellStyle.borderLeftWidth) - parseFloat(cellStyle.borderRightWidth);
        packed = names.length === 2 && frequencies.length === 1
          && names[1] + frequencies[0] + 4 <= contentWidth
          && frequencies[0] <= badge.getBoundingClientRect().width;
      }
    }
    cell.classList.toggle('role-packed', packed);
    const matching = clones.find(node => node.dataset.offerId === cell.dataset.offerId);
    matching?.classList.toggle('role-packed', packed);
  }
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

// The root survives update(), so an in-flight callback cannot bypass the
// reservation by replacing its instance. Always release it, including throws.
const detailsOpenings = new WeakSet();
function createDetailsDialog(instance, offer, trigger, source, returnToParent = false) {
  const root = instance.root;
  if (instance.destroyed || !root.isConnected || detailsOpenings.has(root) || root.querySelector('dialog[open]')) return null;
  detailsOpenings.add(root);
  try {
    return renderDetailsDialog(instance, offer, trigger, source, returnToParent);
  } finally {
    detailsOpenings.delete(root);
  }
}

// Measure attached native scroll geometry; changing Tab state never moves focus.
function updateTableOverflow(scroller, hint) {
  const overflowing = scroller.scrollWidth > scroller.clientWidth + 1;
  hint.hidden = !overflowing;
  scroller.tabIndex = overflowing ? 0 : -1;
  if (overflowing) scroller.setAttribute('aria-describedby', hint.id);
  else scroller.removeAttribute('aria-describedby');
}
function tableScrollHint(id) {
  const hint = element('p', 'quote-card-scroll-hint', 'Desliza la tabla →');
  hint.id = id;
  hint.hidden = true;
  return hint;
}
function renderDetailsDialog(instance, offer, trigger, source, returnToParent) {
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
  const toolbar = element('div', 'quote-card-matrix-toolbar');
  toolbar.append(element('h3', '', 'Todas las coberturas'));
  const detailLegend = legend(instance.options.coveragePresentation);
  const siblings = instance.siblingsFor(offer);
  const active = activeQuote(offer, instance.state.frequencies.get(offer.id) || 'annual');
  const scroller = element('div', 'product-comparison-scroll');
  scroller.dataset.testid = 'product-comparison-scroll'; scroller.tabIndex = -1; scroller.setAttribute('role', 'region'); scroller.setAttribute('aria-label', `Comparación de productos de ${offer.carrier || 'la aseguradora'}`);
  const table = comparisonTable(siblings, offer.id, instance.state.frequencies, 'product-comparison-table', active.frequency, instance.options.coveragePresentation);
  toolbar.append(differencesControl(table));
  const scrollHint = tableScrollHint(`${title.id}-scroll-hint`);
  const key = element('div', 'quote-card-detail-key');
  key.append(toolbar, detailLegend);
  coverageSection.append(key, scrollHint);
  scroller.append(table);
  const visual = element('div', 'product-comparison-sticky-head');
  visual.dataset.testid = 'product-comparison-sticky-head'; visual.setAttribute('aria-hidden', 'true'); visual.hidden = true;
  const visualScroller = element('div', 'product-comparison-sticky-head-scroll');
  const stickyTable = table.cloneNode(false); stickyTable.classList.add('product-comparison-sticky-table');
  stickyTable.append(table.querySelector('colgroup').cloneNode(true), table.tHead.cloneNode(true));
  visualScroller.append(stickyTable); visual.append(visualScroller);
  coverageSection.append(visual, scroller);
  const exclusions = element('section', 'quote-card-detail-section quote-card-exclusions');
  exclusions.append(element('h3', '', 'Exclusiones'));
  const exclusionList = element('ul');
  const exclusionsData = Array.isArray(offer.exclusions) && offer.exclusions.length ? offer.exclusions : ['Exclusiones no informadas.'];
  exclusionsData.forEach(value => exclusionList.append(element('li', '', value))); exclusions.append(exclusionList);
  const price = element('section', 'quote-card-detail-section quote-card-detail-price'); price.append(element('h3', '', 'Detalle del precio'));
  const selectedFrequency = active.frequency;
  const quote = active.quote;
  price.dataset.frequency = selectedFrequency;
  price.append(element('p', 'quote-card-payment-frequency', selectedFrequency === 'monthly' ? 'Pago mensual' : 'Pago anual'));
  const summary = element('div', 'quote-card-price-grid quote-card-payment-summary');
  const grid = element('dl', 'quote-card-premium-breakdown');
  const breakdown = offer.premium_breakdown?.[selectedFrequency] || {};
  for (const [key, label] of [['net','Prima neta'],['rights','Derechos de póliza'],['taxes','Impuestos'],['surcharges','Recargos'],['discount','Descuento'],['insured_amount','Suma asegurada'],['total','Total del desglose']]) {
    const value = breakdown[key];
    // Equal totals share one visible authoritative summary; a supplied
    // discrepancy remains explicit, never recomputed or silently discarded.
    if (value == null || (key === 'total' && value === quote.total)) continue;
    const row = element('div'); row.append(element('dt', '', label), element('dd', '', money(value, offer.currency))); grid.append(row);
  }
  if (grid.children.length) summary.append(grid);
  const detailSchedule = createPaymentSchedule(quote, selectedFrequency, offer.currency, 'quote-card-detail-payment-schedule') || element('dl', 'quote-card-payment-schedule quote-card-detail-payment-schedule');
  detailSchedule.dataset.testid = 'payment-schedule';
  // Only the generated monthly schedule already contains this exact total.
  // Supplied payment labels/amounts are preserved verbatim, even if equal.
  if (selectedFrequency !== 'monthly' || Array.isArray(quote.payments)) {
    const total = element('div', 'quote-card-payment-row');
    total.append(element('dt', '', 'Total'), element('dd', '', money(quote.total, offer.currency)));
    detailSchedule.append(total);
  }
  detailSchedule.lastElementChild.classList.add("quote-card-payment-total");
  if (selectedFrequency === "monthly" && !Array.isArray(quote.payments)) detailSchedule.dataset.generatedMonthly = "";
  summary.append(detailSchedule);
  price.append(summary);
  const continueButton = button('quote-card-continue', returnToParent ? 'Volver a proveedores' : 'Continuar con esta oferta', returnToParent ? 'return-to-provider' : 'continue-button');
  continueButton.addEventListener('click', event => {
    event.stopPropagation();
    if (returnToParent) finish();
    else invoke(instance.options.onContinue, {offer, frequency: selectedFrequency});
  });
  price.append(continueButton);
  flow.append(coverageSection, exclusions, price); dialog.append(flow);
  const detailAmounts = [...price.querySelectorAll('dt, dd')];
  const updateDetailAmounts = () => {
    for (const amount of detailAmounts) {
      const overflowing = amount.scrollWidth > amount.clientWidth + 1;
      const isLabel = amount.tagName === 'DT';
      amount.parentElement.dataset[isLabel ? 'labelOverflow' : 'amountOverflow'] = String(overflowing);
      amount.tabIndex = overflowing ? 0 : -1;
      if (overflowing) amount.setAttribute('aria-label', `${isLabel ? '' : `${amount.previousElementSibling.textContent}: `}${amount.textContent}; desplaza horizontalmente para ver el contenido completo`);
      else amount.removeAttribute('aria-label');
    }
  };
  let resizeObserver = null;
  let frame = 0;
  let finished = false;
  let shown = false;
  const syncScroll = () => { visualScroller.scrollLeft = scroller.scrollLeft; };
  const updateVisibility = () => {
    frame = 0;
    if (finished) return;
    updateDetailAmounts();
    updateTableOverflow(scroller, scrollHint);
    syncHeaderRolePacking(table, stickyTable, instance.window);
    const headerHeight = head.getBoundingClientRect().height;
    coverageSection.style.setProperty('--detail-head', `${headerHeight}px`);
    const keyHeight = instance.window.getComputedStyle(key).position === 'sticky' ? key.getBoundingClientRect().height : 0;
    visual.style.top = `${headerHeight + keyHeight}px`;
    const headRect = table.tHead.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    const gate = head.getBoundingClientRect().bottom + keyHeight;
    stickyTable.classList.toggle("compact-scrolled-monthly", selectedFrequency === "monthly" && headRect.bottom <= gate && [...table.querySelectorAll("th[data-frequency]")].every(y => y.dataset.frequency === "monthly"));
    visual.hidden = !(headRect.top <= gate + 1 && tableRect.bottom > gate + headRect.height);
    setSynchronizedWidths(table, stickyTable);
    if (!visual.hidden) {
      // Match the actual horizontal viewport, not the wider coverage section.
      // Both origins are viewport coordinates; retain fractional CSS gutters.
      const scrollRect = scroller.getBoundingClientRect();
      visualScroller.style.marginLeft = `${scrollRect.left - visual.getBoundingClientRect().left}px`;
      visualScroller.style.width = `${scrollRect.width}px`;
    }
    syncScroll();
  };
  const schedule = () => { if (!finished && !frame) frame = instance.window.setTimeout(updateVisibility, 0); };
  const cleanup = () => {
    if (frame) instance.window.clearTimeout(frame);
    frame = 0;
    differencesInput.removeEventListener('focus', revealDifferencesFocus);
    continueButton.removeEventListener('focus', revealContinuationFocus);
    resizeObserver?.disconnect(); scroller.removeEventListener('scroll', syncScroll); flow.removeEventListener('scroll', schedule); instance.window.removeEventListener('resize', schedule);
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    if (dialog.open) dialog.close();
    cleanup();
    instance.dialogCleanups.delete(finish);
    dialog.remove();
    // Native close may have already restored focus, then the user moved on.
    // Never steal that newer focus when the queued close event arrives.
    if (shown && trigger?.isConnected && (document.activeElement === document.body || document.activeElement === trigger)) trigger.focus({preventScroll:true});
  };
  const isCurrent = () => !finished && !instance.destroyed && instance.root.isConnected && dialog.isConnected && dialog.parentNode === instance.root;
  const differencesInput = toolbar.querySelector('input');
  const revealDifferencesFocus = () => {
    if (!isCurrent() || !dialog.open || document.activeElement !== differencesInput || !differencesInput.isConnected) return;
    const inputRect = differencesInput.getBoundingClientRect();
    const labelRect = differencesInput.closest('label').getBoundingClientRect();
    const style = instance.window.getComputedStyle(differencesInput);
    const ring = (style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) || 0)
      + Math.max(0, parseFloat(style.outlineOffset) || 0);
    const flowRect = flow.getBoundingClientRect();
    const sticky = instance.window.getComputedStyle(head).position === 'sticky';
    const top = Math.max(flowRect.top + flow.clientTop, sticky ? head.getBoundingClientRect().bottom : flowRect.top);
    const bottom = Math.min(flowRect.top + flow.clientTop + flow.clientHeight, dialog.getBoundingClientRect().bottom);
    const targetTop = Math.min(labelRect.top, inputRect.top - ring);
    const targetBottom = Math.max(labelRect.bottom, inputRect.bottom + ring);
    // Change only this owner's vertical offset, and only for actual occlusion.
    // Round away from the occluding edge because native scrollTop is clamped.
    const y = targetTop < top ? Math.floor(flow.scrollTop + targetTop - top)
      : targetBottom > bottom ? Math.ceil(flow.scrollTop + targetBottom - bottom) : flow.scrollTop;
    if (y !== flow.scrollTop) flow.scrollTop = Math.max(0, Math.min(flow.scrollHeight - flow.clientHeight, y));
  };
  const revealContinuationOutline = () => {
    if (!isCurrent() || !dialog.open || document.activeElement !== continueButton || !continueButton.isConnected) return;
    const target = continueButton.getBoundingClientRect();
    const style = instance.window.getComputedStyle(continueButton);
    const ring = (style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) || 0)
      + Math.max(0, parseFloat(style.outlineOffset) || 0);
    const owner = flow.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    const sticky = instance.window.getComputedStyle(head).position === 'sticky';
    let top = Math.max(0, owner.top + flow.clientTop, bounds.top + dialog.clientTop,
      sticky ? head.getBoundingClientRect().bottom : owner.top);
    // clientHeight rounds fractional scrollports; the painted edge may be earlier.
    let bottom = Math.min(instance.window.innerHeight, owner.bottom, owner.top + flow.clientTop + flow.clientHeight,
      bounds.bottom, bounds.top + dialog.clientTop + dialog.clientHeight);
    // A host's clipping boundary can end before the dialog's lower edge.
    // Reverse Tab reveals from above, so include that boundary before scrolling.
    for (let ancestor = dialog.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (!/hidden|clip|auto|scroll/.test(instance.window.getComputedStyle(ancestor).overflowY)) continue;
      const rect = ancestor.getBoundingClientRect();
      top = Math.max(top, rect.top + ancestor.clientTop);
      bottom = Math.min(bottom, rect.bottom, rect.top + ancestor.clientTop + ancestor.clientHeight);
    }
    const y = target.top - ring < top ? Math.floor(flow.scrollTop + target.top - ring - top)
      : target.bottom + ring > bottom ? Math.ceil(flow.scrollTop + target.bottom + ring - bottom) : flow.scrollTop;
    // Native focus reveals the border box, not its outline. Use existing lower
    // padding, without changing layout or scrolling the page/horizontal owner.
    if (y !== flow.scrollTop) flow.scrollTop = Math.max(0, Math.min(flow.scrollHeight - flow.clientHeight, y));
  };
  const revealContinuationFocus = () => {
    if (!isCurrent() || !dialog.open || document.activeElement !== continueButton || !continueButton.isConnected) return;
    revealContinuationOutline();
    const targetTop = continueButton.getBoundingClientRect().top;
    // Revealing focus can cross the sticky clone's visibility threshold, changing
    // collapsed margins. Settle that work while preserving the focused position;
    // otherwise an end-aligned focus can land on the visibility threshold again.
    // Stay synchronous: later user scrolling must never trigger focus correction.
    if (frame) instance.window.clearTimeout(frame);
    updateVisibility();
    const shift = continueButton.getBoundingClientRect().top - targetTop;
    if (shift) flow.scrollTop += shift;
    revealContinuationOutline();
  };
  try {
    // Register disposal before acquiring resources: even partial setup can throw.
    instance.dialogCleanups.add(finish);
    differencesInput.addEventListener('focus', revealDifferencesFocus);
    continueButton.addEventListener('focus', revealContinuationFocus);
    scroller.addEventListener('scroll', syncScroll, {passive:true});
    flow.addEventListener('scroll', schedule, {passive:true});
    instance.window.addEventListener('resize', schedule);
    if (typeof instance.window.ResizeObserver === 'function') {
      resizeObserver = new instance.window.ResizeObserver(schedule); resizeObserver.observe(head); resizeObserver.observe(flow); resizeObserver.observe(scroller); resizeObserver.observe(table);
      for (const amount of detailAmounts) resizeObserver.observe(amount);
    }
    close.addEventListener('click', finish);
    dialog.addEventListener('close', finish, {once:true});
    dialog.addEventListener('cancel', () => {});
    instance.root.append(dialog);
    invoke(instance.options.onDetails, {offer, source});
    if (!isCurrent()) { finish(); return null; }
    // Keep host listener registration before showModal and native focus.
    invoke(instance.options.onDialogOpen, {kind: 'details'});
    if (!isCurrent()) { finish(); return null; }
    containDialogTab(dialog);
    dialog.showModal();
    // Both native modal autofocus and explicit focus can synchronously retire
    // this operation, including closing a still-connected dialog.
    if (!isCurrent() || !dialog.open) { finish(); return null; }
    updateDetailAmounts();
    updateTableOverflow(scroller, scrollHint);
    syncHeaderRolePacking(table, stickyTable, instance.window);
    setSynchronizedWidths(table, stickyTable);
    schedule();
    close.focus({preventScroll:true});
    if (!isCurrent() || !dialog.open) { finish(); return null; }
    shown = true;
    return dialog;
  } catch (error) {
    finish();
    throw error;
  }
}

function openComparison(instance, selected, trigger) {
  if (instance.destroyed) return;
  const dialog = element('dialog', 'quote-card-dialog quote-card-comparison-dialog');
  dialog.dataset.dialogKind = 'comparison';
  const flow = element('div', 'quote-card-dialog-flow');
  const head = element('header', 'quote-card-dialog-head');
  const title = element('h2', '', 'Comparar ');
  title.append(element('span', 'quote-card-comparison-subtitle', 'aseguradoras'));
  title.id = `${instance.id}-comparison-${++instance.dialogSequence}`;
  dialog.setAttribute('aria-labelledby', title.id);
  const close = button('quote-card-close', '×', 'comparison-close'); close.setAttribute('aria-label', 'Cerrar comparación');
  const titleGroup = element('div', 'quote-card-comparison-title');
  titleGroup.append(element('p', 'quote-card-kicker', 'Comparador'), title);
  head.append(titleGroup, close);
  const table = comparisonTable(selected, '', instance.state.frequencies, 'cross-offer-comparison-table', null, instance.options.coveragePresentation);
  const scroller = element('div', 'quote-card-cross-comparison-scroll'); scroller.tabIndex = -1;
  const scrollHint = tableScrollHint(`${title.id}-scroll-hint`);
  scroller.setAttribute('role', 'region'); scroller.setAttribute('aria-label', 'Comparación de aseguradoras');
  scroller.append(table);
  const context = element('p', 'quote-card-comparison-context', [...new Set(selected.map(offer => offer.product || 'Producto'))].join(' · '));
  const paymentContexts = [...new Set(selected.map(offer => {
    const active = activeQuote(offer, instance.state.frequencies.get(offer.id) || 'annual');
    return `${offer.currency || 'MXN'} · pago ${active.frequency === 'annual' ? 'anual' : 'mensual'} · ${taxCopy(offer)}`;
  }))];
  const paymentContext = element('p', 'quote-card-payment-context', `${paymentContexts.join(' / ')}.`);
  // The same complete frequency/currency/tax context is already stated above
  // the table. Mixed contexts retain explicit labels in every offer column.
  table.dataset.sharedPaymentContext = String(paymentContexts.length === 1);
  context.prepend(element('span', 'quote-card-context-label', 'PRODUCTO '));
  flow.append(head, differencesControl(table), paymentContext, context, legend(instance.options.coveragePresentation), scrollHint, scroller); dialog.append(flow);
  let finished = false;
  let resizeObserver = null;
  const differencesInput = flow.querySelector('[data-testid="differences-toggle"]');
  const revealDifferencesFocus = () => {
    // Native focus reveals the input border, but not its label or outline
    // beneath the sticky heading. Move only this dialog's vertical owner.
    // Synchronous work cannot outlive focus, close, replacement or disposal.
    if (finished || instance.destroyed || !dialog.open || !dialog.isConnected
      || dialog.ownerDocument.activeElement !== differencesInput) return;
    const input = differencesInput.getBoundingClientRect();
    const label = differencesInput.closest('label').getBoundingClientRect();
    const style = instance.window.getComputedStyle(differencesInput);
    const ring = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
    const owner = flow.getBoundingClientRect(), bounds = dialog.getBoundingClientRect();
    const top = Math.max(0, owner.top + flow.clientTop, bounds.top + dialog.clientTop,
      head.getBoundingClientRect().bottom);
    const bottom = Math.min(instance.window.innerHeight, owner.bottom,
      owner.top + flow.clientTop + flow.clientHeight, bounds.bottom,
      bounds.top + dialog.clientTop + dialog.clientHeight);
    const targetTop = Math.min(label.top, input.top - ring);
    const targetBottom = Math.max(label.bottom, input.bottom + ring);
    const y = targetTop < top ? Math.floor(flow.scrollTop + targetTop - top)
      : targetBottom > bottom ? Math.ceil(flow.scrollTop + targetBottom - bottom) : flow.scrollTop;
    if (y !== flow.scrollTop) flow.scrollTop = Math.max(0, Math.min(flow.scrollHeight - flow.clientHeight, y));
  };
  const updateOverflow = () => { if (!finished) updateTableOverflow(scroller, scrollHint); };
  const finish = () => {
    if (finished) return;
    finished = true;
    if (dialog.open) dialog.close();
    resizeObserver?.disconnect();
    instance.window.removeEventListener('resize', updateOverflow);
    differencesInput.removeEventListener('focus', revealDifferencesFocus);
    instance.dialogCleanups.delete(finish); dialog.remove();
    if (trigger?.isConnected && (document.activeElement === document.body || document.activeElement === trigger)) trigger.focus({preventScroll: true});
  };
  instance.dialogCleanups.add(finish);
  close.addEventListener('click', finish); dialog.addEventListener('close', finish, {once:true});
  try {
    differencesInput.addEventListener('focus', revealDifferencesFocus);
    instance.root.append(dialog); invoke(instance.options.onDialogOpen, {kind: 'comparison'});
    if (finished || instance.destroyed || !dialog.isConnected) { finish(); return; }
    containDialogTab(dialog);
    dialog.showModal();
    if (finished || !dialog.open) { finish(); return; }
    updateOverflow();
    instance.window.addEventListener('resize', updateOverflow);
    if (typeof instance.window.ResizeObserver === 'function') {
      resizeObserver = new instance.window.ResizeObserver(updateOverflow);
      resizeObserver.observe(scroller); resizeObserver.observe(table);
    }
    close.focus({preventScroll: true});
  } catch (error) { finish(); throw error; }
}
// Native modal inertness still permits browser-chrome focus at Tab boundaries.
function containDialogTab(dialog) {
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex="0"]')]
      .filter(node => node.getClientRects().length && !node.closest('[hidden], [inert]'));
    const first = controls[0], last = controls.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
      event.preventDefault(); first.focus();
    }
  });
}
function createComparison(instance, selected) {
  const section = element('section', 'quote-card-shortlist');
  section.setAttribute('aria-label', 'Ofertas seleccionadas');
  const names = element('span', 'quote-card-shortlist-names');
  const context = element('div', 'quote-card-shortlist-context');
  context.append(element('strong', '', 'Comparar finalistas'), element('span', '', `${selected.length} de 3 ofertas listas`));
  selected.forEach(offer => {
    const active = activeQuote(offer, instance.state.frequencies.get(offer.id) || 'annual');
    names.append(element('span', 'quote-card-shortlist-chip', `${offer.carrier || 'Aseguradora'} · ${money(active.quote.total ?? active.quote.headline_price, offer.currency)}`));
  });
  const compare = button('quote-card-action quote-card-primary', `Comparar (${selected.length})`, 'compare-button');
  compare.disabled = selected.length < 2; compare.setAttribute('aria-haspopup', 'dialog');
  compare.addEventListener('click', () => openComparison(instance, selected, compare));
  const clear = button('quote-card-action', 'Limpiar', 'clear-comparison');
  clear.addEventListener('click', () => {
    const restoreFocus = section.contains(document.activeElement);
    instance.state.compared.clear();
    // Host callbacks may synchronously replace this instance. Use the frozen selection.
    selected.forEach(offer => invoke(instance.options.onCompare, {offer, pressed:false}));
    instance.render();
    if (restoreFocus && instance.root.isConnected && !document.querySelector('dialog[open]')) instance.root.querySelector('[data-testid="shortlist-toggle"]')?.focus({preventScroll:true});
  });
  section.append(context, names, compare, clear);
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
      const shortlist = selected.length ? createComparison(this, selected) : null;
      const grid = element('div', 'quote-card-grid');
      this.options.offers.forEach(offer => grid.append(createCard(this, offer)));
      placeFirstDisclosure(grid.firstElementChild, this.window.matchMedia('(width: 320px)').matches);
      fragment.append(grid);
      if (shortlist) fragment.append(shortlist);
      this.root.replaceChildren(fragment);
      this.priceObserver?.disconnect();
      const prices = [...this.root.querySelectorAll('.quote-card-price-copy, .quote-card-payment-amount')];
      const updatePriceHints = () => {
        if (this.destroyed) return;
        for (const price of prices) {
          const headline = price.hasAttribute('data-amount-label');
          // The hidden alternate amount reserves layout space; only painted digits need travel.
          // Compare layout pixels on both sides, independent of ancestor transforms.
          const overflowing = headline
            ? price.firstElementChild.offsetWidth > price.clientWidth
            : price.scrollWidth > price.clientWidth + 1;
          if (headline) {
            price.toggleAttribute('data-scrollable', overflowing);
            if (overflowing) {
              price.setAttribute('role', 'region');
              price.setAttribute('aria-label', `${price.dataset.amountLabel}; desplaza horizontalmente para ver el importe completo`);
            } else {
              price.removeAttribute('role');
              price.removeAttribute('aria-label');
            }
          }
          price.nextElementSibling.hidden = !overflowing;
          // Removing a sequential Tab stop does not blur the current element.
          // Keep it programmatically focusable while dimensions/font loads settle.
          price.tabIndex = overflowing ? 0 : -1;
        }
      };
      if (typeof this.window.ResizeObserver === 'function') {
        this.priceObserver = new this.window.ResizeObserver(updatePriceHints);
        for (const price of prices) {
          this.priceObserver.observe(price);
          this.priceObserver.observe(price.firstElementChild);
        }
      }
      this.updatePriceHints = updatePriceHints;
      updatePriceHints();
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
  candidate.options.coveragePresentation = normalizeCoveragePresentation(candidate.options.coveragePresentation);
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
    candidate.render();
  } catch (error) {
    candidate.destroyed = true;
    candidate.priceObserver?.disconnect();
    throw new TypeError(`Invalid quote card options: ${error instanceof Error ? error.message : String(error)}`);
  }
  return candidate;
}

function commitInstance(current, candidate, container) {
  if (!current) {
    container.replaceChildren(candidate.root);
    candidate.updatePriceHints();
    return candidate;
  }
  for (const cleanup of [...current.dialogCleanups]) cleanup();
  current.destroyed = true;
  current.priceObserver?.disconnect();
  const root = current.root;
  root.dataset.theme = candidate.root.dataset.theme;
  root.replaceChildren(...candidate.root.childNodes);
  candidate.root = root;
  // Preparation validates detached DOM; readiness needs the committed layout.
  // Do not defer sequential focusability to ResizeObserver's next delivery.
  candidate.updatePriceHints();
  return candidate;
}

export function mountQuoteCards(container, options = {}) {
  const ElementConstructor = container?.ownerDocument?.defaultView?.Element;
  if (!ElementConstructor || !(container instanceof ElementConstructor)) throw new TypeError('mountQuoteCards requires a DOM Element container');
  if (mounts.has(container)) throw new Error('Quote cards are already mounted in this container');
  let instance = commitInstance(null, prepareInstance(container, null, options, true), container);
  const compact = instance.window.matchMedia('(width: 320px)');
  const reorder = () => placeFirstDisclosure(instance.root.querySelector('.quote-card'), compact.matches);
  compact.addEventListener('change', reorder);
  const handle = {
    update(nextOptions) {
      if (instance.destroyed) return;
      instance = commitInstance(instance, prepareInstance(container, instance, nextOptions), container);
    },
    openDetails(offerId, {trigger = null, returnToParent = false} = {}) {
      if (instance.destroyed) return false;
      const offer = instance.options.offers.find(item => item.id === offerId);
      if (!offer || instance.root.querySelector('dialog[open]')) return false;
      if (typeof returnToParent !== 'boolean') throw new TypeError('returnToParent must be boolean');
      if (trigger !== null && (!(trigger instanceof ElementConstructor) || !trigger.isConnected || trigger.ownerDocument !== container.ownerDocument)) throw new TypeError('trigger must be a connected element in the host document');
      // Resolve only mounted authoritative identities, never caller-supplied offers.
      return Boolean(createDetailsDialog(instance, offer, trigger, 'host', returnToParent));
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
      compact.removeEventListener('change', reorder);
      instance.destroyed = true;
      instance.priceObserver?.disconnect();
      for (const cleanup of [...instance.dialogCleanups]) cleanup();
      instance.root.remove();
      mounts.delete(container);
    }
  };
  mounts.set(container, handle);
  return handle;
}
