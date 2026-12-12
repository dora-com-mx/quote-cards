// Opt-in diagnostics for plain offer data. Never copy input values into issues.
export function validateOffers(offers) {
  const issues = [];
  const add = (path, code, message) => issues.push({path, code, message});
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const amount = (value, path) => {
    if (validNumber(value) === null) add(path, value == null ? 'missing' : 'invalid', 'Expected a finite nonnegative amount.');
  };
  if (!Array.isArray(offers)) {
    add('offers', 'invalid', 'Expected an array of offers.');
    return issues;
  }
  const ids = new Set();
  for (const [index, offer] of offers.entries()) {
    const path = `offers[${index}]`;
    if (!record(offer)) { add(path, 'invalid', 'Expected an offer object.'); continue; }
    for (const key of ['id', 'carrier', 'product']) {
      const value = offer[key];
      if (typeof value !== 'string' || !value.trim()) {
        add(`${path}.${key}`, value == null ? 'missing' : 'invalid', 'Expected a nonempty string.');
      } else if (key === 'id') {
        if (ids.has(value)) add(`${path}.id`, 'duplicate', 'Use a distinct offer ID.');
        ids.add(value);
      }
    }
    if (offer.currency != null && !allowedCurrencies.has(offer.currency)) add(`${path}.currency`, 'unsupported', 'Use MXN or USD.');
    if (Object.hasOwn(offer, 'annual_price')) amount(offer.annual_price, `${path}.annual_price`);
    for (const key of ['annual_quote', 'monthly_quote']) {
      const quote = offer[key];
      if (quote === undefined || (key === 'monthly_quote' && quote === null)) continue;
      const field = `${path}.${key}`;
      if (!record(quote)) { add(field, 'invalid', 'Expected a quote object.'); continue; }
      amount(quote.total, `${field}.total`);
      for (const name of ['headline_price','first_payment','subsequent_payment']) {
        if (quote[name] != null) amount(quote[name], `${field}.${name}`);
      }
      if (quote.subsequent_payments != null && validCount(quote.subsequent_payments) === null) {
        add(`${field}.subsequent_payments`, 'invalid', 'Expected a nonnegative integer count.');
      }
      if (quote.payments !== undefined) {
        if (!Array.isArray(quote.payments)) { add(`${field}.payments`, 'invalid', 'Expected a payment array.'); continue; }
        for (const [i, entry] of quote.payments.entries()) {
          const slot = `${field}.payments[${i}]`;
          if (!record(entry)) add(slot, 'invalid', 'Expected a payment entry.');
          else amount(entry.amount, `${slot}.amount`);
        }
      }
    }
  }
  return issues;
}
