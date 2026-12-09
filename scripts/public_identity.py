"""Public naming policy for source paths and unpacked archive members."""
import os
import re
import subprocess
import sys

# Split the retired name so this policy can scan its own source too.
RETIRED = b'at' + b'las'


# Match complete rooted tokens, not the slash inside a relative filename.
# Template suffixes and URL authorities have a separate, non-local base.
POSIX = re.compile(rb'(?<![\w./}~-])/(?:[\w.~%-]+/)+[\w.~%-]*')
WINDOWS = re.compile(rb'(?i)(?:\b[a-z]:[\\/]|\\\\[^\\/\s]+[\\/][^\\/\s]+)')
WEB = re.compile(rb'https?://[^\s<>\x22\x27`]+', re.I)


def local_path(value, name):
    if WINDOWS.search(value) or (b'file:' + b'//') in value.lower():
        return True
    value = WEB.sub(b'URL', value)
    for m in POSIX.finditer(value):
        token = m.group()
        if name.endswith('.mjs') and re.fullmatch(rb'/[A-Za-z]+/', token) and value[m.end():m.end()+1] == b')':
            continue  # simple JS regex literal in an assertion
        if token.startswith(b'/docs/') or token == b'/example/logo.svg':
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
