"""Public naming policy for source paths and unpacked archive members."""
import os
import re
import subprocess
import sys

# Split the retired name so this policy can scan its own source too.
RETIRED = b'at' + b'las'


def check_identity(name, data):
    forbidden = (rb'(?:/(?:home|Users|root)/[^/\s]+/|BEGIN [A-Z ]*PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[A-Z0-9]{16})')
    private = (b'explore2-card-' + b'layout17-packet', b'layout17-' + b'center-fix', b'dora' + b'.com.mx')
    for value in (os.fsencode(name), data):
        if re.search(forbidden, value) or any(term in value.lower() for term in private):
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
