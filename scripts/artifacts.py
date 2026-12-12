"""Deterministic kit layout and non-extracting archive acceptance against trusted source."""
from public_identity import check_identity
from pathlib import Path
from hashlib import sha256
from contextlib import contextmanager
import subprocess, tempfile
import gzip, io, json, os, secrets, stat, struct, tarfile, zipfile

ROOT = Path(__file__).resolve().parents[1]
PKG = ROOT / 'packages/quote-cards-sdk'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def archive_bytes(path, *, dir_fd=None):
    # No symlink following; read once before verification or installation.
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dir_fd)
    with os.fdopen(fd,'rb') as f:
        st = os.fstat(fd)
        require(stat.S_ISREG(st.st_mode) and st.st_size <= 2_000_000, 'not a bounded regular file')
        data = f.read(2_000_001)
        require(len(data) == st.st_size, 'archive changed')
        return data


@contextmanager
def repo_directory(parts):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    directory = os.open(ROOT, flags)
    try:
        for part in parts:
            require(part not in ('', '.', '..') and '/' not in part, 'invalid directory component')
            child = os.open(part, flags, dir_fd=directory)
            os.close(directory)
            directory = child
        yield directory
    finally:
        os.close(directory)


def repo_bytes(path):
    parts = path.relative_to(ROOT).parts
    with repo_directory(parts[:-1]) as parent:
        return archive_bytes(parts[-1], dir_fd=parent)


def package_path(name):
    parts = name.split('/')
    require(parts[0] == 'package' and len(parts) > 1 and
            not any(p in ('', '.', '..') for p in parts), 'invalid package path')
    return PKG.joinpath(*parts[1:])


def package_bytes(name):
    return repo_bytes(package_path(name))


VERSION = json.loads(repo_bytes(ROOT/'package.json'))['version']
KIT = 'quote-cards-' + VERSION
ZIP = KIT + '.zip'
TGZ = 'dora-quote-cards-sdk-' + VERSION + '.tgz'
OUT = ROOT / 'artifacts'


@contextmanager
def publication_directory(path, fresh=False):
    path.mkdir(mode=0o700, exist_ok=not fresh)
    directory = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        st = os.fstat(directory)
        require(st.st_uid == os.geteuid() and not st.st_mode & 0o022, 'untrusted publication directory')
        yield directory
    finally:
        os.close(directory)


def check_destination(directory, filename):
    try:
        target = os.stat(filename, dir_fd=directory, follow_symlinks=False)
    except FileNotFoundError:
        return
    require(stat.S_ISREG(target.st_mode), filename + ' is not a regular file')


def publish_file(directory, filename, data):
    tmp = '.publish-' + secrets.token_hex(16)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush(); os.fsync(stream.fileno())
        check_destination(directory, filename)
        os.replace(tmp,filename,src_dir_fd=directory,dst_dir_fd=directory)
        os.fsync(directory)
    finally:
        try: os.unlink(tmp,dir_fd=directory)
        except FileNotFoundError: pass


def inventory(kind):
    return repo_bytes(ROOT/f'audit/{kind}-allowlist.txt').decode().splitlines()


def kit_sources():
    for path in inventory('kit'):
        require(path.startswith(KIT+'/'), 'invalid kit prefix')
        name = path[len(KIT)+1:]
        require(not any(p in ('', '.', '..') for p in name.split('/')), 'invalid kit path')
        if name in ('manifest.json','SHA256SUMS'):
            continue
        if name in ('index.js','quote-cards.css','index.d.ts'):
            source = PKG / 'dist' / name
        elif name == 'README.md' or name.startswith('example/'):
            source = ROOT / 'kit' / name
        else:
            source = PKG/name
        yield name, source


BUILD_FILES = {'index.js':'src/index.js', 'quote-cards.css':'src/styles.css', 'index.d.ts':'index.d.ts'}


def build_preflight():
    inputs = {PKG/src for src in BUILD_FILES.values()}
    inputs.add(PKG/'src/validation.js')
    inputs.update(package_path(name) for name in inventory('pack'))
    inputs.update(source for _, source in kit_sources())
    for path in sorted(inputs):
        try:
            repo_bytes(path)
        except FileNotFoundError:
            if path.parent != PKG/'dist': raise
    # dist may not exist yet, but must never be a link or other non-directory.
    for path in (PKG/'dist', OUT):
        try:
            with repo_directory(path.relative_to(ROOT).parts): pass
        except FileNotFoundError: pass


def write_dist():
    import shutil
    build_preflight()
    files = {dest:repo_bytes(PKG/src) for dest,src in BUILD_FILES.items()}
    files['index.js'] += b'\n' + repo_bytes(PKG/'src/validation.js')
    with repo_directory(PKG.relative_to(ROOT).parts) as pkg:
        try: shutil.rmtree('dist', dir_fd=pkg)
        except FileNotFoundError: pass
        os.mkdir('dist', dir_fd=pkg)
        dist = os.open('dist', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=pkg)
        try:
            for dest, data in files.items():
                fd = os.open(dest, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o666, dir_fd=dist)
                with os.fdopen(fd,'wb') as stream: stream.write(data)
        finally: os.close(dist)
    with publication_directory(OUT): pass


def kit_files():
    files = {name:repo_bytes(source) for name,source in kit_sources()}
    files['manifest.json'] = (json.dumps(dict(product='Quote Cards', version=VERSION,
        module='index.js', stylesheet='quote-cards.css', declarations='index.d.ts', license='MIT', thirdPartyNotices='THIRD_PARTY-NOTICES.md'),indent=2)+'\n').encode()
    files['SHA256SUMS'] = ''.join(f'{sha256(files[n]).hexdigest()}  {n}\n' for n in sorted(files)).encode()
    return {KIT+'/'+k:v for k,v in files.items()}


def require_pack_toolchain():
    require(subprocess.check_output(['node','-v']).strip() == b'v22.15.0', 'expected Node 22.15.0')
    require(subprocess.check_output(['npm','-v']).strip() == b'10.9.2', 'expected npm 10.9.2')


def sdk_bytes():
    require_pack_toolchain()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for name in sorted(inventory('pack')):
            data = package_bytes(name)
            target = root/name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as stream:
                stream.write(data)
                os.fchmod(stream.fileno(), 0o644)
        stage = root/'package'
        for directory, _, _ in os.walk(stage):
            os.chmod(directory, 0o755)
        output = root/TGZ
        output.touch(mode=0o600, exist_ok=False)
        subprocess.run(['npm','pack','--ignore-scripts','--pack-destination',tmp], cwd=stage, check=True)
        return archive_bytes(output)


def build_kit(path):
    with zipfile.ZipFile(path,'w') as archive:
        for name,data in sorted(kit_files().items()):
            info = zipfile.ZipInfo(name, (1980,1,1,0,0,0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info,data)  # stored: independent of zlib version


def check_zip(data):
    wanted = kit_files()
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        require(sorted(archive.namelist()) == inventory('kit'), 'kit inventory')
        for entry in archive.infolist():
            expected = wanted[entry.filename]
            size = len(expected)
            require(entry.external_attr >> 16 == 0o100644 and entry.compress_type == zipfile.ZIP_STORED
                    and entry.compress_size == entry.file_size == size <= 2_000_000, 'kit storage or size')
            # ZipFile.open uses central-directory sizes; reject contradictory local metadata too.
            offset = entry.header_offset
            require(data[offset:offset+4] == b'PK\x03\x04' and entry.flag_bits == 0
                    and struct.unpack_from('<HH',data,offset+6) == (0, zipfile.ZIP_STORED)
                    and struct.unpack_from('<II',data,offset+18) == (size,size), 'kit local storage or size')
        for entry in archive.infolist():
            expected = wanted[entry.filename]
            with archive.open(entry) as stream:
                for pos in range(0,len(expected),65536):
                    chunk = expected[pos:pos+65536]
                    require(stream.read(len(chunk)) == chunk, 'kit content: '+entry.filename)
                require(stream.read(1) == b'', 'extra kit content')
            check_identity(entry.filename, expected)
    return wanted


def check_pack(data):
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as f:
        raw = f.read(4_000_001)
    require(len(raw) <= 4_000_000,'oversized tar')
    with tarfile.open(fileobj=io.BytesIO(raw),mode='r:') as archive:
        require(sorted(archive.getnames()) == inventory('pack'), 'package inventory')
        for entry in archive:
            require(entry.type == tarfile.REGTYPE and entry.mode == 0o644 and not entry.pax_headers, 'unexpected tar entry')
            expected = package_bytes(entry.name)
            require(entry.size == len(expected) and archive.extractfile(entry).read() == expected, 'package content: '+entry.name)
            check_identity(entry.name, expected)
        require(not any(raw[archive.offset:]), 'extra tar content')


if __name__ == '__main__':
    import sys
    if sys.argv[1:] == ['--preflight']:
        build_preflight()
    elif sys.argv[1:] == ['--write-dist']:
        write_dist()
    else:
        raise SystemExit('expected --preflight or --write-dist')
