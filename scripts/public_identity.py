"""Public naming policy for source paths and unpacked archive members."""
import io
import os
import re
import subprocess
import sys
import tokenize

# Split the retired name so this policy can scan its own source too.
RETIRED = b'at' + b'las'


HTML_TAGS = set(b'body h1 head html main p pre script section style title'.split())
ROUTES = {
    'test/browser.test.mjs': {b'/' + tail for tail in (b'probe', b'index.js', b'quote-cards.css')},
    'test/kit-browser.mjs': {b'/' + b'example/logo.svg'},
    'test/artifacts.py': {b'/' + b'docs/integration/sdk'},
}
WINDOWS = re.compile(rb'(?i)(?:\b[a-z]:[\\/]|\\\\[^\\/\s]+[\\/][^\\/\s]+)')
# Consume a complete enclosed HTTP word before considering its punctuation.
# Bare URLs instead end at shell controls. Percent escapes are ordinary bytes.
HTTP = rb'https?:\x2f\x2f'
URL = (b'<' + HTTP + rb'[^\s<>\x00]+>|' +
       rb'\]\(' + HTTP + rb'[^\s<>()\x00]+\)|' +
       rb'(?P<q>[\x22\x27`])' + HTTP + rb'(?:(?!(?P=q))[^\s<>\x00])+(?P=q)|' +
       HTTP + rb'(?:\x5c[^\r\n\x00]|[^\x5c\s<>\x22\x27`;|&()\x00])+')
SLASH = bytes([47])
EDGE = rb'(?<![^\s\x00\x22\x27`(=:\[,<>|;&])'
START = re.compile(URL + rb'|<\x2f(?:' + b'|'.join(sorted(HTML_TAGS)) + rb')>|' + EDGE + rb'(?P<root>\x2f)', re.I)
WORD = re.compile(rb'[^\s\x00\x22\x27`<>|;&()]+')
# A bounded expression grammar, not a list of shell commands. Only skip the
# operator/literal itself; following shell words still need classification.
REGEX = rb'\x2f(?:\x5c[^\r\n]|\[(?:\x5c.|[^\]\x5c\r\n])*\]|[^\x2f\[\x5c\r\n])+\x2f[gimsuy]*(?=[).,;}])'
JS_EXPR = re.compile(rb'(?:=\s*|&&\s*|,\s*|search\(|matchAll\(|name:\s*|replace\()' + REGEX)
DIVISION = re.compile(rb'(?:grid-(?:column|row|area):\s*\d+(?:\s*\x2f\s*-?\d+)+|\b(?:const|let|var)\s+\w+\s*=\s*\w+\s+\x2f\s+\w+|\btotal \x2f \(subsequent(?:_payments)? \+ 1\))')


def syntax_line(line, name):
    if name.endswith(('.mjs', '.js')) or b'const ' in line:
        line = JS_EXPR.sub(b'x', line)
    line = DIVISION.sub(b'x', line)
    if name.endswith(('.py', '.js', '.mjs')):
        line = re.sub(rb'(?<=number) \x2f (?=\d)', b'x', line)
        line = re.sub(rb'([\x22\x27])\x2f\1(?=\s*(?:[+.)\],:]|not in))', b'x', line)
        line = line.replace(b"join(' " + SLASH + b" ')", b'x')
    return line


def python_operators(value):
    # Pathlib joins are Python operators, including between string literals.
    # Tokenize before masking: a shell example inside a string is still data.
    try:
        lines = value.decode().split('\n')
        operators = list(tokenize.generate_tokens(io.StringIO(value.decode()).readline))
    except (UnicodeError, tokenize.TokenError, SyntaxError):
        return value
    for token in operators:
        if token.type == tokenize.OP and token.string == chr(47):
            row, col = token.start
            line = lines[row-1]
            lines[row-1] = line[:col] + 'x' + line[col+1:]
    return '\n'.join(lines).encode()


def local_path(value, name):
    if WINDOWS.search(value) or (b'file:' + SLASH * 2) in value.lower():
        return True
    if name.endswith('.py') and b'\n' in value:
        value = python_operators(value)
    for raw in value.split(b'\n'):
        line = syntax_line(raw, name)
        for match in START.finditer(line):
            if match.lastgroup != 'root':
                continue
            token = WORD.match(line, match.start())[0]
            before = line[match.start()-1:match.start()]
            after = line[match.start()+len(token):]
            if token in ROUTES.get(name, ()) and (before not in (b'"', b"'", b'`') or after.startswith(before)):
                continue
            if name == '.gitignore' and token == line and token in (SLASH+b'artifacts/', SLASH+b'packages/quote-cards-sdk/dist/'):
                continue
            if name == 'test/artifacts.py' and token == SLASH+b'bin/sh':
                continue
            if token == SLASH*2 and name.endswith(('.js', '.mjs', '.ts', '.md')) and not line[:match.start()].strip():
                continue  # standalone line-comment marker; scan the comment body
            if token in (SLASH+b'*', SLASH+b'**', SLASH*2) and name.endswith(('.css','.ts','.mjs','.js')):
                continue
            return True
    return False


def check_identity(name, data):
    forbidden = (rb'(?:\x2f(?:home|Users|root)\x2f[^\x2f\s]+\x2f|BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16})')
    private = (b'explore' + b'2', b'host-' + b'app', b'layout17-' + b'center-fix', b'dora' + b'.com.mx')
    if name.startswith('/'):
        raise ValueError(f'non-public identity: {name}')
    for value in (os.fsencode(name), data):
        if local_path(value, name) or re.search(forbidden, value) or any(term in value.lower() for term in private):
            raise ValueError(f'non-public identity: {name}')
    if RETIRED in os.fsencode(name).lower() or RETIRED in data.lower():
        raise ValueError(f'retired public name: {name}')


if __name__ == '__main__':
    from artifacts import ROOT, repo_bytes
    paths = set(sys.argv[1:])  # full source walk, also works in exported snapshots
    if os.path.lexists(ROOT / '.git'):
        tracked = subprocess.check_output(['git', 'ls-files', '--cached', '-z'], cwd=ROOT)
        paths.update(os.fsdecode(p) for p in tracked.split(b'\0') if p)
    for path in sorted(paths):
        check_identity(path, repo_bytes(ROOT / path))
