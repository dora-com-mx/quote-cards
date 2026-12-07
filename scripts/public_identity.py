"""Public naming policy for source paths and unpacked archive members."""
import os
import subprocess
import sys

# Split the retired name so this policy can scan its own source too.
RETIRED = b'at' + b'las'


def check_identity(name, data):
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
