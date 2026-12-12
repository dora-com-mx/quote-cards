'use client';
import {createElement, useLayoutEffect, useRef} from 'react';
import {mountQuoteCards, type QuoteCardsHandle, type QuoteCardsOptions} from '@dora/quote-cards-sdk';
import '@dora/quote-cards-sdk/styles.css';

export function QuoteCards({options}: {options: QuoteCardsOptions}) {
  const root = useRef<HTMLDivElement>(null);
  const handle = useRef<QuoteCardsHandle | null>(null);
  useLayoutEffect(() => {
    if (!root.current) return;
    if (handle.current) handle.current.update(options);
    else handle.current = mountQuoteCards(root.current, options);
  }, [options]);
  useLayoutEffect(() => () => {
    handle.current?.destroy();
    handle.current = null;
  }, []);
  return createElement('div', {ref:root, lang:'es-MX'});
}
