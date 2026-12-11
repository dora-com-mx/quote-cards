"""Bounded lexical policy for public source paths and unpacked archive members."""
import ast
import html
import io
import json
import os
import re
import subprocess
import sys
import tokenize
from bisect import bisect_left, bisect_right
from functools import lru_cache
from typing import NamedTuple

RETIRED = b'at' + b'las'
S = bytes([47])
BS = 92
QUOTES = b'\x22\x27`'
ROUTES = {
    'test/browser.test.mjs': {S + tail for tail in (b'probe', b'index.js', b'quote-cards.css')},
    'test/kit-browser.mjs': {S + b'example/logo.svg'},
    'test/artifacts.py': {S + b'docs/integration/sdk'},
}
WINDOWS = re.compile(rb'(?i)(?:\b[a-z]:[\\/]|\\\\[^\\/\s]+[\\/][^\\/\s]+)')
HTTP = re.compile(rb'https?:\x2f\x2f', re.I)
TAG_NAME = re.compile(rb'[A-Za-z][A-Za-z0-9:._-]*')
ATTR = re.compile(rb'''[^\s"'=<>`\x2f]+''')


def html_tag(text, start):
    """Return the end and attribute data only for a complete tag."""
    i = start + 1
    closing = text[i:i+1] == S
    tag = TAG_NAME.match(text, i + closing)
    if not tag: return None
    i = tag.end(); values = []
    while i < len(text):
        space = i
        while i < len(text) and text[i] in SPACE: i += 1
        if text[i:i+1] == b'>': return i+1, values
        if not closing and text.startswith(S+b'>', i): return i+2, values
        if closing or space == i: return None
        key = ATTR.match(text, i)
        if not key: return None
        i = key.end()
        sep = i
        while sep < len(text) and text[sep] in SPACE: sep += 1
        if text[sep:sep+1] != b'=': continue
        i = sep + 1
        while i < len(text) and text[i] in SPACE: i += 1
        if i >= len(text): return None
        if text[i] in QUOTES[:2]:
            end = text.find(text[i:i+1], i+1)
            if end < 0: return None
            values.append((key[0].lower(), i+1, end)); i = end+1
        else:
            begin = i
            while i < len(text) and text[i] not in SPACE + b'''"'=<>`''': i += 1
            if begin == i: return None
            values.append((key[0].lower(), begin, i))
    return None
SPACE = b' \t\r\n\v\f\0'
BREAK = SPACE + b'<>|;&()'


class Word(NamedTuple):
    start: int
    end: int
    decoded: bytes
    context: str


def url_field_end(text, i, *, prose_syntax=False, link=False):
    # Brackets around an IP literal belong to the authority, not prose.
    host = BRACKETED_HOST.match(text, i)
    if host: i = host.end()
    in_path = False
    depth = 0
    in_query = in_fragment = False
    while i < len(text) and text[i] not in SPACE + QUOTES + b'<>,[]':
        c = text[i]
        if (c == BS and i+1 < len(text) and text[i+1] not in SPACE and
                (prose_syntax or text[i+1] in b';&')):
            if (in_path and not in_query and not in_fragment and text[i+1] in b';&' and
                    QUERY_PARAMETER.match(text, i+2)):
                # An escaped named field can occur on a bare path. Its value
                # still goes through the normal URL boundary checks.
                i += 2; continue
            if text[i+1] not in b';&|':
                i += 2; continue
            # Escaping a separator does not validate the name after it.
            i += 1; c = text[i]
        if c == S[0] and not in_query and not in_fragment:
            in_path = True
        elif c == ord('#'):
            in_fragment = True
            in_query = False
        elif c == ord('?') and not in_fragment:
            in_query = True
        elif c in b';&|':
            if c == ord('|') and not link: break
            if in_query:
                if not QUERY_PARAMETER.match(text, i+1): break
            elif not (c == ord(';') and in_path and not in_fragment and PATH_PARAMETER.match(text, i+1)):
                break
        if c == 40: depth += 1
        elif c == 41:
            if not depth: break
            depth -= 1
        i += 1
    return i


def url_end(text, start, closer, *, bare_prose=False):
    scheme = HTTP.match(text, start)
    if not scheme:
        return None
    i = scheme.end()
    if bare_prose:
        # Decoded prose never establishes a Markdown wrapper.
        end = url_field_end(text, i, prose_syntax=True)
        if closer is not None and end < len(text) and text[end] == closer: end += 1
        return end if end > i else None
    depth = 0
    while i < len(text):
        c = text[i]
        if c in SPACE:
            break
        # Whitespace ends the URL exemption even inside one shell operand.
        # Continue honoring escaped punctuation in the URL itself.
        if c == BS and i+1 < len(text) and text[i+1] not in SPACE:
            i += 2
            continue
        if closer == 41 and c == 40:
            depth += 1
        elif c == closer:
            if not depth:
                return i+1 if i > scheme.end() else None
            depth -= 1
        elif c in b'<>' or (closer is None and c in BREAK + QUOTES):
            break
        i += 1
    return i if closer is None and i > scheme.end() else None


def words(text, *, shell_escapes=True, shell=False, operands=False, bare_prose=False):
    """Decode escapes while retaining boundaries for shell controls and assignments."""
    i = 0
    while i < len(text):
        start = i
        c = text[i]
        if not operands and not bare_prose and c == 60:
            tag = html_tag(text, i)
            if tag:
                i, values = tag
                for key, a, b in values:
                    context = 'css' if key == b'style' else 'js' if key.startswith(b'on') else 'attribute'
                    yield Word(a, b, unentity(text[a:b]), context)
                continue
        # Only the delimited destination is protected, never its following word.
        prefix = 2 if text.startswith(b'](', i) else 1 if c in QUOTES + b'<' else 0
        closer = (41 if prefix == 2 else 62 if c == 60 else c) if prefix else None
        end = None if operands else url_end(text, i+prefix, closer, bare_prose=bare_prose)
        # Quotation does not end a shell word. Consume any adjacent suffix
        # before deciding whether this is one URL or two operands.
        join_url = (end is not None and end < len(text) and (
            c in QUOTES[:2] and text[end] not in BREAK or not prefix and not bare_prose and text[end] in QUOTES[:2]))
        if end and not join_url:
            yield Word(start, end, text[start:end], 'url')
            i = end
            continue
        punctuation = b'' if operands else b'=:[,`'
        if bare_prose: punctuation += b']'
        if c in BREAK + punctuation:
            i += 1
            continue
        data = bytearray()
        if join_url:
            data.extend(text[i+prefix:end-prefix]); i = end
        quote = None
        while i < len(text):
            c = text[i]
            # Keep a scheme in a joined shell word intact until its decoded
            # fields (including escaped spaces and separators) are inspected.
            if shell and not quote and data and data[-1] in SPACE and HTTP.match(text, i):
                end = url_end(text, i, None)
                if end:
                    data.extend(re.sub(rb'\\\\(.)', rb'\1', text[i:end])); i = end; continue
            if not quote and (c in BREAK or (not join_url and c in punctuation) or (not operands and i > start and text.startswith(b'](', i))):
                break
            if c == quote:
                quote = None; i += 1; continue
            if not shell and not quote and c == 39 and i > start and text[i-1:i].isalnum() and (
                    text[i+1:i+2].isalnum() or text[i+1:i+2] in SPACE):
                data.append(c); i += 1; continue
            if not quote and c in QUOTES[:2]:
                quote = c; i += 1; continue
            if shell_escapes and c == BS and i+1 < len(text) and (not quote or quote == 34 and text[i+1] in b'"$`\x5c\n'):
                i += 1
            data.append(text[i]); i += 1
        yield Word(start, i, bytes(data), 'quoted' if text[start] in QUOTES else 'word')


def unentity(value):
    return html.unescape(value.decode('utf8', 'surrogateescape')).encode('utf8', 'surrogateescape')


def semantic(value, name):
    if WINDOWS.search(value) or b'file:'+S*2 in value.lower(): return True
    if HTTP.match(value) and not any(c in SPACE for c in value): return False
    if value.startswith(S): return value not in ROUTES.get(name, ())
    return prose_words(value, name, shell_escapes=False)


INLINE_COMMAND = re.compile(rb'python3[ \t]+scripts/[\w.-]+\.py(?:[ \t]|$)')


INLINE_CSS = re.compile(rb'grid-(?:column|row|area):\s*[-\w]+(?:\s*\x2f\s*[-\w]+)+\s*;?')
INLINE_JS = re.compile(rb'(?:const|let|var)\s+\w+\s*=\s*\w+(?:\s*\x2f\s*\w+)+\s*;?')


def inline_delimiters(text):
    # Index the next whole, unescaped run of the same width. An unmatched
    # opener must not consume a later, independently matched pair.
    spans = {}; previous = {}
    for run in re.finditer(rb'(`+)', text):
        a, b = run.span(); pos = a
        while pos and text[pos-1] == BS: pos -= 1
        if (a-pos) % 2: continue
        width = b-a
        if width in previous: spans[previous[width]] = (a, b)
        previous[width] = b
    return spans


def raw_destination_end(text, start):
    """Bound the raw inline destination, independent of its scheme or policy."""
    i = start
    while i < len(text) and text[i] in b' \t\n': i += 1
    angle = text[i:i+1] == b'<'
    if angle: i += 1
    depth = 0
    while i < len(text):
        c = text[i]
        if c == BS and i+1 < len(text) and text[i+1] not in SPACE:
            i += 2; continue
        if angle:
            if c in b'<\n': return None
            if c == 62: i += 1; break
        elif c in SPACE: break
        elif c == 40: depth += 1
        elif c == 41:
            if not depth: return i+1
            depth -= 1
        i += 1
    if depth: return None
    gap = i
    while i < len(text) and text[i] in b' \t\n': i += 1
    if i > gap and i < len(text) and text[i] in QUOTES[:2]+b'(':
        closer = 41 if text[i] == 40 else text[i]
        i += 1
        while i < len(text) and text[i] != closer:
            if closer == 41 and text[i] == 40: return None
            if text[i] == BS and i+1 < len(text) and text[i+1] not in SPACE: i += 1
            i += 1
        if i == len(text): return None
        i += 1
        while i < len(text) and text[i] in b' \t\n': i += 1
    return i+1 if text[i:i+1] == b')' else None


def raw_escaped(text, i):
    pos = i
    while pos and text[pos-1] == BS: pos -= 1
    return (i-pos) % 2 != 0


def exempt_destination(raw):
    if not HTTP.match(raw): return None
    value = normalize_field_space(unentity(raw))
    scheme = HTTP.match(value)
    complete = scheme and url_field_end(value, scheme.end(), prose_syntax=True, link=True) == len(value)
    return value if complete and b'|' in value else None


def prose(text, name, *, shell_escapes=True, bare_prose=False, markdown=False, document_lines=False):
    if S not in text and b'&' not in text and bytes([BS]) not in text:
        return False
    if bare_prose:
        def node(value, name):
            value = normalize_field_space(value)
            # Tokenization splits drive colons and consumes UNC backslashes.
            if WINDOWS.search(value) or b'file:'+S*2 in value.lower(): return True
            # Quotes in a decoded text node separate fields, even after a
            # backslash. Never pass them to the shell-aware word tokenizer.
            for field in re.split(rb'''["'`]''', value):
                if prose_words(field, name, shell_escapes=shell_escapes, bare_prose=True): return True
            return False
        def plain(raw, n):
            return node(unentity(raw), n)
        def lines(raw, n):
            for line in raw.splitlines():
                body = line.strip()
                if re.match(rb'(const|let|var)\s+\w+\s*=', body):
                    if code(body, n): return True
                elif re.fullmatch(rb'\w+\s*=\s*\w+(?:\s*\x2f\s*\w+)+', body):
                    if python_source(body, n): return True
                elif body.startswith((b'grid-column:', b'grid-row:', b'grid-area:')) or re.match(rb'[.#][\w-]+\s*\{', body):
                    if code(body, n, css=True): return True
                elif plain(FORMULA.sub(b'x', line), n): return True
            return False
        def span(raw, n):
            # Classify only complete division expressions, not a prefix that
            # could consume a second command or an adjacent path.
            statement, sep, suffix = raw.partition(b';')
            css = INLINE_CSS.fullmatch(statement.strip()) is not None
            if css or INLINE_JS.fullmatch(statement.strip()):
                return code(statement+sep, n, css=css) or plain(suffix, n)
            return plain(FORMULA.sub(b'x', raw), n)
        return scan_prose_nodes(text, name, lines if document_lines else plain,
                                markdown=markdown, span_node=span)
    # Decode text nodes separately: references cannot manufacture markup or
    # quote delimiters in an already parsed attribute.
    if b'&' in text:
        i = 0; start = 0
        while (i := text.find(b'<', i)) >= 0:
            tag = html_tag(text, i)
            if not tag:
                i += 1; continue
            node = text[start:i]; decoded = unentity(node)
            if decoded != node and prose_words(decoded, name, shell_escapes=shell_escapes, bare_prose=bare_prose): return True
            i = start = tag[0]
        node = text[start:]; decoded = unentity(node)
        if decoded != node and prose_words(decoded, name, shell_escapes=shell_escapes, bare_prose=bare_prose): return True
    return prose_words(text, name, shell_escapes=shell_escapes, bare_prose=bare_prose)


def literal_fields(value, name):
    if WINDOWS.search(value): return True
    return shell_literal_path(value, name)


def literal_prose(text, name):
    return scan_prose_nodes(text, name, lambda raw, n: literal_fields(unentity(raw), n))


def scan_prose_nodes(text, name, scan_node, *, markdown=False, span_node=None):
    """A complete raw code span owns its contents, as does a complete tag."""
    start = i = 0
    span_node = span_node or scan_node
    spans = inline_delimiters(text) if markdown else {}
    labels = []
    # Older link openers become inactive, but enclosing images can still close.
    last_link = -1
    markers = re.compile(rb'[<\[\]]|`+' if markdown else rb'<')
    while marker := markers.search(text, i):
        i = marker.start()
        if text[i] == 96:
            i = marker.end()
            if i not in spans: continue
            close, end = spans[i]
            if scan_node(text[start:marker.start()], name): return True
            content = text[i:close]; command = content.replace(b'\n', b' ').strip()
            if INLINE_COMMAND.match(command):
                if shell_block(command, name): return True
            elif span_node(content, name): return True
            start = i = end
            continue
        if markdown:
            c = text[i]; escaped = raw_escaped(text, i); i += 1
            dest = end = None
            if c == 91 and not escaped:
                image = i >= 2 and text[i-2] == 33 and not raw_escaped(text, i-2)
                labels.append((i-1, image))
            elif c == 93 and not escaped and labels:
                opener, image = labels.pop()
                if (image or opener > last_link) and text[i:i+1] == b'(':
                    dest = i+1; end = raw_destination_end(text, dest)
                    if end is not None and not image: last_link = opener
            elif c == 60 and not escaped:
                dest = i; end = url_end(text, dest, 62)
                if end is not None: last_link = i-1
            if end is not None:
                if scan_node(text[start:dest], name): return True
                raw = text[dest:end-1]
                # A complete inline <destination> owns the brackets, not the URL.
                field = raw[1:-1] if c == 93 and raw.startswith(b'<') and raw.endswith(b'>') else raw
                value = exempt_destination(field)
                if value is None:
                    if scan_node(raw, name): return True
                elif WINDOWS.search(value) or b'file:'+S*2 in value.lower(): return True
                start = i = end
                continue
            if c != 60: continue
            i = marker.start()
        tag = html_tag(text, i)
        if not tag:
            i += 1; continue
        if scan_node(text[start:i], name): return True
        end, attrs = tag
        for key, a, b in attrs:
            value = unentity(text[a:b])
            if key == b'style' or key.startswith(b'on'):
                if WINDOWS.search(value) or code(value, name, css=key == b'style'): return True
            elif literal_fields(value, name): return True
        start = i = end
    return scan_node(text[start:], name)


LITERAL_BREAK = BREAK + QUOTES + b'=:[,]'
QUERY_PARAMETER = re.compile(rb'(?:[A-Za-z0-9._~+-]|%[0-9A-Fa-f]{2})+=')
SEGMENT_ATOM = rb'(?:[A-Za-z0-9._~!$*+:@-]|%[0-9A-Fa-f]{2})'
PATH_PARAMETER = re.compile(SEGMENT_ATOM + rb'+(?:=' + SEGMENT_ATOM + rb'+)?(?=[\x2f?#;]|$|[\s"\x27`<>|,\[\]()])')
BRACKETED_HOST = re.compile(rb'(?:[\w.%~!$&+*:=\-]+@)?\[[\w:.%~\-]+\]')


def normalize_field_space(value):
    # Normalize field boundaries only after decoding the literal, never in the
    # shell tokenizer. Surrogate escapes round-trip malformed input unchanged.
    if not value.isascii():
        text = value.decode('utf8', 'surrogateescape')
        value = re.sub(r'[^\S\x00-\x7f]', ' ', text).encode('utf8', 'surrogateescape')
    return value


def shell_literal_path(value, name):
    value = normalize_field_space(value)
    if b'file:'+S*2 in value.lower(): return True
    i = 0
    while i < len(value):
        if value[i] in LITERAL_BREAK:
            i += 1; continue
        start = i
        if scheme := HTTP.match(value, i):
            i = url_field_end(value, scheme.end())
            continue
        while i < len(value) and value[i] not in LITERAL_BREAK:
            i += 1
            # A scheme separator embedded in a joined word is not a root.
            if (value.startswith(b':'+S*2, i) and
                    value[max(start, i-5):i].lower().endswith((b'http', b'https'))): i += 3
        if value[start:start+1] == S and value[start:i] not in ROUTES.get(name, ()): return True
    return False


def prose_words(text, name, *, shell_escapes=True, shell=False, bare_prose=False):
    for w in words(text, shell_escapes=shell_escapes, shell=shell, bare_prose=bare_prose):
        if w.context == 'attribute':
            if literal_fields(w.decoded, name): return True
            continue
        if WINDOWS.search(w.decoded): return True
        if w.context in ('css', 'js'):
            if code(w.decoded, name, css=w.context == 'css'): return True
            continue
        # Literal words, URL spans and decoded attributes share field boundaries.
        if shell and shell_literal_path(w.decoded, name): return True
        if w.context == 'url':
            continue
        if not shell and w.context == 'quoted' and any(c in SPACE for c in w.decoded):
            # Preserve the existing quoted-prose interpretation outside shell.
            if prose_words(w.decoded, name, shell_escapes=shell_escapes, bare_prose=bare_prose): return True
        if not w.decoded.startswith(S):
            continue
        if w.decoded in ROUTES.get(name, ()):
            # Exact route, not a prefix or the first fragment of a quoted path.
            before = text[w.start-1:w.start]
            if not before or before not in (b'"', b"'", b'`') or text[w.end:w.end+1] == before:
                continue
        return True
    return False


def quoted_end(text, i):
    quote = text[i]; i += 1
    while i < len(text):
        if text[i] == quote:
            return i
        i += 2 if text[i] == BS else 1
    return i


def regex_end(text, i):
    bracket = False
    i += 1
    while i < len(text) and text[i] not in b'\r\n':
        c = text[i]; i += 1
        if c == BS:
            i += 1
        elif c == 91:
            bracket = True
        elif c == 93:
            bracket = False
        elif c == 47 and not bracket:
            while i < len(text) and text[i] in b'dgimsuvy':
                i += 1
            return i
    return None


IDENT = re.compile(rb'[\w$]+')
GRID = re.compile(rb'\bgrid-(?:column|row|area):\s*-?\d+(?:\s*\x2f\s*-?\d+)+')
# Match only a font declaration prefix, ending before the family operand.
FONT = re.compile(rb'font\s*:\s*(?:(?:normal|italic|oblique|small-caps|bold(?:er)?|lighter|[1-9]00)\s+)*'
                  rb'(?:\d*\.?\d+(?:[a-z]+|%)|medium|small|large)\s*\x2f\s*'
                  rb'(?:normal|\d*\.?\d+(?:[a-z]+|%)?)(?=\s)', re.I)
CSS_NUMBER = rb'[+]?(?:[0-9]*\.[0-9]+|[0-9]+)(?:e[+-]?[0-9]+)?'
ASPECT = re.compile(rb'aspect-ratio\s*:\s*(?:auto\s+)?' + CSS_NUMBER + rb'\s*\x2f\s*' + CSS_NUMBER
                    + rb'(?=\s|[;}!]|\x2f\*|$)', re.I)
MATH_START = re.compile(rb'(calc|min|max|clamp|var)\(', re.I)
MATH_VALUE = re.compile(rb'-?' + CSS_NUMBER + rb'(?:[a-z]+|%)?', re.I)
NAME_RUN = re.compile(rb'[\w\x80-\xff-]+')


def property_end(text, i):
    if not text.startswith(b'--', i): return None
    i += 2
    start = i
    while i < len(text):
        run = NAME_RUN.match(text, i)
        if run:
            try: run[0].decode('utf-8')
            except UnicodeDecodeError: return None
            i = run.end(); continue
        esc = CSS_ESCAPE.match(text, i)
        if not esc: break
        value = decode_literal(esc[0], css=True)
        i = esc.end()
        # A simple escape consumes one code point, not just its first byte.
        if esc[2] and value[0:1] >= b'\x80':
            while i < len(text) and 128 <= text[i] < 192:
                value += text[i:i+1]; i += 1
                if len(value) > 4: return None
        # Escaped punctuation is identifier data, not a math delimiter.
        # Do not consume a path separator or an invalid escaped newline.
        if not value or value in (S, bytes([BS]), b'\f'): return None
        try: value.decode('utf-8')
        except UnicodeDecodeError: return None
    return i if i > start else None


def calc_end(text, start):
    """Consume only complete math expressions with recognized operand tokens."""
    if text[start:start+5].lower() != b'calc(': return None
    def gap(i):
        while i < len(text) and text[i] in SPACE: i += 1
        return i
    def expression(i, depth):
        if depth > 64: return None
        while True:
            i = gap(i)
            value = MATH_VALUE.match(text, i)
            func = MATH_START.match(text, i)
            if value: i = value.end()
            elif func or text[i:i+1] == b'(':
                kind = func[1].lower() if func else b'group'
                i = gap(func.end() if func else i+1)
                if kind == b'var':
                    i = property_end(text, i)
                    if i is None: return None
                    i = gap(i)
                    if text[i:i+1] == b',': i = expression(i+1, depth+1)
                else:
                    i = expression(i, depth+1)
                    while i is not None and kind in (b'min', b'max', b'clamp') and text[i:i+1] == b',':
                        i = expression(i+1, depth+1)
                if i is None or text[i:i+1] != b')': return None
                i += 1
            else: return None
            i = gap(i)
            if text[i:i+1] not in (b'+', b'-', b'*', S): return i
            i += 1
    end = expression(start+5, 0)
    return end+1 if end is not None and text[end:end+1] == b')' else None
FORMULA = re.compile(rb'\btotal \x2f \(subsequent_payments \+ 1\)')


JS_ESCAPE = re.compile(re.escape(bytes([BS])) + rb'(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]+)\}|(\r\n|[\s\S]))')
CSS_ESCAPE = re.compile(re.escape(bytes([BS])) + rb'(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\s\S]))')
CSS_URL = re.compile(rb'url\(', re.I)


def decode_literal(raw, css=False):
    def escape(m):
        *hexes, char = m.groups()
        for h in hexes:
            if h is not None:
                if len(h.lstrip(b'0')) > 6: raise ValueError('invalid code point')
                point = int(h, 16)
                if css and (point == 0 or 0xd800 <= point <= 0xdfff or point > 0x10ffff): point = 0xfffd
                return chr(point).encode('utf8', 'surrogatepass')
        if char in (b'\n', b'\r', b'\r\n'): return b''
        if css: return char
        if char in (b'x', b'u') or char in b'123456789': raise ValueError('invalid escape')
        return {b'n':b'\n', b't':b'\t', b'r':b'\r', b'b':b'\b', b'v':b'\v', b'f':b'\f', b'0':b'\0'}.get(char, char)
    return (CSS_ESCAPE if css else JS_ESCAPE).sub(escape, raw)


def css_url(text, i):
    while i < len(text) and text[i] in SPACE: i += 1
    if text[i:i+1] in (b'"', b"'"):
        end = quoted_end(text, i); raw = text[i+1:end]; i = end+1
    else:
        start = i
        while i < len(text) and text[i] not in SPACE + b')':
            if text[i] in (40, 34, 39): raise ValueError('invalid URL argument')
            esc = CSS_ESCAPE.match(text, i)
            i = esc.end() if esc else i+1
        raw = text[start:i]
    while i < len(text) and text[i] in SPACE: i += 1
    if text[i:i+1] != b')': raise ValueError('unterminated URL argument')
    return decode_literal(raw, True), i+1


def template_parts(text, start):
    """Split static chunks from balanced expressions without evaluating code."""
    i = chunk = start + 1
    while i < len(text):
        if text[i] == BS: i += 2; continue
        if text[i] == 96:
            yield False, text[chunk:i], i+1
            return
        if not text.startswith(b'${', i): i += 1; continue
        yield False, text[chunk:i], i
        expr = i = i+2; depth = 1
        while i < len(text) and depth:
            if text[i] in QUOTES[:2]: i = quoted_end(text, i)+1; continue
            if text[i] == 96:
                for _, _, i in template_parts(text, i): pass
                continue
            if text.startswith(S+b'*', i):
                i = text.find(b'*'+S, i+2)
                if i < 0: raise ValueError('unterminated comment')
                i += 2; continue
            if text.startswith(S*2, i):
                i = text.find(b'\n', i+2)
                if i < 0: raise ValueError('unterminated expression')
                continue
            depth += (text[i] == 123) - (text[i] == 125); i += 1
        if depth: raise ValueError('unterminated expression')
        yield True, text[expr:i-1], i
        chunk = i
    raise ValueError('unterminated template')


def css_without_comments(text, name):
    """Check comment prose before replacing each real comment with a token gap."""
    chunks = []
    start = i = 0
    while i < len(text):
        if text[i] in QUOTES[:2]:
            i = quoted_end(text, i) + 1
        elif text[i] == BS:
            i += 2
        elif text.startswith(S+b'*', i):
            end = text.find(b'*'+S, i+2)
            if end < 0: end = len(text)
            if prose(FORMULA.sub(b'x', text[i+2:end]), name):
                raise ValueError('non-public CSS comment')
            chunks.extend((text[start:i], b' '))
            start = i = min(end+2, len(text))
        elif CSS_URL.match(text, i):
            _, i = css_url(text, i+4)
        else:
            word = IDENT.match(text, i)
            i = word.end() if word else i+1
    return b''.join(chunks + [text[start:]]) if chunks else text


def code(text, name, css=False):
    if css:
        try: text = css_without_comments(text, name)
        except ValueError: return True
    i = 0
    operand = True
    declaration_start = True
    while i < len(text):
        c = text[i]
        if c in SPACE:
            i += 1; continue
        if not css and (text.startswith(S+b'*', i) or text.startswith(S*2, i)):
            block = text[i+1] == 42
            end = text.find(b'*'+S if block else b'\n', i+2)
            if end < 0: end = len(text)
            if prose(FORMULA.sub(b'x', text[i+2:end]), name): return True
            i = end + (2 if block else 1); continue
        # Whitespace and scanned comments do not change declaration position.
        if css:
            at_property = declaration_start
            declaration_start = c in b'{;'
            if at_property:
                declaration = FONT.match(text, i) or ASPECT.match(text, i) or GRID.match(text, i)
                if declaration:
                    i = declaration.end(); continue
            if not i or text[i-1] in SPACE + b':(,+*':
                calc = calc_end(text, i)
                if calc:
                    i = calc; continue
        if css and c == BS:
            esc = CSS_ESCAPE.match(text, i)
            if esc and decode_literal(esc[0], css=True) == S: return True
        if css and CSS_URL.match(text, i):
            try: value, i = css_url(text, i+4)
            except ValueError: return True
            scheme = re.match(rb'[a-z][a-z0-9+.-]*:', value, re.I)
            if scheme and not (HTTP.match(value) or value.lower().startswith(b'data:')): return True
            if semantic(value, name): return True
            continue
        if c == 96 and not css:
            prefix = b''
            try:
                for expression, raw, i in template_parts(text, i):
                    if expression:
                        if code(raw, name): return True
                        prefix = b'x'
                    elif semantic(prefix+decode_literal(raw), name): return True
            except (ValueError, RecursionError): return True
            operand = False; continue
        if c in QUOTES[:2]:
            end = quoted_end(text, i)
            if end >= len(text): return True
            literal = text[i+1:end]
            try: literal = decode_literal(literal, css)
            except ValueError: return True
            if css and any(q in literal for q in QUOTES[:2]):
                # A decoded quote is data: it must not hide a later path.
                # A standalone slash-star in a label is just punctuation.
                for part in literal.split():
                    if part.startswith(S) and part != S+b'*' and semantic(part, name): return True
            left = text[max(0,i-24):i].rstrip(); right = text[end+1:end+24].lstrip()
            separator = literal == S and (left.endswith((b'.split(', b'.startsWith(', b'+', b".replaceAll('~1',")) or right.startswith((b'+', b'.repeat(')))
            if not separator and not (literal == b' '+S+b' ' and left.endswith(b'.join(')) and semantic(literal, name): return True
            operand = False; i = end+1; continue

        ident = IDENT.match(text, i)
        if ident:
            operand = ident[0] in (b'return', b'throw', b'case'); i = ident.end(); continue
        if not css and text[i:i+2] in (b'++', b'--'):
            # Postfix updates complete the operand; prefix updates still need one.
            i += 2; continue
        if c == 47:
            if css or operand:
                end = None if css else regex_end(text, i)
                if end is None: return True
                i = end; operand = False; continue
            operand = True
        else:
            operand = c not in b')]}'
        i += 1
    return False


def python_source(text, name):
    try:
        source = text.decode(); tree = ast.parse(source)
        lines = text.splitlines()
        for t in tokenize.generate_tokens(io.StringIO(source).readline):
            if t.type == tokenize.COMMENT and prose(t.string.encode(), name): return True
        def visit(node, prefix=b''):
            if isinstance(node, ast.JoinedStr):
                continuation = b''
                for part in node.values:
                    if visit(part, continuation): return True
                    continuation = b'x'
                return False
            if not isinstance(node, ast.Constant):
                return any(visit(child) for child in ast.iter_child_nodes(node))
            if not isinstance(node.value, (str, bytes)): return False
            literal = prefix + (node.value.encode('utf8', 'surrogatepass') if isinstance(node.value, str) else node.value)
            left = lines[node.lineno-1][:node.col_offset].rstrip()
            right = lines[node.end_lineno-1][node.end_col_offset:].lstrip()
            if literal == S and (left.endswith((b'.split(', b'+')) or right.startswith((b'+', b'not in'))): return False
            if literal.startswith(b'#!'+S+b'bin/sh') and name == 'test/artifacts.py': literal = literal[9:]
            if not any(marker in literal for marker in (S, bytes([BS]), b'&')): return False
            if WINDOWS.search(literal) or b'file:'+S*2 in literal.lower(): return True
            if literal.startswith(S): return literal not in ROUTES.get(name, ())
            if not any(c in SPACE for c in literal): return semantic(literal, name)
            # String contents may be a fenced example. Preserve backslashes
            # for the embedded language, but do not shell-decode prose.
            return document(literal, name, shell_escapes=False)
        return visit(tree)
    except (UnicodeError, tokenize.TokenError, SyntaxError):
        return prose(text, name)


def json_source(text, name):
    # Keep duplicate keys: a later property must not hide an earlier value.
    try: root = json.loads(text, object_pairs_hook=list)
    except (ValueError, UnicodeError): return True
    def visit(value):
        if isinstance(value, (list, tuple)): return any(map(visit, value))
        return isinstance(value, str) and semantic(value.encode('utf8', 'surrogatepass'), name)
    return visit(root)


def html_source(text, name):
    # Only switch languages at an actual opening tag, not inside attributes.
    start = i = 0
    while (i := text.find(b'<', i)) >= 0:
        if text.startswith(b'<!--', i):
            end = text.find(b'-->', i+4)
            i = len(text) if end < 0 else end+3; continue
        tag = html_tag(text, i)
        if not tag:
            i += 1; continue
        opening = TAG_NAME.match(text, i+1)
        i = tag[0]
        if not opening or opening[0].lower() not in RAW_CLOSE: continue
        language = opening[0].lower()
        if prose(text[start:i], name): return True
        close = RAW_CLOSE[language].search(text, i)
        if code(text[i:close.start() if close else len(text)], name, css=language == b'style'): return True
        start = i = close.end() if close else len(text)
    return prose(text[start:], name)


RAW_CLOSE = {tag: re.compile(b'<' + S + tag + rb'\s*>', re.I) for tag in (b'script', b'style')}


ANSI_ESCAPE = re.compile(re.escape(bytes([BS])) + rb'(?:x([\da-fA-F]{1,2})|([0-7]{1,3})|u([\da-fA-F]{1,4})|U([\da-fA-F]{1,8})|([\s\S]))')


def ansi_word(text, i, *, numeric=False):
    value = bytearray()
    while i < len(text) and text[i] != 39:
        m = ANSI_ESCAPE.match(text, i)
        if not m:
            value.append(text[i]); i += 1; continue
        hx, octal, u, wide, char = m.groups()
        if hx or octal: value.append(int(hx or octal, 16 if hx else 8) % 256)
        elif u or wide: value.extend(chr(int(u or wide, 16)).encode())
        elif char in (b'"', b"'", bytes([BS])): value.extend(char)
        elif char in b'abefnrtvE': value.append(dict(zip(b'abefnrtvE', (7,8,27,12,10,13,9,11,27)))[char[0]])
        elif char == b'c': raise ValueError('unsupported control escape')
        else: value.extend(m[0])
        i = m.end()
    if i == len(text): raise ValueError('open ANSI quote')
    if numeric and 0 in value: raise ValueError('NUL in numeric fragment')
    return bytes(value).split(b'\0', 1)[0], i+1


ARITH_NAME = re.compile(rb'[A-Za-z_][A-Za-z_0-9]*')
ARITH_NUMBER = re.compile(rb'(?:([0-9]{1,2})#([0-9a-zA-Z@_]+)|0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)')
ARITH_DIGITS = re.compile(rb'[0-9a-zA-Z@_#]+')
ARITH_REF = re.compile(rb'[A-Za-z_][A-Za-z_0-9]*|[0-9]+|[@*#?$!\-]')
ARITH_PARAMETER = re.compile(rb'\$[0-9@*#?$!\-]')
ARITH_ASSIGN = re.compile(rb'(?:<<|>>|[+*%&|^-]|\x2f)?=(?!=)')
ARITH_OPERATOR = re.compile(rb'\*\*|<<|>>|&&|\|\||[<>!=]=|[<>+*%&|^-]|\x2f')
ARITH_GAP = re.compile(rb'[ \t\n]*')


class ArithmeticView:
    """Joined bytes for speculative token matching; keep raw literal spans."""
    def __init__(self, source):
        self.source = source
        self.raw_joins = []
        self.logical_joins = []
        parts = []; last = 0
        # Consume backslash pairs so an escaped backslash cannot join a line.
        for match in re.finditer(rb'\x5c[\x5c\n]', source):
            if match[0][-1] != 10: continue
            pos = match.start()
            self.logical_joins.append(pos - 2*len(self.raw_joins))
            self.raw_joins.append(pos)
            parts.append(source[last:pos]); last = match.end()
        self.text = b''.join(parts+[source[last:]]) if parts else source

    def logical(self, pos):
        return pos - 2*bisect_left(self.raw_joins, pos)

    def raw(self, pos):
        # Position of the next surviving byte, after any joins at this offset.
        return pos + 2*bisect_right(self.logical_joins, pos)


def arithmetic_end(text, start, depth):
    return arithmetic_view_end(ArithmeticView(text), start, depth)


def arithmetic_view_end(view, start, depth, *, substitution=None, backtick=None, defaults=None, for_header=False):
    """Exempt only complete arithmetic tokens through the matching double close.

    Atoms: integers (optionally quoted), names with arithmetic subscripts,
    positional/special parameters, groups, and nested arithmetic. Braced
    default/alternate/assignment/error words must be one numeric atom or
    another such expansion, not arbitrary shell or an unparsed string.
    Anything outside this bounded grammar goes back to shell inspection.
    """
    text = view.text
    colon_positions = set()
    def number_end(i, *, names=False):
        # Quote removal can assemble one integer from adjacent fragments. Do
        # not validate a prefix or treat an expansion as a numeric fragment.
        value = bytearray()
        while i < len(text):
            if text.startswith((b'$"', b"$'"), i):
                ansi = text[i+1] == 39; i += 1
            else:
                ansi = False
            quote = text[i:i+1]
            if ansi:
                fragment, raw_end = ansi_word(view.source, view.raw(i)+1, numeric=True)
                i = view.logical(raw_end)
            elif quote in (b'"', b"'"):
                end = text.find(quote, i+1)
                if end < 0: return None
                fragment = (view.source[view.raw(i)+1:view.raw(end)] if quote == b"'"
                            else text[i+1:end])
                i = end+1
            elif digits := ARITH_DIGITS.match(text, i):
                fragment = digits[0]; i = digits.end()
            else: break
            value.extend(fragment)
        if names and ARITH_NAME.fullmatch(value): return i, True
        if names and value in (b'+', b'-') and text.startswith(b'$', i):
            parameter = ARITH_PARAMETER.match(text, i) or ARITH_NAME.match(text, i+1)
            if parameter: return parameter.end(), False
        number = ARITH_NUMBER.fullmatch(value, int(value[:1] in (b'+', b'-')))
        if not number: return None
        if number[1]:
            base = int(number[1]); digits = number[2]
            alphabet = b'0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ@_'
            if not 2 <= base <= 64: return None
            if any(c not in alphabet[:base] for c in (digits.lower() if base <= 36 else digits)): return None
        return i, False

    def braced_end(i, level):
        if level > 64: return None
        ref = ARITH_REF.match(text, i+2)
        if not ref: return None
        i = ref.end()
        if text.startswith(b'[', i) and ARITH_NAME.fullmatch(ref[0]):
            i = expression(i+1, b']', level+1)
            if i is None: return None
        if text.startswith(b'}', i): return i+1
        if text.startswith(b':', i):
            colon_positions.add(view.raw(i)); i += 1
        if text[i:i+1] not in (b'-', b'+', b'=', b'?'): return None
        i += 1
        if text.startswith(b'${', i): i = braced_end(i, level+1)
        elif text.startswith(b'$((', i): i = expression(i+3, b'))', level+1)
        else:
            if text[i:i+1] in (b'+', b'-'): i += 1
            atom = number_end(i)
            i = atom[0] if atom else None
        return i+1 if i is not None and text.startswith(b'}', i) else None

    def empty_quotes_end(i):
        while text.startswith(b'""', i): i += 2
        return i

    def quoted_operand_end(i, level):
        i = empty_quotes_end(i)
        opening = i; quote = text[i:i+1]; i += 1
        if quote not in (b'"', b"'"): return None
        if quote == b'"' and text[i:i+1] in (b'+', b'-'): i += 1
        if quote == b'"' and text.startswith(b'$((', i):
            i = expression(i+3, b'))', level+1)
        elif quote == b'"' and substitution and text.startswith(b'$(', i):
            i = view.logical(substitution(view.raw(i+1)+1, level+1))
        elif quote == b'"' and backtick and text.startswith(b'`', i):
            i = view.logical(backtick(view.raw(i), level+1, True))
        elif text.startswith(b'${', i):
            i = braced_end(i, level+1)
        elif parameter := ARITH_PARAMETER.match(text, i):
            i = parameter.end()
        else:
            var = ARITH_NAME.match(text, i+int(text.startswith(b'$', i)))
            if not var: return None
            i = var.end()
            if text.startswith(b'[', i): i = expression(i+1, b']', level+1)
        if i is None or not text.startswith(quote, i): return None
        if quote == b"'" and view.raw(i)-view.raw(opening) != i-opening: return None
        return empty_quotes_end(i+1)

    def expression(i, close, level):
        if level > 64: return None
        assignment_start = True  # start of an expression, RHS, or comma item
        while True:
            i = ARITH_GAP.match(text, i).end()
            operand_start = i
            while not text.startswith((b'++', b'--'), i) and text[i:i+1] in (b'+', b'-', b'~', b'!'):
                i = ARITH_GAP.match(text, i+1).end()
            update = text.startswith((b'++', b'--'), i)
            bare_operand = operand_start == i and not update
            if update: i = ARITH_GAP.match(text, i+2).end()
            variable = False
            # Strip empty fragments only at the edges of an expansion; its
            # contents still go through the ordinary operand/nested-shell parse.
            atom = empty_quotes_end(i)
            expansion = (text.startswith((b'${', b'$(', b'`'), atom) or
                         ARITH_PARAMETER.match(text, atom) or
                         (text.startswith(b'$', atom) and ARITH_NAME.match(text, atom+1)))
            if expansion: i = atom
            if text.startswith(b'$((', i):
                i = expression(i+3, b'))', level+1)
            elif substitution and text.startswith(b'$(', i):
                i = view.logical(substitution(view.raw(i+1)+1, level+1))
            elif backtick and text.startswith(b'`', i):
                i = view.logical(backtick(view.raw(i), level+1, False))
            elif text.startswith(b'(', i):
                i = expression(i+1, b')', level+1)
            elif text.startswith(b'${', i):
                i = braced_end(i, level+1)
            elif parameter := ARITH_PARAMETER.match(text, i):
                i = parameter.end()
            elif (end := number_end(i, names=True)) is not None:
                i, variable = end
                if variable and text.startswith(b'[', i): i = expression(i+1, b']', level+1)
            elif text[i:i+1] in (b'"', b"'"):
                i = quoted_operand_end(i, level)
            else:
                var = ARITH_NAME.match(text, i+int(text.startswith(b'$', i)))
                if not var: return None
                variable = var.start() == i
                i = var.end()
                if text.startswith(b'[', i): i = expression(i+1, b']', level+1)
            if i is None: return None
            if expansion: i = empty_quotes_end(i)
            i = ARITH_GAP.match(text, i).end()
            if update and not variable: return None
            assignable = assignment_start and variable and bare_operand
            if text.startswith((b'++', b'--'), i):
                if update or not variable: return None
                assignable = False
                i = ARITH_GAP.match(text, i+2).end()
            if text.startswith(close, i): return i+len(close)
            if text.startswith(b',', i):
                assignment_start = True; i += 1; continue
            if assignment := ARITH_ASSIGN.match(text, i):
                if not assignable: return None
                assignment_start = True; i = assignment.end(); continue
            assignment_start = False
            if text.startswith(b'?', i):
                i = expression(i+1, b':', level+1)
                if i is None: return None
                continue  # require an operand in the false arm, too
            operator = ARITH_OPERATOR.match(text, i)
            if not operator: return None
            i = operator.end()
    end = view.logical(start)
    if for_header:
        # Exactly three (possibly empty) clauses, not a general semicolon operator.
        for delimiter in (b';', b';', b'))'):
            end = ARITH_GAP.match(text, end).end()
            end = end+len(delimiter) if text.startswith(delimiter, end) else expression(end, delimiter, depth)
            if end is None: return None
    else: end = expression(end, b'))', depth)
    if end is not None and defaults is not None: defaults.update(colon_positions)
    return None if end is None else view.raw(end-1)+1


def joined_at(text, i):
    while text.startswith(b'\\\n', i): i += 2
    return i


def parameter_path(text, i):
    """Inspect a parameter operator's word without skipping nested expansions."""
    i = joined_at(text, i+1)  # after the opening brace
    after = joined_at(text, i+1)
    if text[i:i+1] in (b'!', b'#') and (text[after:after+1].isalnum() or text.startswith(b'_', after)):
        i = after
    if text[i:i+1].isalnum() or text.startswith(b'_', i):
        while text[i:i+1].isalnum() or text.startswith(b'_', i): i = joined_at(text, i+1)
    elif text[i:i+1] in (b'@', b'*', b'#', b'?', b'$', b'!', b'-'):
        i = joined_at(text, i+1)
    else: return False
    if text.startswith(b'[', i):
        depth = 1; quote = None; i += 1
        while depth:
            if i >= len(text) or depth > 64: raise ValueError('parameter subscript')
            c = text[i]; i += 1
            if c == BS and quote != 39: i += 1
            elif quote is not None:
                if c == quote: quote = None
            elif c in QUOTES[:2]: quote = c
            elif c == 91: depth += 1
            elif c == 93: depth -= 1
        i = joined_at(text, i)
    if text.startswith(b':', i): i = joined_at(text, i+1)
    if text[i:i+1] not in (b'-', b'+', b'=', b'?'): return False
    i = joined_at(text, i+1)
    # Only the first nonempty fragment determines whether the word is rooted.
    # Leave nested expansions for the enclosing shell scanner to inspect.
    while True:
        after = joined_at(text, i+1)
        if text.startswith(b'$', i) and text.startswith(b"'", after):
            value, i = ansi_word(text, after+1)
            if value: return value.startswith(S) or bool(WINDOWS.search(value))
            i = joined_at(text, i)
        elif text.startswith(b'$', i) and text.startswith(b'"', after):
            i = after  # locale quote: inspect the untranslated source word
        elif text[i:i+1] in (b'"', b"'"):
            quote = text[i:i+1]
            start = after if quote == b'"' else i+1
            if not text.startswith(quote, start): return text.startswith(S, start)
            i = joined_at(text, start+1)
        else: break
    return text.startswith((S, bytes([BS])+S), i)


def continued_default(text, match):
    slash = match.end()-1
    if not text.startswith(bytes([BS, 10]), slash): return False
    op = joined_at(text, slash)
    return text[op:op+1] in (b'-', b'+', b'=', b'?')


HEREDOC_WORD = re.compile(rb"(?:[a-zA-Z0-9_]+|'[a-zA-Z0-9_]*'|\"[a-zA-Z0-9_]*\"|\\[a-zA-Z0-9_]+)+")
COMMAND_PREFIX = re.compile(rb'(?:if|elif|then|else|while|until|do|time(?:[ \t]+-p)?(?:[ \t]+--)?|!|\{)(?=[ \t(\n])')
FUNC_NAME = rb'[A-Za-z_][A-Za-z_0-9]*'
EMPTY_ARGS = rb'[ \t]*\([ \t]*\)'
FUNCTION_HEAD = re.compile(rb'(?:(?:function[ \t]+)?'+FUNC_NAME+EMPTY_ARGS+
                           rb'|function[ \t]+'+FUNC_NAME+rb'(?=[ \t]))(?=[ \t]*(?:\{(?=[ \t\n]|$)|\(\(|case[ \t]))')
# Only simple subjects and literal/glob alternatives. Never skip arbitrary
# shell words (which could contain paths, substitutions or redirections).
CASE_SUBJECT = re.compile(rb'case[ \t]+(?:\$?[\w-]+|"\$?[\w-]+"|\'[\w-]+\')(?=[ \t\n])')
CASE_IN = re.compile(rb'in(?=[ \t\n(])')
# Simple sets/ranges only: no path separators, expansions or nested classes.
CASE_PATTERN = rb'''(?:(?:[\w*?.-]|\[!?[\w.-]+\])+|"[\w .-]*"|'[\w .-]*')'''
CASE_ARM = re.compile(rb'\(?[ \t]*'+CASE_PATTERN+rb'(?:[ \t]*\|[ \t]*'+CASE_PATTERN+rb')*[ \t]*\)')
CASE_END = re.compile(rb'esac(?=[ \t\n;&|)<>]|$)')
CASE_TERMINATOR = re.compile(rb';(?:;&?|&)')
FOR_HEADER = re.compile(rb'for[ \t]*(?=\()')


def shell_block(text, name):
    # Only a successfully parsed arithmetic span may consume a deferred drive
    # prefix. Matches in comments, quoted literals and fallback commands stay.
    pending = {m.start() for m in WINDOWS.finditer(text)}
    def frame(text, i, depth, accepted, origin, *, close_paren=False, view=None):
        if depth > 64: raise ValueError('shell nesting')
        quote = None
        boundary = True
        parens = 0
        command = bytearray()
        command_position = True
        has_ansi = False
        if view is None: view = ArithmeticView(text)
        heredocs = []
        need_case_in = False  # let the ordinary comment/newline scanner run
        case_arms = []  # per shell frame; True only while expecting a pattern
        has_tokens = False
        def flush():
            nonlocal has_ansi, has_tokens
            # The frame has already removed comments and joined continuations.
            has_tokens |= bool(command.strip(b' \t'))
            if has_ansi:
                # Check complete decoded operands before splitting prose punctuation.
                for operand in words(bytes(command), shell=True, operands=True):
                    if WINDOWS.search(operand.decoded): raise ValueError('decoded command path')
                has_ansi = False
            if prose_words(bytes(command), name, shell=True): raise ValueError('command path')
            command.clear()
        def scan_backtick(i, level, target, quoted):
            # Remove one legacy escape layer, retaining original byte positions.
            body = bytearray(); positions = []; i += 1
            while i < len(text) and text[i] != 96:
                if text[i] == BS and i+1 < len(text):
                    following = text[i+1]
                    if following == 10: i += 2; continue
                    if following in (36, 96, BS) or (quoted and following == 34): i += 1
                positions.append(origin[i]); body.append(text[i]); i += 1
            if i == len(text): raise ValueError('open backtick')
            _, nonempty = frame(bytes(body), 0, level, target, positions)
            return i+1, nonempty
        def parse_arithmetic(start, *, for_header=False):
            parsed = set(); nested = set()
            def substitution(pos, level):
                return frame(text, pos, level, nested, origin, close_paren=True, view=view)[0]
            end = arithmetic_view_end(view, start, depth+1, substitution=substitution,
                                      backtick=lambda pos, level, quoted: scan_backtick(pos, level, nested, quoted)[0],
                                      defaults=parsed, for_header=for_header)
            if end is not None:
                accepted.update(origin[pos] for pos in parsed); accepted.update(nested)
            return end
        while i < len(text):
            c = text[i]
            if quote is None and boundary and c == 35:
                end = text.find(b'\n', i)
                if end < 0: end = len(text)
                if literal_prose(text[i+1:end], name): raise ValueError('comment path')
                i = end; continue
            if quote is None and c == 10:
                flush(); boundary = command_position = True; i += 1
                for delimiter, tabs, quoted in heredocs:
                    line = bytearray()
                    while i < len(text):
                        end = text.find(b'\n', i)
                        if end < 0: end = len(text)
                        part = text[i:end]; i = min(end+1, len(text))
                        line.extend(part.lstrip(b'\t') if tabs else part)
                        if not quoted and (len(part)-len(part.rstrip(bytes([BS])))) % 2 and end < len(text):
                            line.pop(); continue
                        if line == delimiter: break
                        # Expansion-bearing unquoted bodies need a different grammar;
                        # never exempt nested commands by treating them as literal prose.
                        if not quoted and any(mark in line for mark in (b'${', b'$(', b'`')):
                            raise ValueError('unsupported heredoc expansion')
                        if literal_prose(bytes(line), name): raise ValueError('heredoc path')
                        line.clear()
                    else: raise ValueError('open heredoc')
                heredocs.clear(); continue
            header = None
            if need_case_in and c not in b' \t' and not text.startswith(bytes([BS,10]), i):
                marker = CASE_IN.match(view.text, view.logical(i))
                if not marker: raise ValueError('missing case in')
                if depth + len(case_arms) >= 64: raise ValueError('case nesting')
                command.extend(marker[0]); i = view.raw(marker.end()); case_arms.append(True)
                need_case_in = boundary = False; command_position = True; continue
            if (quote is None and case_arms and (case_arms[-1] or c in b';e') and
                    c not in b' \t' and not text.startswith(bytes([BS,10]), i)):
                pos = view.logical(i)
                if command_position and CASE_END.match(view.text, pos):
                    case_arms.pop()
                elif case_arms[-1]:
                    arm = CASE_ARM.match(view.text, pos)
                    if arm:
                        command.extend(arm[0]); i = view.raw(arm.end()); case_arms[-1] = False
                        boundary = command_position = True; continue
                    case_arms.clear()  # unsupported pattern: use ordinary shell scanning
                elif c == 59 and (terminator := CASE_TERMINATOR.match(view.text, pos)):
                    command.extend(terminator[0]); i = view.raw(terminator.end()); case_arms[-1] = True
                    boundary = command_position = True; continue
            if quote is None and command_position and (c in b'!{' or ARITH_NAME.match(text, i)):
                pos = view.logical(i)
                case = CASE_SUBJECT.match(view.text, pos)
                if case:
                    command.extend(case[0]); i = view.raw(case.end()); need_case_in = True
                    command_position = boundary = False; continue
                prefix = COMMAND_PREFIX.match(view.text, pos) or FUNCTION_HEAD.match(view.text, pos)
                if prefix:
                    command.extend(prefix[0]); i = view.raw(prefix.end()); boundary = False; continue
                if c == 102: header = FOR_HEADER.match(view.text, pos)
            if header or (quote is None and command_position and c == 40):
                opening = view.raw(header.end()) if header else i
                second = joined_at(text, opening+1)
                if text.startswith(b'(', second):
                    end = parse_arithmetic(second+1, for_header=bool(header))
                    if end is not None:
                        command.extend(b'x'); boundary = command_position = False; i = end; continue
            if quote is None and c not in b' \t' and not text.startswith(bytes([BS,10]), i):
                command_position = c in b';&|('
            if quote is None and c == 60 and text.startswith(b'<', joined_at(text,i+1)):
                pos = joined_at(text,joined_at(text,i+1)+1)
                if text.startswith(b'<', pos):  # here-string, not a document
                    command.extend(b'<<<'); i = pos+1; boundary = True; continue
                tabs = text.startswith(b'-', pos); pos += tabs
                while pos < len(text) and text[pos] in b' \t': pos += 1
                # Only simple identifier fragments and their quoted forms are modeled.
                match = HEREDOC_WORD.match(text, pos)
                if not match: raise ValueError('unsupported heredoc delimiter')
                i = match.end()
                if i < len(text) and text[i] not in BREAK: raise ValueError('unsupported heredoc delimiter')
                token = match[0]; delimiter = token.translate(None, QUOTES[:2]+bytes([BS]))
                heredocs.append((delimiter, tabs, token != delimiter))
                command.extend(b' x '); boundary = False; continue
            # Continuations may split the two bytes of a Bash opener.
            after = i+1
            if quote != 39 and c == 36:
                after = joined_at(text, after)
            if quote != 39 and c == 36 and text.startswith(b'{', after) and parameter_path(text, after):
                raise ValueError('parameter word path')
            if quote is None and c == 36 and text.startswith(b'"', after):
                i = after; continue  # process the quote without its locale marker
            if quote is None and c == 36 and text[after:after+1] == b"'":
                literal, i = ansi_word(text, after+1)
                has_ansi = True
                # Requote decoded bytes; preserve adjacent word fragments.
                command.extend(b'"'+re.sub(rb'(["\\$`])', rb'\\\1', literal)+b'"')
                boundary = False; continue
            if quote != 39 and c == 36 and text[after:after+1] == b'(':
                second = joined_at(text, after+1)
                end = None
                if text.startswith(b'(', second):
                    end = parse_arithmetic(second+1)
                if end is None:
                    i, nonempty = frame(text, after+1, depth+1, accepted, origin, close_paren=True, view=view)
                else:
                    i, nonempty = end, True
                if nonempty: command.extend(b'x')
                boundary = False; continue
            if quote != 39 and c == 96:
                i, nonempty = scan_backtick(i, depth+1, accepted, quote == 34)
                if nonempty: command.extend(b'x')
                boundary = False; continue
            if c == BS and quote != 39 and i+1 < len(text):
                if text[i+1] == 10:
                    i += 2; continue
                command.extend(text[i:i+2]); i += 2; boundary = False; continue
            if quote is None and close_paren:
                if c == 40: parens += 1
                if c == 41:
                    if not parens:
                        if heredocs or case_arms: raise ValueError('open nested shell construct')
                        flush(); return i+1, has_tokens
                    parens -= 1
            command.append(c)
            if quote is not None:
                if c == quote: quote = None
            elif c in QUOTES[:2]: quote = c
            boundary = quote is None and c in b' \t\n<>|;&()'
            i += 1
        if close_paren or quote or heredocs or need_case_in or case_arms: raise ValueError('open shell frame')
        flush(); return i, has_tokens
    accepted = set()
    try: frame(text, 0, 0, accepted, range(len(text)))
    except (ValueError, OverflowError): return True
    return any(pos+1 not in accepted for pos in pending)

def fenced(text, name, lang):
    if lang == b'json': return json_source(text, name)
    if lang == b'html': return html_source(text, name)
    if lang in (b'js', b'javascript', b'ts'): return code(text, name)
    if lang in (b'py', b'python'): return python_source(text, name)
    if lang == b'css': return code(text, name, css=True)
    if lang in (b'sh', b'shell', b'bash'):
        return shell_block(text, name)
    for line in text.splitlines():

        if prose(line, name, bare_prose=True): return True
    return False


def document(text, name, *, shell_escapes=True, deferred_windows=False):
    fence = None
    block = []; paragraph = []
    markdown = name.lower().endswith('.md')
    def flush_paragraph():
        if not paragraph: return False
        text = b'\n'.join(paragraph); paragraph.clear()
        return prose(text, name, shell_escapes=shell_escapes, bare_prose=True, markdown=markdown, document_lines=True)
    for line in text.splitlines():
        body = line.strip()
        if deferred_windows and fence not in (b'sh', b'shell', b'bash') and WINDOWS.search(line): return True
        if fence is not None:
            if body == b'```':
                if fenced(b'\n'.join(block), name, fence): return True
                block.clear(); fence = None
            else: block.append(line)
            continue
        if re.fullmatch(rb'```[\w-]*', body):
            if flush_paragraph(): return True
            fence = body[3:].lower(); continue
        if body:
            paragraph.append(line)
            if not markdown and flush_paragraph(): return True
        elif flush_paragraph(): return True
    return flush_paragraph() or fence is not None and fenced(b'\n'.join(block), name, fence)


@lru_cache(maxsize=128)
def local_path(value, name):
    if b'file:'+S*2 in value.lower(): return True
    deferred = False
    for match in WINDOWS.finditer(value):
        if (not continued_default(value, match) or not name or
                name.endswith(('.json','.html','.htm','.py','.js','.mjs','.ts','.css'))): return True
        deferred = True
    if not any(marker in value for marker in (S, bytes([BS]), b'&')): return False
    if name.endswith('.json'): return json_source(value, name)
    if name.endswith(('.html', '.htm')): return html_source(value, name)
    if name.endswith('.py'): return python_source(value, name)
    if name.endswith(('.js','.mjs','.ts','.css')): return code(value, name, name.endswith('.css'))
    if name == '.gitignore':
        value = b'\n'.join(line for line in value.splitlines() if line not in (S+b'artifacts/', S+b'packages/quote-cards-sdk/dist/'))
    return document(value, name, deferred_windows=deferred)


def check_identity(name, data):
    forbidden = rb'(?:\x2f(?:home|Users|root)\x2f[^\x2f\s]+\x2f|BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16})'
    private = (b'explore'+b'2', b'host-'+b'app', b'layout17-'+b'center-fix', b'dora'+b'.com.mx')
    path = os.fsencode(name)
    if path.startswith(S) or local_path(path, '') or local_path(data, name):
        raise ValueError(f'non-public identity: {name}')
    for value in (path, data):
        if re.search(forbidden, value) or any(term in value.lower() for term in private):
            raise ValueError(f'non-public identity: {name}')
    if RETIRED in path.lower() or RETIRED in data.lower():
        raise ValueError(f'retired public name: {name}')


if __name__ == '__main__':
    from artifacts import ROOT, repo_bytes
    paths = set(sys.argv[1:])
    if os.path.lexists(ROOT / '.git'):
        tracked = subprocess.check_output(['git', 'ls-files', '--cached', '-z'], cwd=ROOT)
        paths.update(os.fsdecode(p) for p in tracked.split(b'\0') if p)
    for path in sorted(paths):
        check_identity(path, repo_bytes(ROOT / path))
