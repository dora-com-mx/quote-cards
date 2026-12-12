"""Usage: python test/native-kit.py {safari,firefox,chromium} path-to-kit.zip"""
import argparse
import hashlib
import os
import tempfile
import threading
import zipfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait


def launch(name):
    if name == 'safari':
        return webdriver.Safari()
    if name == 'firefox':
        options = webdriver.FirefoxOptions()
        options.add_argument('-headless')
        if os.getenv('FIREFOX_BIN'):
            options.binary_location = os.environ['FIREFOX_BIN']
        return webdriver.Firefox(options=options)
    options = webdriver.ChromeOptions()
    options.binary_location = os.environ['CHROMIUM_BIN']
    options.add_argument('--headless=new')
    return webdriver.Chrome(options=options)


def exercise(d, url, width):
    d.get(url)
    # Use a real child browsing context, independent of OS window-size limits.
    frame = d.execute_script("""const f = document.createElement('iframe');
        f.style.cssText = `width:${arguments[0]}px;height:720px;border:0`;
        f.src = arguments[1]; document.body.replaceChildren(f); return f;""", width, url + 'example/index.html')
    d.switch_to.frame(frame)
    wait = WebDriverWait(d, 10)
    def element(selector):
        return d.find_element(By.CSS_SELECTOR, selector)
    def control(name, card=''):
        return element(card + f'[data-testid="{name}"]')
    def status(text):
        wait.until(lambda _: text in element('#status').text, text)
    def fits():
        assert d.execute_script('return innerWidth') == width, width
        assert d.execute_script('return document.documentElement.scrollWidth <= document.documentElement.clientWidth'), 'page overflow'
    def escape():
        d.switch_to.active_element.send_keys(Keys.ESCAPE)
        wait.until(lambda _: not d.find_elements(By.CSS_SELECTOR, 'dialog[open]'))

    a, b = [f'article[data-offer-id="demo-{id}"] ' for id in ('a', 'b')]
    wait.until(lambda _: len(d.find_elements(By.CSS_SELECTOR, 'article[data-testid="offer-card"]')) == 2)
    fits()
    price = a + '.quote-card-price-value:not([aria-hidden])'
    assert element(price).text == '$1,200.00'
    control('offer-frequency-monthly', a).click()
    status('Paquete A: mensual')
    assert element(price).text == '$115.00'
    control('save-offer', a).click()
    status('Paquete A: guardado')
    for card, label in ((a, 'A'), (b, 'B')):
        toggle = control('shortlist-toggle', card)
        d.execute_script("arguments[0].scrollIntoView({block:'center'})", toggle)
        toggle.click()
        status(f'Paquete {label}: incluido')
    control('compare-button').click()
    status('Comparación de finalistas')
    table = element('dialog[open] table[data-offer-count="2"]')
    assert table.is_displayed()
    context = element('dialog[open] .quote-card-comparison-context').text
    assert all(label.lower() in context.lower() for label in ('Paquete A', 'Paquete B')), context
    fits()
    escape()
    # Keyboard invocation gives focus a defined origin even on Safari.
    trigger = lambda: control('quote-details-trigger', a)
    trigger().send_keys(Keys.ENTER)
    status('Detalles de la oferta')
    assert d.execute_script("return document.querySelector('dialog:modal').contains(document.activeElement)")
    assert '11 pagos posteriores' in control('payment-schedule', 'dialog[open] ').text
    fits()
    escape()
    wait.until(lambda _: trigger() == d.switch_to.active_element, 'details focus return')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('browser', choices=['chromium', 'firefox', 'safari'])
    parser.add_argument('kit', type=Path)
    args = parser.parse_args()
    print('kit sha256:', hashlib.sha256(args.kit.read_bytes()).hexdigest(), flush=True)
    with tempfile.TemporaryDirectory() as temp, zipfile.ZipFile(args.kit) as kit:
        kit.extractall(temp)
        root, = Path(temp).glob('*/example/index.html')
        handler = partial(SimpleHTTPRequestHandler, directory=root.parents[1])
        with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                with launch(args.browser) as d:
                    name = d.capabilities['browserName'].lower()
                    assert name == {'chromium': 'chrome'}.get(args.browser, args.browser), name
                    print(args.browser, d.capabilities['browserVersion'], flush=True)
                    for width in (390, 1440):
                        exercise(d, f'http://127.0.0.1:{server.server_port}/', width)
                        print(f'PASS {args.browser} {width}px', flush=True)
            finally:
                server.shutdown()


if __name__ == '__main__':
    main()
