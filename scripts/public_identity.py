"""Public naming policy for source paths and unpacked archive members."""
import os
import re
import subprocess
import sys

# Split the retired name so this policy can scan its own source too.
RETIRED = b'at' + b'las'


# Match complete rooted tokens, not the slash inside a relative filename.
# Template suffixes and URL authorities have a separate, non-local base.
POSIX = re.compile(rb'(?<![\w./}~+@$#^\x80-\xff-])/(?:[\w.~%+@$&#^\x80-\xff-]+/)+[\w.~%+@$&#^\x80-\xff-]*')
# A terminal path component needs no second slash. Bound the token to avoid
# treating arithmetic and relative path components as roots. Shell operators
# can introduce a new word without intervening whitespace.
ROOT_FILE = re.compile(rb'(?:^|(?<=[\s\x00\x22\x27`(=:\[,<>|;&]))(\x2f[^/\s\x00\x22\x27`<>]+)(?=$|[\x00\s\x22\x27`<>])', re.M)
# Quoted components can also contain whitespace, delimiters and punctuation.
QUOTED_ROOT = re.compile(rb"""(["'`])(\x2f(?:(?!\1)[^\r\n\x00])+)\1""")
HTML_TAGS = set(b'body h1 head html main p pre script section style title'.split())
ROUTES = {
    'test/browser.test.mjs': {b'/' + tail for tail in (b'probe', b'index.js', b'quote-cards.css')},
    'test/kit-browser.mjs': {b'/' + b'example/logo.svg'},
    'test/artifacts.py': {b'/' + b'docs/integration/sdk'},
}
WINDOWS = re.compile(rb'(?i)(?:\b[a-z]:[\\/]|\\\\[^\\/\s]+[\\/][^\\/\s]+)')
# A quoted URL can contain literal punctuation; an unquoted shell word
# ends at a control operator. Keep those operators visible to path checks.
WEB = re.compile(rb"""(["'])https?://[^\s<>"'`]+\1|https?://[^\s<>"'`;|&()]+""", re.I)
# Require a complete shell word. Infix division (including grid tracks) and
# language string literals used to construct paths are not shell operands.
ROOT_WORD = rb"""(?:\x2f|"\x2f"|'\x2f'|`\x2f`)"""
LONE_ROOT = re.compile(
    rb'(?:^|(?<=[\s=<>|;&]))' + ROOT_WORD + rb'(?=[ \t]*(?:$|[\x00<>|;&)]))'
    rb'|(?:^|(?<=[\s;|&(]))(?:cd|pushd|ls|cat|stat|du|df|find)\s+' + ROOT_WORD + rb'(?=\s|$|[<>|;&)])'
    rb'|(?<!\x5c)\(\x2f(?=\s|\))'
    rb'|[=<>][ \t]*' + ROOT_WORD + rb'(?=\s|$|[<>|;&)])', re.M)


def local_path(value, name):
    if WINDOWS.search(value) or (b'file:' + b'/' * 2) in value.lower():
        return True
    value = WEB.sub(b'URL', value)
    if LONE_ROOT.search(value):
        return True
    for quoted in QUOTED_ROOT.finditer(value):
        token = quoted[2]
        if token not in ROUTES.get(name, ()):
            return True
    for m in ROOT_FILE.finditer(value):
        token = m[1]
        if token in ROUTES.get(name, ()):
            continue
        if token in (b'/' + b'*', b'/' + b'**') and name.endswith(('.css', '.ts')):
            continue  # block comment opening
        if name.endswith('index.js') and value[m.start():].startswith(
                ('/' + '^[A-Za-zÀ-ÖØ-öø-ÿ ]+$' + '/' + '.test(name.textContent)').encode()):
            continue  # renderer's name-character regex
        if m.start() and value[m.start()-1:m.start()] == b'<' and value[m.end():m.end()+1] == b'>' and token[1:] in HTML_TAGS:
            continue  # HTML end tag
        # A regex argument in the test sources, not a pathname in a string.
        prefix = value[value.rfind(b'\n', 0, m.start())+1:m.start()]
        if name.startswith('test/') and name.endswith('.mjs') and token == b'/' + b');' and b'assert.match(' in prefix:
            continue  # trailing slash of a regex assertion
        if name.startswith('test/') and name.endswith('.mjs') and re.search(
                rb'(?:assert\.(?:match|doesNotMatch)\(.*?,\s*|matchAll\(|name:\s*)$', prefix):
            continue
        return True
    for m in POSIX.finditer(value):
        token = m.group()
        if name.endswith('.mjs') and re.fullmatch(b'/' + rb'[A-Za-z]+/', token) and value[m.end():m.end()+1] == b')':
            continue  # simple JS regex literal in an assertion
        if token in ROUTES.get(name, ()):
            continue  # supported origin-relative web assets
        if name == '.gitignore' and token in (b'/' + b'artifacts/', b'/' + b'packages/quote-cards-sdk/dist/'):
            continue  # repository-root ignore rules
        if name == 'test/artifacts.py' and token == b'/' + b'bin/sh':
            continue  # fixture interpreter
        return True
    return False


def check_identity(name, data):
    forbidden = (rb'(?:/(?:home|Users|root)/[^/\s]+/|BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16})')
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
