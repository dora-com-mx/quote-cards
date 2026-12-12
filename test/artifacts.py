"""Exercise only authenticated archives, using a fresh offline host and loopback origin."""
import functools, http.server, io, os, shutil, subprocess, sys, tempfile, threading, unittest, warnings, zipfile
import re, runpy
from contextlib import chdir
from unittest.mock import patch
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from artifacts import *


def exercise(pack, kit):
    pins = json.loads((ROOT/'audit/release-hashes.json').read_text())
    for name,data in [(TGZ,pack),(ZIP,kit)]:
        require(sha256(data).hexdigest()==pins[name], 'untrusted artifact: '+name)
    check_pack(pack); files = check_zip(kit)
    with tempfile.TemporaryDirectory() as tmp:
        archive_path = Path(tmp)/TGZ; archive_path.write_bytes(pack)
        subprocess.run(['node','test/consumer.mjs',str(archive_path),pins[TGZ]],cwd=ROOT,check=True)
        site = Path(tmp)/'site';site.mkdir()
        for name,data in files.items():
            file = site/name; file.parent.mkdir(parents=True,exist_ok=True); file.write_bytes(data)
        site = site/KIT
        # Run the customer's actual copy/paste page alongside the unchanged demo.
        snippet, = re.findall(r'```html\n(.*?)\n```', (site/'README.md').read_text(), re.S)
        (site/'quickstart.html').write_text('<!doctype html><meta charset="utf-8">'+snippet)
        subprocess.run(['sha256sum','-c','SHA256SUMS'],cwd=site,check=True)
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=site))
        thread=threading.Thread(target=server.serve_forever);thread.start()
        try:
            chromium = shutil.which(os.environ.get('CHROMIUM_BIN','chromium'))
            require(chromium, 'Chromium executable not found')
            subprocess.run(['node','test/kit-browser.mjs',chromium,f'http://127.0.0.1:{server.server_port}/example/'],cwd=ROOT,timeout=60,check=True)
        finally:
            server.shutdown();thread.join();server.server_close()


class Archives(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory();cls.addClassCleanup(cls.tmp.cleanup)
        directory=Path(cls.tmp.name)
        cls.pack = sdk_bytes()
        build_kit(directory/ZIP); cls.kit=archive_bytes(directory/ZIP)

    def test_pack_umasks(self):
        for mask in (0o027, 0o022):
            with self.subTest(mask=mask), tempfile.TemporaryDirectory() as tmp:
                checkout = Path(tmp)
                # Fresh input files (including dist), not copies preserving source modes.
                old = os.umask(mask)
                try:
                    for name in inventory('repo') + [str(p.relative_to(ROOT)) for p in (PKG/'dist').iterdir()]:
                        target = checkout/name
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_bytes((ROOT/name).read_bytes())
                    subprocess.run([sys.executable,'scripts/build-kit.py','--sdk'], cwd=checkout, check=True)
                finally:
                    os.umask(old)
                data = archive_bytes(checkout / 'artifacts' / TGZ)
                check_pack(data)  # includes exact 0644 mode on every member
                self.assertEqual(data, self.pack)

    def test_wrong_tar_mode(self):
        buf = io.BytesIO()
        with tarfile.open(fileobj=io.BytesIO(self.pack)) as src, tarfile.open(fileobj=buf, mode='w:gz') as dest:
            for i, member in enumerate(src):
                if i == 0: member.mode = 0o640
                dest.addfile(member, src.extractfile(member))
        with self.assertRaisesRegex(ValueError, 'unexpected tar entry'): check_pack(buf.getvalue())

    def test_public_identity(self):
        # Mixed case in either a path or a binary payload must be rejected.
        retired = b'At' + b'LaS'
        for path, data in [('nested/'+retired.decode(), b''), ('example', b'\0'+retired)]:
            with self.assertRaisesRegex(ValueError, 'retired public name'):
                check_identity(path, data)
        for token in (b'/' + b'home/operator/file', b'AK'+b'IA'+b'X'*16, b'dora'+b'.com.mx'):
            with self.assertRaisesRegex(ValueError, 'non-public identity'):
                check_identity('example',token)
        for token in (b'ExPlo' + b're2', b'Host-' + b'App', b'/' + b'srv/quote-review/inputs/sdk',
                      b'/' + b'private/work/input', b'C:' + br'\work\sdk', b'D:' + b'/' + b'work/sdk',
                      bytes([92,92]) + br'server\share\sdk'):
            with self.subTest(token=token), self.assertRaisesRegex(ValueError, 'non-public identity'):
                check_identity('public.txt', token)
        for token in (b'/' + b'release-notes.txt', b'/' + b'workspace.', b'/' + b'docs/local/file', b'/' + b'foo'):
            for name in ('public.txt', 'package/README.md', KIT+'/'+'README.md'):
                with self.subTest(token=token, name=name), self.assertRaisesRegex(ValueError, 'non-public identity'):
                    check_identity(name, token)
            with self.assertRaisesRegex(ValueError, 'non-public identity'):
                check_identity(token.decode(), b'')
        check_identity('test/artifacts.py', b'/docs/integration/sdk')
        for token in (b'https://example.org/a/b', b'https://example.org', b'relative/a/b'):
            check_identity('public.txt', token)
        check_pack(self.pack)
        check_zip(self.kit)

    def test_root_component_probes(self):
        # Exercise the actual source CLI and readers with matching member bytes:
        # a content mismatch is not evidence that the identity check ran.
        allowed = 'https://example.org/résumé.pdf relative/quote+cards </main>'.encode()
        probes = [(allowed, False),
                  (b'printf hello >relative.txt; cat <docs/input', False),
                  (b'curl https://example.org/a/b >output', False)]
        root = b'/' + b'release-notes.txt'
        slash = bytes([47])
        url = b'https://example.org/a'
        # Cross argument position with quoting; no command-name whitelist.
        for operand in (slash, b"'" + slash + b"'", b'"' + slash + b'"'):
            for command in (b'ls %s -d', b'ls -d %s .', b'utility --flag item %s',
                            b'utility --out=%s next', b'utility 2>>%s next'):
                probes.append((command % operand, True))
        for punctuation in (b'&', b';', b'|', b'%26%3B%7C'):
            target = url + b'?x=1' + punctuation + b'next=' + slash + b'docs/top#frag'
            for left, right in ((b'<', b'>'), (b'"', b'"'), (b"'", b"'"), (b'[guide](', b')')):
                wrapped = left + target + right
                # Only link wrappers protect a pipe; prose quotes leave it a field break.
                bare_pipe = left in (b'"', b"'") and punctuation == b'|'
                probes.extend(((b'See ' + wrapped, bare_pipe), (wrapped + b'&&ls -d ' + slash + b' .', True)))
            probes.append((url + b'?x=' + slash + b'docs/top#part' + punctuation + b'relative', False))
        for op in (b';', b'|', b'&'):
            probes.extend(((url + bytes([92]) + op + b'next=' + slash + b'docs', op == b'|'),
                           (url + op + b'ls -d ' + slash + b' .', True)))
        for op in (b';', b'|', b'&', b'&&', b'||', b'>', b'>>', b'<', b'<<'):
            for path in (root, slash + b'usr/bin/tool', slash):
                probes.append((url + op + path, True))
            probes.append((url + op + b'relative/tool', False))
        for op in (b';', b'|'):
            probes.append((b'"' + url + b'"' + op + b"'" + root + b"'", True))
        probes.extend((data, True) for data in (
            b'find ' + slash + b' -type f', b'(' + slash + b')', b'`' + slash + b'`'))
        for operand in (slash, b"'" + slash + b"'", b'"' + slash + b'"'):
            for prefix in (b'', b'cd ', b'root=', b'printf data >'):
                probes.append((prefix + operand, True))
        # The path parameter precedes the query; the named query value is URL data.
        probes.append((b'"' + url + b';param?q=a&next=' + slash + b'docs#top"', False))
        probes.extend((data, False) for data in (
            url + b'%3Bpart%7Ctail?q=a%26b&n=2#result',
            b'https://example.org' + slash, b'const half = total / count;',
            b'grid-column: 1 / -1;', b'.x{/* comment */}', b'const re = /[ab]+/i;',
            b'<main>text</main>', b'cat input 2>&1'))
        for prefix in (b'printf hello >', b'printf hello > ', b'printf hello >>', b'cat <',
                       b'printf hello 2>|', b'cat <<', b'cat input|', b'true;', b'true&&', b'(', b'out='):
            probes.append((prefix + root + b'\n', True))
        for name in ('résumé.pdf', 'quote+cards', '🧾', '$quote@v2', 'a=b', 'with space'):
            token = b'/' + name.encode()
            probes.extend([(b'root="' + token + b'"', True), (b'path: ' + token, True)])
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)
            for path in ('scripts/artifacts.py', 'scripts/public_identity.py', 'package.json'):
                dest=checkout/path; dest.parent.mkdir(parents=True,exist_ok=True); dest.write_bytes(repo_bytes(ROOT/path))
            # Origin-relative routes are allowed only at their declared source.
            route = 'test/browser.test.mjs'
            (checkout/route).parent.mkdir()
            (checkout/route).write_bytes(b"fetch('" + slash + b"probe')")
            subprocess.run([sys.executable,'-B','scripts/public_identity.py',route],cwd=checkout,check=True)
            probes.append(((checkout/route).read_bytes(), True))
            cases = [('guide.md', data, data, rejected) for data, rejected in probes]
            def add(ext, lang, data, rejected):
                guide = b'```' + lang + b'\n' + data + b'\n```' if lang else data
                cases.append(('sample.' + ext, data, guide, rejected))

            esc = bytes([92]); path = slash + b'release-notes.txt'
            for tail in (b'', b'release-notes.txt', 'résumé.pdf'.encode()):
                for prefix in (b'cat ', b'value=', b'cat <', b'cmd first '):
                    for word, reject in ((esc+slash+tail, True), (b'""'+esc+slash+tail, True),
                            (b"'"+slash+b"'"+tail, True), (esc*2+slash+tail, False),
                            (b'"'+esc+slash+tail+b'"', True), (b"'"+esc+slash+tail+b"'", True)):
                        add('md', b'', prefix+word, reject)
            for ext, lang in (('js', b'js'), ('py', b'python')):
                for word, reject in ((slash, True), (path, True), (b'relative/a', False)):
                    for stmt in (b'x = ["%s", fallback]', b'call("%s")', b'x = {"key": "%s"}'):
                        add(ext, lang, stmt % word, reject)
            for target in (url+b'(b)?next='+slash+b'docs/top', url+b'(b(c)d)e?q=x', url+b'(b'+esc+b')c)'):
                link = b'See [docs]('+target+b')'
                for suffix, reject in ((b'', False), (b';cat '+path, True), (b'&&'+esc+path, True)):
                    add('md', b'', link+suffix, reject)
            for tag in (b'div', b'article', b'x-card', b'svg:path'):
                for value, reject in ((b'relative/file', False), (url, False), (path, True), (slash, True)):
                    markup = b'<'+tag+b' hidden data-href="'+value+b'">text<'+slash+tag+b'>'
                    add('html', b'', markup, reject)
                    add('html', b'', markup+b';cat '+path, True)
            add('js', b'js', b'const root = ["'+slash+b'", fallback];', True)
            add('md', b'', b'ratio = total '+slash+b' count', False)
            for private in (b'C:'+esc+b'work'+esc+b'sdk', b'D:'+slash+b'work/sdk', esc*2+b'server'+esc+b'share', b'file:'+slash*3+b'srv/data'):
                add('md', b'', private, True)
            for expr in (b'(total '+slash+b' count)', b'total '+slash+b' count '+slash+b' n'):
                add('js', b'js', b'const ratio = '+expr+b';', False)
                for suffix in (b'', b'\nother = ratio'):
                    add('py', b'python', b'ratio = '+expr+suffix, False)
            add('js', b'js', b'const re = '+slash+b'[a'+slash+b'b]+'+slash+b'gi;', False)
            add('css', b'css', b'a {background: url("'+path+b'")}', True)
            add('js', b'js', b'const n = 1; '+slash*2+b' copy '+path, True)
            add('py', b'python', b'x = 1  # copy '+path, True)
            # Exercise semantic values rather than their source spellings.
            for prose_prefix in (b"Don't copy ", b"The operator's file is ", b"The operators' files include ",
                                 b"The operator"+esc+b"'s file is "):
                for target, reject in ((path, True), (b'relative/guide', False)):
                    add('md', b'', prose_prefix+target+b'.', reject)
            for quoted in (b"'", b'"'):
                base = b'cat '+quoted+url+quoted
                for suffix in (slash+b'relative', quoted+slash+b'nested'+quoted, esc+slash+b'tail'):
                    add('md', b'', base+suffix, True)
                add('md', b'', b'cat '+url+quoted+slash+b'nested'+quoted, True)
                for op in (b';', b'|', b'&&', b'>'):
                    add('md', b'', base+op+path, True)
                add('md', b'', b'cat '+quoted+path+quoted+b'suffix', True)
            for seq in (esc+b'x2f', esc+b'x2F', esc+b'u002f', esc+b'u{2F}', esc+slash):
                for quote in (b'"', b"'", b'`'):
                    for prefix, reject in ((b'', True), (b'docs', False)):
                        add('js', b'js', b'const p = '+quote+prefix+seq+'résumé'.encode()+quote+b';', reject)
            for quote in (b'"', b"'", b'`'):
                add('js', b'js', b'const u = '+quote+url+b'(b)'+slash+b'c?next='+slash+b'report'+quote+b';', False)
            for entity in (b'&#47;', b'&#x2f;', b'&#X2F;', b'&sol;'):
                for prefix, reject in ((b'', True), (b'guides', False), (url, False)):
                    data = prefix+entity+b'reports'
                    add('html', b'', b'<a href="'+data+b'">go</a>', reject)
                    add('html', b'', b'<p>'+data+b'</p>', reject)
            for quote in (b'', b'"', b"'"):
                for value, reject in ((b'assets/logo.svg', False), (url+slash+b'logo.svg', False),
                        (b'data:image/png;base64,QQ==', False), (path, True),
                        (esc+b'2f reports', True), (b'assets'+esc+b'2f logo', False),
                        (b'file:'+slash*3+b'local', True)):
                    add('css', b'css', b'.x {background:URL( '+quote+value+quote+b' )}', reject)
            for prefix in (b'', b'b', b'f', b'r', b'rb', b'rf'):
                for quote in (b'"', b"\x27\x27\x27"):
                    for value, reject in ((esc+slash+b'relative', False), (path, True),
                            (esc+b'x2freports', b'r' not in prefix), (b'D:'+slash+b'work', True)):
                        add('py', b'python', b'p = '+prefix+quote+value+quote, reject)
            add('py', b'python', b'p = r"'+esc*2+b'server'+esc+b'share"', True)
            add('py', b'python', b'p = f"{user}'+slash+b'guide"', False)
            add('py', b'python', b'p = f"'+esc+b'x2f{user}"', True)
            add('md', b'', b'cat "'+url+b'"?next='+slash+b'reports', True)
            for target, reject in ((path, True), (b'docs/readme', False)):
                add('md', b'', b"```sh\ncat pre'word "+target+b"'\n```", reject)
            for broken in (esc+b'xZ0', esc+b'u{110000}', esc+b'u12'):
                add('js', b'js', b'const p = "'+broken+b'";', True)
            add('js', b'js', b'const p = `ok${pick({p:"'+esc+b'x2freport"})}`;', True)
            add('js', b'js', b'const p = `${name}'+slash+b'file`;', False)
            add('css', b'css', b'.x {background:url(assets'+slash+b'logo.svg);mask:url('+path+b')}', True)
            add('css', b'css', b'.x {background:url(ftp:'+slash*2+b'example.org/logo.svg)}', True)
            add('py', b'python', b'p = r"'+esc+slash+b'relative document"', False)
            add('py', b'python', b'p = "" "'+esc+b'x2freports"', True)
            for prefix, reject in ((b'', True), (b'assets', False), (url, False)):
                value = prefix + esc + b'u002fopt/review/logo.svg'
                add('json', b'json', b'{"assets":[{"logo":"'+value+b'"}]}', reject)
                for escape in (b'x2f', b'u002f'):
                    script = b'const logo = "'+prefix+esc+escape+b'opt/review/logo.svg";'
                    add('html', b'html', b'<ScRiPt type="module">\n'+script+b'\n</sCrIpT>', reject)
            for update in (b'++', b'--'):
                for expr in (b'a'+update, update+b'a'):
                    add('js', b'js', b'const ratio = '+expr+b' '+slash+b' b;', False)
                add('js', b'js', b'const ratio = a'+update+b' '+slash+b' b; const p = "'+path+b'";', True)
            add('js', b'js', b'const matches = '+slash+b'[a/b]+'+slash+b'i.test(s);', False)
            for prefix, reject in ((b'', True), (b'assets', False), (url, False)):
                css = b'background-image: url("'+prefix+esc+b'2f opt/quote/logo.svg");'
                add('html', b'html', b'<StYlE>.logo { '+css+b' }</sTYLe>', reject)
                add('html', b'html', b"<i STYLE='"+css.replace(b'"', b'&quot;')+b"'></i>", reject)
                js = b'load(&quot;'+prefix+esc+b'x2fopt/quote/logo.svg&quot;)'
                add('html', b'html', b'<button OnClick="'+js+b'">Logo</button>', reject)
            for gap in (b'', b' ', b'\t'):
                font = b'font: 1rem'+gap+slash+gap+b'1.5 sans-serif;'
                add('css', b'css', b'.title { '+font+b' }', False)
                add('html', b'html', b'<i style="'+font+b'">Text</i>', False)
            for css in (b'other:1rem'+slash+b'1.5', b'font:1rem '+slash+b'opt',
                        b'font:1rem '+slash+b' 1.5 serif; background:url('+path+b')'):
                add('css', b'css', b'.title { '+css+b' }', True)
            comment = slash+b'* heading *'+slash
            for gap in (b'', b' '):
                sep = gap+slash+gap
                for prop, reject in ((b'font:1rem'+sep+b'1.5 sans-serif', False),
                        (b'aspect-ratio:16'+sep+b'9', False),
                        (b'aspect-ratio:auto 1.5'+sep+b'1', False),
                        (b'grid-column:1'+sep+b'3', False),
                        (b'width:calc(100%'+sep+b'2)', False),
                        (b'other:16'+sep+b'9', True),
                        (b'aspect-ratio:16'+sep+b'9.svg', True),
                        (b'--font:1rem'+sep+b'1.5 serif', True),
                        (b'width:calc(100%'+sep+b'opt)', True),
                        (b'aspect-ratio:16'+sep+b'9; background:url('+path+b')', True),
                        (b'font:1rem'+sep+b'1.5 "'+path+b'"', True),
                        (slash+b'* copy '+path+b' *'+slash+b' aspect-ratio:16'+sep+b'9', True)):
                    decl = comment+b' '+prop+b';'
                    sheet = b'.title { '+decl+b' }'
                    add('css', b'css', sheet, reject)
                    add('html', b'html', b'<style>'+sheet+b'</style>', reject)
                    add('html', b'html', b"<i style='"+decl+b"'>Text</i>", reject)
            # Comments separate tokens; comment markers in literals remain data.
            note = slash+b'* wide *'+slash
            bad = slash+b'* copy '+path+b' *'+slash
            for prop, reject in (
                    (b'aspect-ratio:16 '+note+b' '+slash+b' 9', False),
                    (b'aspect-ratio'+note+b':auto'+note+b'16'+note+slash+note+b'9', False),
                    (b'font:1rem '+note+b' '+slash+b' 1.5 sans-serif', False),
                    (b'width:calc(100% '+note+b' '+slash+b' 2)', False),
                    (b'grid-row:1'+note+slash+note+b'3', False),
                    (b'aspect-ratio:16 '+bad+b' '+slash+b' 9', True),
                    (b'font:1rem '+slash+bad+b'1.5 serif', True),
                    (b'width:calc(100% '+slash+note+b' opt)', True),
                    (b'aspect-ratio:16'+note+slash+note+b'9.svg', True),
                    (b'other:16'+note+slash+note+b'9', True),
                    (b'content:"'+note+b'"', True),
                    (b'background:url("'+note+b'")', True),
                    (b'background:url('+slash+b'*logo*'+slash+b')', True),
                    (b'background:url(assets'+slash+b'*logo*'+slash+b'logo.svg)', False),
                    (b'background:url("assets'+slash+b'*logo*'+slash+b'logo.svg")', False),
                    # Both follow an escaped quote: only the actual path is private.
                    (b'content:"label'+esc+b'" '+slash+b'*";aspect-ratio:16'+note+slash+b'9', False),
                    (b'content:"label'+esc+b'" '+path+b'";aspect-ratio:16'+note+slash+b'9', True),
                    (b'content:"label'+esc+b'" assets'+slash+b'*";aspect-ratio:16'+note+slash+b'9', False),
                    (b'background:url("'+esc+b'2f '+b'*logo*'+slash+b'logo.svg")', True),
                    (b'width:calc(100%'+note+slash+b'2);background:url('+path+b')', True)):
                decl = prop+b';'
                sheet = b'.card { '+decl+b' }'
                add('css', b'css', sheet, reject)
                add('html', b'html', b'<style>'+sheet+b'</style>', reject)
                add('html', b'html', b"<i style='"+decl+b"'>Text</i>", reject)
            for lang in (b'sh', b'bash', b'shell'):
                for line, reject in ((b"# The renderer's config lives at "+path, True),
                        (b"echo ok;# the cards' config: "+path, True),
                        (b"echo ok # renderer's config at assets/config", False),
                        (b"# renderer's config at "+url, False),
                        (b"# read '"+path+b"'", True),
                        (b"echo 'prefix # note'", False),
                        (b'echo "prefix # '+path+b'"; cat '+path, True),
                        (b"echo prefix#'word "+path+b"'", True),
                        (b"echo prefix#'word docs/readme'", False),
                        (b"echo "+esc+b"#'word "+path+b"'", True),
                        (b"echo "+esc+b"#'word docs/readme'", False)):
                    add('md', b'', b'```'+lang+b'\n'+line+b'\n```', reject)
            for expr, reject in ((b'var(--card-width) '+note+b' '+slash+b' 2', False),
                    (b'(100% - 1rem) '+slash+b' 2', False),
                    (b'min(100%, max(1px, var(--w, 2rem)))'+slash+b'2', False),
                    (b'calc(100%'+slash+b'2)'+slash+b'(1 + 1)', False),
                    (b'var(--w) '+bad+slash+b'2', True),
                    (b'var(--w) '+slash+b'opt', True),
                    (b'var(--w, url('+path+b'))'+slash+b'2', True),
                    (b'var(--w, "'+path+b'")'+slash+b'2', True),
                    (b'var(--w)'+slash+b'2);background:url('+path, True)):
                decl = b'width:calc('+expr+b');'
                sheet = b'.card { '+decl+b' }'
                add('css', b'css', sheet, reject)
                add('html', b'html', b'<style>'+sheet+b'</style>', reject)
                add('html', b'html', b"<i style='"+decl+b"'>Text</i>", reject)
            self.check_identity_cases(checkout, cases)

    def test_multiline_shell_and_unicode_var(self):
        path = bytes([47]) + b'release-notes.txt'
        divide = bytes([47]) + b' 2'
        newline = b'\n'
        continuation = bytes([92]) + newline
        cases = []
        for lang in (b'sh', b'bash', b'shell'):
            for quote in (b"'", b'"'):
                closing = b'echo ' + quote + b'first' + newline + b'second' + quote
                for command, reject in (
                        (closing + b' # config is ' + path, True),
                        (closing + b' # config is docs/readme', False),
                        (closing + b"#'literal " + path + b"'", True),  # quoted example policy
                        (closing.replace(b'echo ', b'echo prefix') + b"#'literal " + path + b"'", True),
                        (closing.replace(b'echo ', b'echo prefix') + b"#'literal docs/readme'", False),
                        (closing + b';# config is ' + path, True),
                        (b'echo ' + continuation + b"# renderer's config is " + path, True),
                        (b'echo prefix' + continuation + b"#'literal " + path + b"'", True),
                        (b'echo prefix' + continuation + b"#'literal docs/readme'", False)):
                    data = b'```' + lang + newline + command + b'\n```'
                    cases.append(('sample.md', data, data, reject))
        for prop, extra, reject in (
                ('--ancho-máximo'.encode(), b'', False), ('--幅🟢'.encode(), b'', False),
                (b'--bad\xff', b'', True), ('--má x'.encode(), b'', True),
                ('--má'.encode() + path, b'', True),
                ('--má'.encode(), b';background:url(' + path + b')', True)):
            css = b'.card {width:calc(var(' + prop + b') ' + divide + b')' + extra + b'}'
            cases.append(('sample.css', css, b'```css\n' + css + b'\n```', reject))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)
            (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json', checkout/'package.json')
            for filename in ('public_identity.py', 'artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename, checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_shell_frames_and_css_escapes(self):
        path = bytes([47]) + b'release-notes.txt'
        ansi = br"printf '%s' $'it\'s'"
        sub = b'''echo prefix"$(printf '%s' "it's fine")"'''
        cases = []
        for command in (ansi, sub, b'echo "$(echo "$(echo "it\'s")")"',
                        b'echo "$( (echo ")") )"', ansi + b'\\\n',
                        sub + b';', ansi.replace(b"$'", b'$' + bytes([92,10]) + b"'"),
                        sub.replace(b'$(', b'$' + bytes([92,10]) + b'('), b'echo "$(echo "first\nsecond")"'):
            for tail, bad in ((path, True), (b'docs/readme', False)):
                data = b'```bash\n' + command + b' # config is ' + tail + b'\n```'
                cases.append(('sample.md', data, data, bad))
        for command, bad in ((b'echo "$(echo ok # ) renderer\'s config is '+path+b'\n)"', True),
                            (b'echo prefix"$(cat '+path+b')"', True),
                            (b'echo '+br"$'\x2f"+b"release-notes.txt'", True),
                            (b'echo prefix'+br"$'\x2f"+b"release-notes.txt'", False),
                            # The hash is literal, but whitespace in its quoted suffix
                            # still separates the path from the preceding prose.
                            (sub+b"#'literal "+path+b"'", True),
                            (sub+b"#'literal docs/readme'", False),
                            (b'echo prefix\\ #\'literal '+path+b"'", True),
                            (b"echo prefix\\ #'literal docs/readme'", False)):
            data = b'```bash\n'+command+b'\n```'
            cases.append(('sample.md', data, data, bad))
        for prop, extra, bad in ((br'--ancho-m\e1 ximo', b'', False),
                                (br'--m\0000e1ximo', b'', False),
                                (b'--m'+bytes([92])+'áximo'.encode(), b'', False),
                                (br'--m\e1'+b'\nx', b'', False),
                                (br'--m\2f secret', b'', True),
                                (br'--m\e1 x'+path, b'', True),
                                (br'--m\e1  x', b'', True),
                                (br'--m\e1 x', b';background:url('+path+b')', True)):
            decl = b'width:calc(var('+prop+b') '+bytes([47])+b' 2)'+extra
            css = b'.card{'+decl+b'}'
            for ext, body in [('css', css), ('html', b'<style>'+css+b'</style>'),
                              ('html', b'<i style="'+decl+b'">ok</i>')]:
                cases.append(('sample.'+ext, body, b'```'+ext.encode()+b'\n'+body+b'\n```', bad))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)
            (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json', checkout/'package.json')
            for filename in ('public_identity.py', 'artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename, checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_arithmetic_and_identifier_grammar(self):
        cases = []
        slash = bytes([47]); path = slash + b'private' + slash + b'notes'
        arithmetic = b'printf "%s" "$((12 DIV 3))"'
        for lang in (b'bash', b'sh', b'shell'):
            for command, bad in (
                (arithmetic, False),
                (b'echo "$(( (total + $offset) DIV -(${divisor} DIV 2) ))"', False),
                (b'echo $((items[i DIV 2] DIV ${weights[$j]}))', False),
                (b'echo $((16#ff DIV 0xA + 64#_ DIV 010 + 2#101 DIV +2))', False),
                (b'echo "$(echo $((8 DIV $((6 DIV 3)))))"', False),
                (arithmetic.replace(b'((', b'('+bytes([92,10])+b'('), False),
                (arithmetic+b' # config: '+path, True),
                (b'echo "${x:-'+path+b'}"', True),
                (b'echo "${x:-docs/notes}"', False),
                (b'echo $((cat '+path+b'); echo ok)', True),
                (arithmetic+b' # config: docs/notes', False),
                (b'echo "$( ( cat '+path+b' ) )"', True),
                (b'echo "$(( 8 DIV $(cat '+path+b') ))"', True),
                (b'echo $((8 DIV 2)) '+path, True),
                (b"printf '%s' 'read "+path+b" after $((8 DIV 2))'", True),
                (b'echo '+path+b'$((8 DIV 2))', True)):
                command = command.replace(b'DIV', slash)
                subprocess.run(['bash','-n'], input=command, check=True)
                data=b'```'+lang+b'\n'+command+b'\n```'
                cases.append(('sample.md',data,data,bad))
        for prop, extra, bad in (
            (br'--layout\.wide', b'', False), (br'--grid\[3\]', b'', False),
            (br'--\31 2\.wide', b'', False), (br'--layout\2e wide', b'', False),
            (br'--layout\/private', b'', True), (br'--grid\2f private', b'', True),
            (br'--layout\.wide', br';other:\2f private', True),
            (br'--layout\.wide', b';background:url('+path+b')', True),
            (br'--layout\.wide,'+path, b'', True)):
            decl=b'width:calc(max(2px,var('+prop+b')) '+slash+b' 2)'+extra
            css=b'.card{'+decl+b'}'
            for ext,body in [('css',css),('html',b'<style>'+css+b'</style>'),
                             ('html',b'<i style="'+decl+b'">ok</i>')]:
                cases.append(('sample.'+ext,body,b'```'+ext.encode()+b'\n'+body+b'\n```',bad))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)
            (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout,cases)

    def test_shell_parameter_words_and_division(self):
        path = bytes([47]) + b'private/notes'
        cont = bytes([92, 10])
        cases = []
        for expr, rejected in (
                (b'${x:-'+cont+path+b'}', True),
                (b'${items[0]:-'+path+b'}', True),
                (b'$(( $1 DIV 2 ))', False), (b'$(( 2 ** 3 DIV 2 ))', False),
                (b'$(( (${12} << 1 | $#) DIV ($? ^ 2 & 7) ))', False),
                (b'${x:'+cont+b'='+path+b'}', True),
                (b'${items[idx[j]]:+'+path+b'}', True),
                (br'${items[a\]b]:?'+path+b'}', True),
                (b'${1-'+b'${items[0]:-'+path+b'}}', True),
                (b'${x:-""'+path+b'}', True),
                (b'${items[idx[j]]:-docs/notes}', False),
                (b'${x:-'+cont+b'docs/notes}', False),
                (b'$(( 2 ** $(cat '+path+b') DIV 2 ))', True)):
            command = b'printf "%s" "'+expr.replace(b'DIV', bytes([47]))+b'"'
            subprocess.run(['bash','-n'], input=command, check=True)
            body = b'```bash\n'+command+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)
            (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout,cases)

    def test_parameter_fragments_and_arithmetic_operators(self):
        slash = bytes([47]); path = slash+b'private/notes'; cont = bytes([92, 10])
        cases = []
        for word in (b"$'"+path+b"'", br"$'\x2fprivate/notes'", br"$'\057'private/notes",
                     br"$'\u002F'private/notes", br"$'\U0000002f'private/notes",
                     b"''"+cont+b"$''"+br"$'\x2f'private", b'"'+slash+b'"private',
                     b'${y:-'+br"$'\057private'"+b'}', br"$'docs\057notes'",
                     b"'docs'"+br"$'\057notes'", b'docs'+cont+br"$'\057notes'"):
            expr = b'${x:-'+word+b'}'
            cases.append((b'printf "%s" '+expr, b'docs' not in word))
        for expr in (b'(3 > 2) DIV 1', b'i++ DIV 2', b'(1 ? 6 : 8) DIV 2',
                     b'(i <= n && n >= 2 || i != n && i == 0) DIV 2',
                     b'(--items[i << 1] + ++n - a[j]--) DIV 2',
                     b'(i ? j ? 2 : 3 : k < n ? 4 : 5) DIV 2'):
            cases.append((b'printf "%s" "$(( '+expr.replace(b'DIV',slash)+b' ))"', False))
        cases.extend([(b'echo "$((i++ DIV 2))$(cat '+path+b')"'.replace(b'DIV',slash), True),
                      (b'echo "$((i ? $(cat '+path+b') : 0))"', True),
                      (b'echo $((cat '+path+b'); echo ok)', True)])
        fixtures = []
        for cmd, rejected in cases:
            subprocess.run(['bash','-n'], input=cmd, check=True)
            body = b'```bash\n'+cmd+b'\n```'
            fixtures.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, fixtures)

    def test_arithmetic_assignment_and_comma(self):
        from public_identity import arithmetic_end
        slash = bytes([47]); path = slash+b'private/notes'
        for incomplete in (b'i =', b'i += , 2', b'i = 8,', b',i', b'i,,j',
                           b'1 = 2', b'i + j = 2', b'++i = 2', b'i++ = 2', b'-i = 2'):
            with self.subTest(incomplete=incomplete):
                self.assertIsNone(arithmetic_end(incomplete+b'))', 0, 0))
        def command(expr):
            return b'printf "%s" "$(('+expr.replace(b'DIV', slash)+b'))"'
        cases = [(command(b'i '+op+b' 8 DIV 2'), False) for op in
                 (b'=', b'+=', b'-=', b'*=', b'DIV=', b'%=', b'<<=', b'>>=', b'&=', b'^=', b'|=')]
        cases.extend([(command(b'i = 8, i DIV 2'), False),
                      (command(b'a[i] = n = 8, (a[i] DIV= 2) DIV 2'), False),
                      (command(b'i = $(cat '+path+b'), i DIV 2'), True),
                      (command(b'i = 8, ${x:-'+path+b'}'), True),
                      (command(b'i = 8, i DIV 2')+b' # config: '+path, True),
                      (b'echo $((cat '+path+b'); echo ok)', True),
                      (b"echo 'read "+path+b" after $((i = 8, i DIV 2))'", True)])
        fixtures = []
        for cmd, rejected in cases:
            subprocess.run(['bash','-n'], input=cmd, check=True)
            body = b'```bash\n'+cmd+b'\n```'
            fixtures.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, fixtures)

    def test_shell_indirection_and_numeric_operands(self):
        slash = bytes([47]); path = slash+b'private/notes'; join = bytes([92, 10])
        cases = []
        def add(cmd, rejected):
            subprocess.run(['bash','-n'], input=cmd, check=True)
            body = b'```bash\n'+cmd+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        printf = b"printf '%s' "
        for ref in (b'_ref', b'__', b'ref2', b'1', join+b'_ref'):
            for word, bad in ((path, True), (b'docs/notes', False)):
                add(b'_ref=missing; '+printf+b'${!'+ref+b':-'+word+b'}', bad)
        for word, bad in ((b'$"'+path+b'"', True), (b'$""'+path, True),
                          (b'$'+join+b'"'+path+b'"', True), (b'$"docs/notes"', False),
                          (b'prefix$"'+path+b'"', False)):
            add(printf+b'${x:-'+word+b'}', bad)
            add(printf+word, bad)
        for expr, bad in ((b'"8" DIV 2', False), (b"'8' DIV 2", False),
                          (br"$'\x38' DIV 2", False), (b'$"8" DIV 2', False),
                          (b'8 DIV ${n:-2}', False), (b'8 DIV ${items[0]:+2}', False),
                          (b'8 DIV ${1-2}', False), (b'8 DIV ${n:-${m:-"2"}}', False),
                          (b'8 DIV ${n:-$((6 DIV 3))}', False),
                          (b'8 DIV ${n:-'+path+b'}', True),
                          (b'8 DIV ${n:-$"'+path+b'"}', True),
                          (b'8 DIV ${n:-$(cat '+path+b')}', True),
                          (b'"'+path+b'" DIV 2', True)):
            add(printf+b'$(( '+expr.replace(b'DIV',slash)+b' ))', bad)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_backtick_redirections_and_signed_quoted_division(self):
        slash = bytes([47]); path = slash+b'private/notes'
        cases = []
        def add(cmd, bad):
            subprocess.run(['bash','-n'], input=cmd, check=True)
            body = b'```bash\n'+cmd+b'\n```'
            cases.append(('sample.md', body, body, bad))
        for target, bad in ((path, True), (b'docs/notes', False)):
            for inner in (b'wc<'+target, b'wc <"'+target+b'"', b'wc 2>>'+target,
                          b'echo $(wc<'+target+b')', br'echo \`wc<'+target+br'\`',
                          b'echo ok # config: '+target+b'\n'):
                add(b'printf "%s" "`'+inner+b'`"', bad)
            add(b'echo `echo ok` # config: '+target, bad)
        add(br'echo "literal \`tick"', False)
        for operand, bad in ((b'${n:--2}', False), (b'${n:-+16#ff}', False),
                             (b'${n:-"-2"}', False), (b'"$n"', False),
                             (b'"${n}"', False), (b'"${a[i+1]}"', False),
                             (b'"$1"', False), (b'"'+path+b'"', True),
                             (b'"${n:-'+path+b'}"', True),
                             (b'"${a[$(wc<'+path+b')]}"', True)):
            add(b'n=2; printf "%s" "$(( 8 '+slash+b' '+operand+b' ))"', bad)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_quoted_and_continued_arithmetic_operands(self):
        from public_identity import arithmetic_end
        join = bytes([92, 10]); slash = bytes([47]); path = slash+b'private/notes'
        def command(operand):
            return b'printf "%s" "$((8 '+slash+b' '+operand+b'))"'
        split_base = b'1'+join+b'6#2'
        commands = [(command(operand), False) for operand in (
            b'"$((1+1))"', b'"+$1"', b'"-${items[i+1]}"', b'"-$((8 '+slash+b' 4))"',
            split_base, b'16'+join+b'#f'+join+b'f', b'0'+join+b'xA', b'1'+join+b'2')]
        commands.append((b'n=2; '+command(b'"-$n"'), False))
        commands.extend((cmd, True) for cmd in (
            command(split_base)+b' # config: '+path, command(split_base)+b' >'+path,
            command(b'"-${n:-'+path+b'}"'), command(b'"$((1 + $(wc<'+path+b')))"'),
            command(b'"-$n'+path+b'"')))
        fixtures = []
        for cmd, rejected in commands:
            subprocess.run(['bash','-n'], input=cmd, check=True)
            body = b'```bash\n'+cmd+b'\n```'
            fixtures.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, fixtures)
        for invalid in (b'2#1'+join+b'2', b'0x'+join+b'G', b'1'+join+b'foo'):
            self.assertIsNone(arithmetic_end(invalid+b'))', 0, 0))

    def test_quoted_continued_numeric_bases(self):
        from public_identity import arithmetic_end
        join = bytes([92, 10]); slash = bytes([47]); path = slash+b'private/notes'
        def command(operand):
            return b'printf "%s" "$((8 '+slash+b' '+operand+b'))"'
        fixtures = []
        def add(commands, rejected=False):
            script = b'\n'.join(commands)
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            fixtures.append(('sample.md', body, body, rejected))
        exact = command(b'"1'+join+b'6#2"')
        add([exact])
        for quote in (b'"', b'$"', b"'", b"$'"):
            commands = []
            for digits in (b'16#ff', b'0xAF', b'012', b'123', b'64#_'):
                for sign in (b'', b'+', b'-'):
                    token = sign+digits
                    for pos in range(len(token)+1):
                        operand = quote+token[:pos]+join+token[pos:]+quote[-1:]
                        if quote.endswith(b'"'):
                            commands.append(command(operand))
                        else:  # single-quoted bytes are not double-quote continuations
                            self.assertIsNone(arithmetic_end(operand+b'))', 0, 0), operand)
                    commands.append(command(quote+token+quote[-1:]))
            add(commands)
            for invalid in (b'2#1'+join+b'2', b'0'+join+b'xG', b'08', b'1'+join+b'foo',
                            b'16#'+join+path, b'1'+join+b'$(printf 2)', b'1'+bytes([92])+join+b'2'):
                operand = quote+invalid+quote[-1:]
                self.assertIsNone(arithmetic_end(operand+b'))', 0, 0), operand)
            add([command(quote+path+quote[-1:])], True)
        add([exact+b' # config: '+path], True)
        add([exact+b' >'+path], True)
        add([command(b'"1'+join+b'$(wc<'+path+b')"')], True)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, fixtures)

    def test_colon_continuation_arithmetic_default(self):
        join = bytes([92, 10]); slash = bytes([47]); drive = b'C:'+bytes([92])+b'notes'
        def command(operand):
            return b'printf "%s" "$((8 '+slash+b' '+operand+b'))"'
        exact = command(b'${n:'+join+b'-2}')
        fixtures = []
        def add(script, rejected=False, lang=b'bash'):
            if lang == b'bash': subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```'+lang+b'\n'+script+b'\n```'
            fixtures.append(('sample.md', body, body, rejected))
        add(exact)
        add(command(b'${n'+join+b':-2}')+b'\n'+command(b'${n:-'+join+b'2}'))
        add(exact+b' # config: docs/notes')
        add(b'printf "%s" "${num:-docs/notes}"')
        for path in (drive, b'D:'+slash+b'notes', bytes([92,92])+b'host'+bytes([92])+b'share', slash+b'private/notes'):
            add(exact+b' # config: '+path, True)
        add(command(b'${n:'+join+b'-'+drive+b'}'), True)
        add(command(b'${n:'+join+b'-'+slash+b'private/notes}'), True)
        add(exact+b' # ${n:'+join+b'-2}', True)
        add(b"printf '%s' '"+exact+b"'", True)
        add(command(b'${n:'+join+b'-2}')+b' >'+slash+b'private/notes', True)
        add(exact, True, b'text')
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, fixtures)

    def test_logical_arithmetic_tokens(self):
        from public_identity import arithmetic_end
        join = bytes([92, 10]); slash = bytes([47]); path = slash+b'private/notes'
        def command(operand):
            return b'n=2; num=2; printf "%s" "$((8 '+slash+b' '+operand+b'))"'
        exact = (b'"$'+join+b'n"', b'"-'+join+b'$n"', b'${n:-'+join+b'2}',
                 b'(1 <'+join+b'< 2)', b'nu'+join+b'm', b'1"6#2"', b'$'+join+b'"16#2"')
        cases = []
        def add(script, rejected=False):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        for operand in exact: add(command(operand))
        scripts = []
        for token in (b'"-${num}"', b'${num:-16#ff}', b'(num<<2)', b'(num>>=1)',
                      b'1"6"\'#\'2', b'0$"x"F', b'${num:-1"6#2"}', b'"$((1+2))"'):
            for i in range(len(token)+1):
                # A single-quoted fragment preserves its physical bytes.
                if token[:i].count(b"'") % 2: continue
                scripts.append(command(token[:i]+join+token[i:]))
        add(b'\n'.join(scripts))
        for suffix in (b' # config: '+path, b' >'+path): add(command(exact[-1])+suffix, True)
        for operand in (b'${num:-'+join+path+b'}', b'1"$(wc<'+path+b')"', b'1"'+path+b'"'):
            add(command(operand), True)
        for operand in (b'2"#2"', b'0"xG"', b'1"6#2"foo', b"1'6"+join+b"#2'",
                        b'1"$(printf 2)"', b"'nu"+join+b"m'", b'num'+bytes([92])+join+b'x'):
            self.assertIsNone(arithmetic_end(operand+b'))', 0, 0), operand)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_shell_redirection_and_decoded_operands(self):
        join = bytes([92,10]); slash = bytes([47]); path = slash+b'private/notes'
        esc = bytes([92])+b'x'; drive = esc+b'43:'+esc+b'5cnotes'
        unc = esc+b'5c'+esc+b'5chost'+esc+b'5cshare'
        def arith(x): return b'$((8 '+slash+b' '+x+b'))'
        cases = []
        def add(script, rejected=False):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        doc = b"cat <<'END'\nit's fine\nEND\ncat "
        add(doc+path+b"\n# it's fine", True)
        add(doc+b"docs/notes\n# it's fine")
        add(b"cat <<'END'\n$((8 "+path+b'))\nEND', True)
        add(b"cat <<A <<-'B'\nit's fine\nA\n\tdocs/notes\n\tB")
        for literal in (drive, unc):
            word = b"$'"+literal+b"'"
            add(b"printf '%s' "+word, True)
            add(b"printf '%s' ${n:-"+word+b'}', True)
        operand = b'${n:'+join+b'-2}'
        for cmd in (b'echo "`echo '+arith(operand)+b'`"',
                    b'echo '+arith(operand.replace(b'${',b'$'+join+b'{')),
                    b'echo '+arith(operand.replace(b'${',b'${'+join))):
            add(cmd); add(cmd+b' # config: '+path, True)
            add(cmd+b' >'+path, True)
        add(b"cat <<END\n${n:-"+path+b"}\nEND", True)
        add(b"cat <<'END'\nnotes: "+path+b"\nEND", True)
        add(b"printf '%s' $'docs"+esc+b"5cnotes'")
        for x in (b'n"um"', b'"nu"m', b'"+"$n', b'$(printf 2)', b'$(wc <'+path+b')'):
            add(b'n=2; num=2; a=(2 2 2); printf %s "'+arith(x)+b'"', path in x)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_literal_bodies_and_fragmented_shell_operands(self):
        slash = bytes([47]); path = slash+b'fixture/demo'; esc = bytes([92])+b'x'
        cases = []
        def add(script, rejected=False):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        for dest, bad in ((path, True), (b'docs/demo', False),
                          (b'C:'+bytes([92])+b'notes', True),
                          (bytes([92,92])+b'host'+bytes([92])+b'share', True)):
            add(b'cat <<\'Q\'\nUse 12" screws in '+dest+b'\nQ', bad)
        suffix = b":$'"+esc+b"5cnotes'"
        add(b"printf %s $'"+esc+b"43'"+suffix, True)
        add(b"printf %s $'docs'"+suffix)
        add(b"printf %s $'C' "+suffix)
        for cmd in (b'(( n = 1 << 2 ))', b':; (( n = 1 << 2 ))',
                    b'num=(2 2); printf %s "$((8 '+slash+b' n"um"[1]))"',
                    b'num=2; printf %s "$((8 '+slash+b' n"um"++))"',
                    b'printf %s "$((8 '+slash+b' "$(printf 2)"))"'):
            add(cmd+b' # docs/demo'); add(cmd+b' # '+path, True)
        add(b'printf %s "$((8 '+slash+b' "$(wc <'+path+b')"))"', True)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_control_position_shifts_and_quoted_backticks(self):
        path = bytes([47])+b'private/notes'; relative = b'docs/demo'
        shift = b'(( n = 1 << 2 ))'; cases = []
        def add(script, rejected=False):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        for script in (b'if '+shift+b'; then :; fi', b'while '+shift+b'; do break; done',
                       b'{ '+shift+b'; }', b'! '+shift, b'until '+shift+b'; do :; done',
                       b'if false; then :; elif '+shift+b'; then :; fi',
                       b'if true; then '+shift+b'; else '+shift+b'; fi',
                       b'for n in 1; do '+shift+b'; done', b'time '+shift,
                       b'for (( n = 1 << 2; n; n-- )); do :; done'):
            add(script+b' # '+relative); add(script+b' # '+path, True)
        def division(cmd): return b'printf %s "$((16 '+bytes([47])+b' "`'+cmd+b'`"))"'
        add(division(b'printf 2'))
        for dest, bad in ((relative, False), (path, True)):
            add(division(b'wc <'+dest), bad)
            add(division(b'printf 2 # '+dest+b'\n'), bad)
            add(division(b'printf 2')+b' >'+dest, bad)
            add(b'while cat <<\'END\'\n(( n = 1 << 2 )); notes: '+dest+b'\nEND\ndo break; done', bad)
            add(division(b'printf %s '+bytes([92])+b'`wc <'+dest+bytes([92])+b'`'), bad)
            add(division(b'wc <'+bytes([92])+b'"'+dest+bytes([92])+b'"'), bad)
            add(b'if cat <<END\nnotes: '+dest+b'\nEND\nthen :; fi', bad)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_continued_command_positions_and_backtick_division(self):
        join = bytes([92,10]); slash = bytes([47]); path = slash+b'private/notes'
        shift = b'(( n = 1 << 2 ))'; cases = []
        def add(script, rejected):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        def controls(script):
            add(script+b' # docs/demo', False); add(script+b' # '+path, True)
        for script in (b'i'+join+b'f '+shift+b'; then :; fi',
                       b'if'+join+b' '+shift+b'; then :; fi',
                       b'wh'+join+b'ile '+shift+b'; do break; done',
                       b'if\n'+shift+b'; then :; fi',
                       b'for '+join+b'((n=1<<2;n;n--)); do :; done',
                       b'f'+join+b'or ((n=1<<2;n;n--)); do :; done',
                       b'time -p '+shift, b'time -'+join+b'p '+shift,
                       b'f() { '+shift+b'; }', b'other ()\n{ '+shift+b'; }'):
            controls(script)
        for sep in (b' ', b''):
            def division(body): return b'printf %s "$((16'+sep+slash+sep+b'`'+body+b'`))"'
            controls(division(b'printf 2'))
            for dest, bad in ((b'docs/demo', False), (path, True)):
                add(division(b'wc <"'+dest+b'"'), bad)
                add(division(b'printf 2 # '+dest+b'\n'), bad)
        for dest, bad in ((b'docs/demo', False), (path, True)):
            add(b'f() { cat <<END\nnotes: '+dest+b'\nEND\n}', bad)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_function_time_case_arithmetic_commands(self):
        shift = b'(( n = 1 << 2 ))'; path = bytes([47])+b'private/notes'
        forms = (b'function f { BODY; }', b'function f() { BODY; }', b'f() BODY',
                 b'case x in x) BODY;; esac', b'time -p -- BODY', b'time -- BODY')
        cases = []
        def add(script, rejected=False, *, valid=True):
            syntax = subprocess.run(['bash','-n'], input=script, capture_output=True)
            self.assertEqual(syntax.returncode == 0, valid, script)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        for form in forms:
            script = form.replace(b'BODY', shift)
            probe = script + (b'\nf' if form.startswith((b'f()', b'function ')) else b'') + b'\nprintf %s "$n"'
            self.assertEqual(subprocess.run(['bash','--noprofile','--norc'], input=probe,
                             capture_output=True, check=True).stdout, b'4')
            add(script+b' # docs/demo'); add(script+b' # '+path, True)
        for form in (b'function fn_2 () { BODY; }', b'fn_2 ( ) BODY',
                     b'case "$x" in z) :;; (x|y*) BODY;; esac',
                     b'case x in a) :;& b) :;;& x) BODY;; esac',
                     b'echo "$(case x in x) BODY; echo ok;; esac)"'):
            add(form.replace(b'BODY', shift)+b' # docs/demo')
        for dest, bad in ((b'docs/demo', False), (path, True)):
            add(b'case x in x) '+shift+b' >'+dest+b';; esac', bad)
            for form in (b'function f { cat <<END\nnotes: DEST\nEND\n}',
                         b'time -p -- cat <<END\nnotes: DEST\nEND',
                         b'case x in x) cat <<END\nnotes: DEST\nEND\n;; esac'):
                add(form.replace(b'DEST', dest), bad)
        for script in (b'time -- -p '+shift, b'function 9()x '+shift,
                       b'case x in x '+shift+b';; esac', b'case x in x) '+shift+b';;'):
            add(script+b' # docs/demo', True, valid=False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_fragment_divisors_and_compound_headers(self):
        path = bytes([47])+b'private/notes'; shift = b'(( n = 1 << 2 ))'
        cases = []
        def add(script, rejected=False):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        def outputs_four(script):
            out = subprocess.run(['bash','--noprofile','--norc'], input=script,
                                 check=True, capture_output=True)
            self.assertEqual(out.stdout, b'4', script)
        forms = (b'f() case x in x) BODY;; esac', b'function f case x in x) BODY;; esac',
                 b'case x in [xy]) BODY;; esac', b'case x\nin x) BODY;; esac',
                 b'case x # docs/demo\nin (z|[w-y]) BODY;; esac')
        for form in forms:
            script = form.replace(b'BODY', shift)
            outputs_four(script + (b'\nf' if form.startswith(b'f') else b'') + b'\nprintf %s "$n"')
            add(script+b' # docs/demo'); add(script+b' # '+path, True)
            add(form.replace(b'BODY', shift+b' >'+path), True)
            add(form.replace(b'BODY', b'printf %s '+path), True)
        add(forms[-1].replace(b'docs/demo', path).replace(b'BODY', shift), True)
        def division(atom): return b'n=2; printf %s "$((8 '+bytes([47])+b' '+atom+b'))"'
        for atom in (b'"$n"""', b'"""$n"', b'"""${n}"""'):
            script = division(atom); outputs_four(script)
            add(script+b' # docs/demo'); add(script+b' >'+path, True)
        add(division(b'"$n""'+path+b'"'), True)
        add(division(b'"""${n:-'+path+b'}"""'), True)
        add(b'case x in "'+path+b'") :;; esac', True)
        add(b'f() case x in x) cat <<END\nnotes: '+path+b'\nEND\n;; esac', True)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_empty_fragments_on_expansions_and_quoted_case(self):
        path = bytes([47])+b'private/notes'; relative = b'docs/demo'; cases = []
        def add(script, rejected=False, *, run=False):
            subprocess.run(['bash','-n'], input=script, check=True)
            if run:
                result = subprocess.run(['bash','--noprofile','--norc'], input=script,
                                        capture_output=True, check=True)
                self.assertEqual(result.stdout, b'4', script)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        def divide(atom):
            setup = b'a=(0 2); ' if b'${a[' in atom else b''
            return setup+b'n=2; printf %s "$((8 '+bytes([47])+b' '+atom+b'))"'
        for expansion in (b'$n', b'${n}', b'${a[1]}', b'$((1+1))', b'$(printf 2)'):
            for prefix, suffix in ((b'""', b''), (b'', b'""'), (b'""""', b'""')):
                add(divide(prefix+expansion+suffix)+b' # '+relative, run=True)
        for dest, bad in ((relative, False), (path, True)):
            add(divide(b'""$n')+b' # '+dest, bad)
            add(divide(b'${n}""')+b' >'+dest, bad)
            add(divide(b'""$(wc <'+dest+b')""'), bad)
        add(divide(b'""${n:-'+path+b'}""'), True)
        add(divide(b'$n"'+path+b'"'), True)
        for q in (b'"', b"'"):
            def arm(pattern): return b'f() case x in '+q+pattern+q+b') (( n = 1 << 2 ));; esac\nf; printf %s "$n"'
            add(arm(b'x')+b' # '+relative, run=True)
            add(arm(b'x')+b' # '+path, True)
            add(arm(path), True)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_literal_shell_comment_paths(self):
        cases = []
        def add(script, rejected):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        slash = bytes([47]); backslash = bytes([92])
        path = slash+b'private/notes'; relative = b'docs/notes'
        comment = b'# display 12" tall; see DEST now'
        for dest, bad in ((relative, False), (path, True),
                          (br'docs\notes', False), (b'C:'+br'\private\notes', True),
                          (br'server\share\notes', False), (backslash*2+br'server\share\notes', True)):
            add(b'echo ok '+comment.replace(b'DEST', dest), bad)
        for dest, bad in ((relative, False), (path, True)):
            add(b'echo ok '+comment.replace(b'"', b'').replace(b'DEST', dest), bad)
            for note in (b"# display 6' wide: DEST", b'# label` see DEST', b'# see DEST'):
                add(note.replace(b'DEST', dest), bad)
            for command in (b'echo "$(echo ok COMMENT\n)"', b'echo `echo ok COMMENT\n`'):
                add(command.replace(b'COMMENT', comment.replace(b'DEST', dest)), bad)
            # The inch mark belongs only to the comment, not the next command.
            add(comment.replace(b'DEST', relative)+b'\nprintf %s "'+dest+b'"', bad)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_literal_shell_url_space_boundary(self):
        cases = []
        url = b'https://example.test/a'; bs = bytes([92]); slash = bytes([47])
        def add(script, rejected):
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        for dest, bad in ((slash+b'private/notes', True), (b'docs/notes', False)):
            note = url+bs+b' '+dest
            for script in (b'# '+note, b'echo "$(echo ok # '+note+b'\n)"',
                           b"cat <<'END'\n"+note+b'\nEND', b'cat <<END\n'+note+b'\nEND'):
                add(script, bad)
            for q in (b"'", b'"'):
                add(b'# '+q+note+q, bad)
                add(b'# '+q+url+q+bs+b' '+dest, bad)
            add(b'# '+url+bs+b'\t'+dest, bad)
            add(b'# '+url+bs+b'&#32;'+dest, bad)
        for dest, bad in ((b'C:'+bs+b'private'+bs+b'notes', True),
                          (bs*2+b'server'+bs+b'share', True), (b'docs'+bs+b'notes', False)):
            add(b'# '+url+bs+b' '+dest, bad)
        for dest, bad in ((slash+b'private/notes', True), (b'docs/notes', False)):
            for sep in (b' ', b'\t'):
                for prefix in (url, b'"'+url+b'"'):
                    add(b'printf %s '+prefix+bs+sep+dest, bad)
        add(b'printf %s '+url+bs+b'('+slash+b'notes'+bs+b')', False)
        add(b'printf %s '+url+b'%20/notes', False)
        add(b'# <a href="'+url+b'%20/notes">link</a>', False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_decoded_shell_word_unicode_fields(self):
        cases = []
        def add(word, rejected):
            script = b'printf %s '+word
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        url = b'https://example.test/a(b)/c?key=/value'
        for sep in ('\u202f', '\u00a0', '\u2003'):
            space = sep.encode()
            for dest, bad in ((bytes([47])+b'sample/notes', True), (b'docs/notes', False)):
                add(b"cap'"+space+dest+b"'", bad)
                add(b"'"+url+b"'\""+space+dest+b'"', bad)
        # Neither a non-space code point nor an invalid UTF-8 byte is a boundary.
        for other in ('\u200b'.encode(), b'\xff'):
            add(b"cap'"+other+bytes([47])+b"sample/notes'", False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_shell_word_quoted_suffix(self):
        cases = []
        for dest, rejected in ((bytes([47])+b'example', True), (b'docs/example', False)):
            for template in (b'https://example.test/a" DEST"', b'caption" DEST"',
                             b"caption' DEST'", br"caption$'\x20DEST'",
                             b'''cap"ti"'on '"DEST"''', b'$(printf caption)" DEST"'):
                script = b'printf %s '+template.replace(b'DEST', dest)
                subprocess.run(['bash','-n'], input=script, check=True)
                body = b'```bash\n'+script+b'\n```'
                cases.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_url_at_start_literal_boundaries(self):
        cases = []
        url = b'https://example.test/a'
        def add(template, value, rejected):
            script = template.replace(b'URL', value)
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        for template in (b"printf %s 'URL'", b'# URL', b"cat <<'END'\nURL\nEND"):
            for delim in (b'|', b',', b']'):
                for dest, bad in ((bytes([47])+b'private/notes', True), (b'docs/notes', False)):
                    add(template, url+delim+dest, bad)
            add(template, b'https://[::1]/a(b)/c?key=/value&next=/other', False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_semicolon_query_fields(self):
        url = b'https://example.test/a'
        dest = bytes([47])+b'docs/top'
        query = url+b'?x=1;next='+dest+b'#frag'
        root = bytes([47])+b'notes'
        cases = []
        for prefix in (b'', b'See '):
            host = b'https://[::1]/a(b)/c'
            for target in (query, host+b'?x=1;next='+dest+b'#frag'):
                for link in (target, b'[guide]('+target+b')'):
                    for suffix, bad in ((b'', False), (b' '+root, True), (b' docs/notes', False)):
                        body = prefix+link+suffix
                        cases.append(('sample.md', body, body, bad))
            for separator in (b',', b'|', b'[', b']', b';', b'?x=1;', b'#frag?x;next='):
                for path, bad in ((bytes([47])+b'private/notes', True), (b'docs/notes', False)):
                    body = prefix+url+separator+path
                    cases.append(('sample.md', body, body, bad))
        for value, rejected in ((query, False), (query+b' '+root, True),
                                (query+b' docs/notes', False),
                                (url+b'?x=1;y=;next='+dest, False),
                                (url+b';'+root, True), (url+b'?x=1;'+root, True),
                                (url+b'?x=1;docs/notes', False),
                                (url+b';next='+root, True),
                                (query+b'?x;next='+root, True)):
            attr = b'<a href="'+value+b'">guide</a>'
            bodies = [attr]
            for script in (b"printf %s '"+value+b"'", b'# See '+value,
                           b"cat <<'END'\n"+attr+b'\nEND'):
                subprocess.run(['bash','-n'], input=script, check=True)
                bodies.append(b'```bash\n'+script+b'\n```')
            cases.extend(('sample.md', body, body, rejected) for body in bodies)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_literal_html_text_nodes(self):
        cases = []
        link = b'<a href="https://[::1]/a(b)/c?key=/value&amp;next=/other">'
        for note, rejected in ((b'label&#34;&#47;sample&#47;notes', True),
                               (b'label&#34;docs&#47;notes', False),
                               (link, False), (b'12" '+link, False),
                               (b'12" '+link+b'label&#34;&#47;sample', True),
                               (b'12" '+link.replace(b'&amp;next', b'&#124;&#47;sample&amp;next'), True)):
            for script in (b'# '+note, b"cat <<'END'\n"+note+b'\nEND'):
                subprocess.run(['bash','-n'], input=script, check=True)
                body = b'```bash\n'+script+b'\n```'
                cases.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_literal_unicode_space_and_title_urls(self):
        cases = []
        url = b'https://example.test/a(b)/c'
        query = b'https://example.test/a(b)/c?key=/value&amp;next=/other'
        notes = [(b'<a title="See '+dest+b'">', False) for dest in (url, query)]
        for path, rejected in ((bytes([47])+b'sample/notes', True), (b'docs/notes', False)):
            notes.append((b'<a title="See '+url+b' '+path+b'">', rejected))
            for space in (b'&#32;', b'&nbsp;', b'&#x2003;', '\u202f'.encode()):
                notes.extend(((b'label'+space+path, rejected),
                              (b'<a title="See '+query+space+path+b'">', rejected)))
        for note, rejected in notes:
            for script in (b'# '+note, b"cat <<'END'\n"+note+b'\nEND'):
                subprocess.run(['bash','-n'], input=script, check=True)
                body = b'```bash\n'+script+b'\n```'
                cases.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_literal_word_and_attribute_boundaries(self):
        cases = []
        url = b'https://example.test/guide'
        def add(note, rejected):
            for script in (b'# '+note, b"cat <<'END'\n"+note+b'\nEND'):
                subprocess.run(['bash','-n'], input=script, check=True)
                body = b'```bash\n'+script+b'\n```'
                cases.append(('sample.md', body, body, rejected))
        for dest, bad in ((bytes([47])+b'private/notes', True), (b'docs/notes', False)):
            add(b'label]'+dest, bad)
            for sep in (b'|', b',', b']', b'&#124;'):
                add(b'<a href="'+url+sep+dest+b'">', bad)
        add(b'<a href="https://[::1]/a(b)/c?key=/value&amp;next=/other">', False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_ordinary_html_attribute_url_fields(self):
        url = b'https://example.test/a(b)/c'
        cases = []
        for value, rejected in ((b'See '+url, False),
                                (url+b'?key='+bytes([47])+b'value&amp;next='+bytes([47])+b'other', False)):
            tag = b'<a title="'+value+b'">guide</a>'
            cases.extend([('sample.html', tag, tag, rejected),
                          ('sample.md', b'Inline: '+tag, b'Inline: '+tag, rejected)])
        for prefix, separator in ((b'See ', b' '), (b'', b'&#124;'),
                                  (b'See ', b'&nbsp;'), (b'', '\u2003'.encode())):
            for dest, rejected in ((bytes([47])+b'notes', True), (b'docs/notes', False)):
                tag = b'<a title="'+prefix+url+separator+dest+b'">guide</a>'
                cases.extend([('sample.html', tag, tag, rejected),
                              ('sample.md', b'Inline: '+tag, b'Inline: '+tag, rejected)])
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_bare_markdown_url_fields(self):
        url = b'https://example.test/a'
        cases = []
        for prefix in (b'', b'See '):
            def add(tail, bad):
                body = prefix+url+tail
                cases.append(('sample.md', body, body, bad))
            for path, bad in ((bytes([47])+b'private/notes', True), (b'docs/notes', False)):
                for sep in (b' ', '\u00a0'.encode(), '\u2003'.encode(), b'&nbsp;', b'&#x202f;', b']]', b']]]'):
                    add(sep+path, bad)
                for quote in (b'"', b"'", b'&quot;'):
                    add(quote+path+quote, bad)
                # Decoded markup-looking text must not hide a field as a tag.
                add(b' &lt;x '+path+b'&gt;', bad)
            for sep in (b'&', b'&amp;', b'&#38;'):
                add(b'?x=1'+sep+b'next='+bytes([47])+b'docs/top', False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_bare_prose_substitution_and_path_parameter(self):
        slash = bytes([47]); path = slash+b'private/notes'
        url = b'https://example.org/a'; target = url+b';param?q=a&next='+slash+b'docs#top'
        command = b'cat "$(printf "%s" .)'+slash+b'docs"'
        inline = b'python3 scripts/verify-release.py --accept artifacts --receipt-dir '
        receipt = b'"$(cd .. && pwd -P)'+slash+b'accepted-receipts"'
        def span(arg): return b'Use `'+inline+arg+b'` here.'
        subprocess.run(['sh','-n'], input=command, check=True)
        probes = [(b'Label &quot;$()'+path, True), (b'Label &quot;$()docs/notes', False),
                  (command, True), (b'```sh\n'+command+b'\n```', False),
                  (span(receipt), False), (span(path), True), (span(b'docs/notes'), False),
                  (span(b'"$()'+path+b'"'), True), (span(receipt)+b' '+path, True),
                  (span(b'"$(cat '+path+b')"'), True), (span(receipt).replace(b'`', b'&#96;'), True),
                  (b'"'+target+b'"', False), (b'"'+target+b'" '+path, True),
                  (target+b' '+path, True), (url+b';'+path, True)]
        for prefix, suffix, bad in ((b'``', b'`', True), (b'`', b'``', True),
                                    (br'\`', b'`', True), (br'\``', b'`', True),
                                    (b'``', b'``', False), (b'`', b'`', False)):
            probes.append((prefix+inline+receipt+suffix, bad))
        for dest, bad in ((path, True), (b'docs/notes', False)):
            for empty in (b'``', b'` `'):
                cmd = inline+empty+dest
                subprocess.run(['bash','-n'], input=cmd, check=True)
                probes.append((b'``` '+cmd+b' ```', bad))
                if empty == b'` `': probes.append((b'``'+cmd+b'``', bad))
            cmd = inline+b"'<em>' "+receipt
            subprocess.run(['bash','-n'], input=cmd, check=True)
            probes.extend(((b'`'+cmd+b'` '+dest, bad), (b'``generic '+dest+b'``', bad)))
        for param in (b'lang-en', b'en_US.v2~beta', b'lang%2Den'):
            link = b'"'+target.replace(b';param?', b';'+param+b'?')+b'"'
            probes.extend(((link, False), (link+b' '+path, True)))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, [('sample.md', body, body, bad) for body,bad in probes])

    def test_paragraph_and_literal_url_boundaries(self):
        from public_identity import local_path
        url = b'https://example.org/a'; cases = []
        def add(body, bad): cases.append(('sample.md', body, body, bad))
        for path, absolute in ((bytes([47])+b'private/notes', True), (b'docs/notes', False)):
            query = url+b'?q=a|next='+path
            for wrapper in (b'`[g](%s)`', b'[outer [inner]('+url+b')](%s)',
                            br'\[label](%s)', b'[label](%s&#41;', b'&#91;label](%s)'):
                add(wrapper % query, absolute)
            for label in (b'`guide`', b'<em>guide</em>', b'guide\npart'):
                link = b'['+label+b']('+query+b')'
                add(link, False); add(link+b','+path, absolute)
                add(link.replace(b'guide', path), absolute)
            for snippet in (b'grid-column: 1 / 2;', b'const value = a / b;'):
                span = b'`'+snippet+b'`'
                add(span, False); add(span+b' '+path, absolute)
                add(b'`'+snippet+b' '+path+b'`', absolute)
            for tail, bad in ((br'\|next=', absolute), (b'?q=1&next+page=', False),
                              (b'?q=1&%41=', False), (b'?q=1&%2G=', absolute)):
                field = url+tail+path
                add(field, bad); add(b'See '+field, bad)
                encoded = field.replace(b'&', b'&amp;').replace(bytes([92]), b'&#92;')
                add(encoded, bad); add(b'<em title="'+encoded+b'">', bad)
                for script in (b"printf %s '"+field+b"'", b'# '+encoded,
                               b"cat <<'EOF'\n"+encoded+b'\nEOF'):
                    subprocess.run(['bash','-n'], input=script, check=True)
                    add(b'```bash\n'+script+b'\n```', bad)
        for name, body, _, bad in cases:
            with self.subTest(classifier=body): self.assertEqual(local_path(body, name), bad)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_angle_wrapped_inline_url(self):
        path = bytes([47])+b'private/notes'; url = b'https://example.org/a?q=a|'
        named = url+b'next='+path; link = b'[label](<'+named+b'>)'
        probes = [(link, False), (b'[label](<'+named+b'&gt;)', True),
                  (b'[label](<'+named+br'\>)', True)]
        for suffix, absolute in ((path, True), (b'docs/notes', False)):
            probes.extend(((link+b','+suffix, absolute),
                           (b'[label](<'+url+suffix+b'>)', absolute)))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, [('sample.md', body, body, bad) for body,bad in probes])

    def test_raw_link_completion_and_separator_fields(self):
        path = bytes([47])+b'private/notes'; url = b'https://example.org/a'
        cases = []
        def add(body, bad): cases.append(('sample.md', body, body, bad))
        def shell(script, bad):
            subprocess.run(['bash','-n'], input=script, check=True)
            add(b'```bash\n'+script+b'\n```', bad)
        for suffix, absolute in ((path, True), (b'docs/notes', False)):
            outer = b']('+url+b'?q=a|next='+suffix+b')'
            for dest in (b'guide', b'', url, b'mailto:help', br'docs(a\)b)',
                         b'<two words>', b'guide "a title"', b' guide '):
                add(b'[outer [inner]('+dest+b')'+outer, absolute)
            for dest in (url+b'[b', b'docs[b'):
                add(b'[inner]('+dest+b') tail'+outer, absolute)
            for label in (b'[outer [nested [text]]', b'[outer ![icon]('+url+b')',
                          br'[outer \[inner\](guide)'):
                add(label+outer, False)
            add(b'[outer ![caption [link](guide)](icon)'+outer, absolute)
            add(b'![caption [link](guide)'+outer, False)
            add(br'[outer \![inner](guide)'+outer, absolute)
            add(b'[outer ![icon]('+suffix+b')'+outer, absolute)
            add(b'[outer ![icon](guide)'+outer+b','+suffix, absolute)
            for query in (b'', b'?q=a'):
                for sep, encoded in ((b';', b'&#59;'), (b'&', b'&amp;')):
                    for delim in (sep, bytes([92])+sep, bytes([92])+encoded):
                        field = url+query+delim+suffix
                        add(field, absolute); add(b'<a title="'+field+b'">', absolute)
                        shell(b'# '+field, absolute)
                        shell(b"cat <<'EOF'\n"+field+b'\nEOF', absolute)
                        # Shell operands are not HTML text nodes.
                        if delim != bytes([92])+encoded:
                            shell(b"printf %s '"+field+b"'", absolute)
        for field in (url+br'\;lang=en/next', url+br'\;next='+path, url+br'\&next='+path,
                      url+br'?q=a\;next='+path, url+br'?q=a\&next='+path):
            add(field, False); add(b'<a title="'+field+b'">', False)
            shell(b"printf %s '"+field+b"'", False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_third_spec_url_fields(self):
        url = b'https://example.org/a?q=a'; cases = []
        def add(body, bad): cases.append(('sample.md', body, body, bad))
        def shell(script, bad):
            subprocess.run(['bash','-n'], input=script, check=True)
            add(b'```bash\n'+script+b'\n```', bad)
        for prefix in (b'', b'See '):
            for path, absolute in ((bytes([47])+b'private/notes', True), (b'docs/notes', False)):
                query = url+b'|next='+path
                for wrapper in (b'](%s)', b'[guide](%s&#41;', b'<%s&gt;', b'&lt;%s&gt;',
                                b'&#91;guide](%s)', b'[guide](%s&#41x;', br'\[guide](%s)'):
                    add(prefix+wrapper % query, absolute)
                for wrapper in (b'<%s>', b'[guide](%s)', b'[a [guide]](%s)'):
                    link = prefix+wrapper % query
                    add(link, False); add(link+b','+path, absolute)
                    add(prefix+wrapper % query.replace(b'a?', b'a(b(c))?'), False)
                for key in (b'%', b'%2G', b'%41'):
                    field = prefix+url+b'&'+key+b'='+path
                    bad = absolute and key != b'%41'
                    add(field, bad); add(field.replace(b'&', br'\&'), bad)
                    shell(b'# '+field, bad); shell(b"printf %s '"+field+b"'", bad)
                    add(b'<a title="'+field.replace(b'&', b'&amp;')+b'">', bad)
                    shell(b'printf %s '+field.replace(b' ', br'\ ').replace(b'&', br'\&'), bad)
                shell(b'# <'+query+b'>', absolute)
                add(b'<a title="&lt;'+query+b'&gt;">', absolute)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_second_spec_boundaries(self):
        slash = bytes([47]); path = slash+b'private/notes'
        url = b'https://example.org/a;'; cases = []
        def add(body, bad): cases.append(('sample.md', body, body, bad))
        for prefix in (b'', b'See '):
            for tail, bad in ((b'k=en?q='+slash+b'docs&'+path, True),
                              (b'k=en?q='+slash+b'docs&next='+path, False),
                              (b'lang=en/next?q=a&next='+slash+b'docs', False),
                              (b'lang=en%2BUS/next?q=a&next='+slash+b'docs', False),
                              (path, True), (b'lang=en/next;'+path, True)):
                value = url+tail
                field = prefix+value
                for body in (field, prefix+b'[link]('+value+b')', prefix+b'<'+value+b'>',
                             b'<a title="'+field.replace(b'&', b'&amp;')+b'">',
                             b'```sh\n# '+field+b'\n```',
                             b"```sh\ncat <<'EOF'\n"+field+b'\nEOF\n```'):
                    add(body, bad)
                tag = b'<a title="'+field.replace(b'&', b'&amp;')+b'">'
                cases.append(('sample.html', tag, tag, bad))
        for wrap in (b'<%s>', b'[guide](%s)'):
            query = url+b'k=en/next?q=a|next='+slash+b'docs'
            add(wrap % query, False); add(wrap % (query+b'&'+path), True)
            add(wrap[:-1] % query, True)
        for middle in (b'grid-area: x', b'const x = 1', b'x = a/b'):
            command = (b'python3 scripts/verify-release.py\n'+middle+
                       b'\n"$(cd .. && pwd -P)'+slash+b'accepted-receipts"')
            span = b'`'+command+b'`'
            add(span, False); add(b'Use '+span+b' here.', False)
            add(span+b' '+path, True); add(path+b' '+span, True)
            add(b'``'+command+b" 'nested ` tick'``", False)
            add(span.replace(b'`', b'&#96;'), True)
            add(span.replace(middle, b'x = a '+slash+b' b'), True)
            add(span.replace(b'\n', b'\n\n', 1), True)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_reviewed_lexical_boundaries(self):
        slash = bytes([47]); path = slash+b'private/notes'
        cases = []
        def add(body, bad): cases.append(('sample.md', body, body, bad))
        for dest, bad in ((path, True), (b'docs/notes', False)):
            for sub, prefix in ((b'$(' + bytes([92,10]) + b')', b''),
                                (b'`# comment\n`', b''), (b'$(# comment\n)', b''),
                                (b'$(printf x\n)', b'x'), (b'$((2+3))', b'5')):
                cmd = b'printf "%s" "'+sub+dest+b'"'
                subprocess.run(['bash','-n'], input=cmd, check=True)
                self.assertEqual(subprocess.check_output(['bash'], input=cmd), prefix+dest)
                add(b'```sh\n'+cmd+b'\n```', bad and not prefix)
        inline = b'Use `python3 scripts/verify-release.py\n"$(cd .. && pwd -P)'+slash+b'accepted-receipts"` here.'
        for split in (b' ', b'\n'):
            span = inline.replace(b'\n', split)
            add(span, False); add(path+b' '+span, True); add(span+b' '+path, True)
            add(span.replace(b'`', b'&#96;'), True)
        add(inline.replace(b'\n', b'\n\n'), True)
        url = b'https://example.org/a'; query = b'?q=a&next='+slash+b'docs#top'
        for param in (b'lang=en', b'lang=en+US:v2@beta', b'tag+v2:x@y'):
            target = url+b';'+param+query
            for field in (target, b'<a title="'+target.replace(b'&', b'&amp;')+b'">'):
                add(field, False); add(field+b' '+path, True)
        add(url+b';'+path, True)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_bare_prose_inert_quotes(self):
        url = b'https://[::1]/a(b)/c?key='+bytes([47])+b'value&amp;next='+bytes([47])+b'other'
        cases = []
        for path, rejected in ((bytes([47])+b'private/notes', True), (b'docs/notes', False)):
            for prefix in (b'Panel 12" wide; notes: ', b'Use a 3&quot; panel. See ',
                           b"Size 6' wide. See ", b'Size 6&#39; wide. See ',
                           b'Label`', b'Label&#96;', b'Label'+bytes([92])+b'&quot;',
                           b'&quot;[guide]('+url+b')&quot;'):
                body = prefix+path
                cases.append(('sample.md', body, body, rejected))
            tag = b'<a title="guide &quot;'+url+b'&quot;'+path+b'">'
            cases.append(('sample.md', tag, tag, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_bare_prose_entity_windows_paths(self):
        cases = []
        for prefix in (b'', b'See https://example.test/a ', b'See https://example.test/a&nbsp;'):
            for path, rejected in ((b'C&#58;&#92;private&#92;notes', True),
                                   (b'C:&#92;notes', True),
                                   (b'&#92;&#92;server&#92;share', True),
                                   (b'&#92;&#92;host&#92;share', True),
                                   (b'notes&#92;draft', False),
                                   (b'C&#58;notes&#92;draft', False)):
                body = prefix + path
                cases.append(('sample.md', body, body, rejected))
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def test_decoded_shell_word_literal_data(self):
        cases = []
        slash = bytes([47]); bs = bytes([92])
        def add(word, rejected):
            script = b'printf %s '+word
            subprocess.run(['bash','-n'], input=script, check=True)
            body = b'```bash\n'+script+b'\n```'
            cases.append(('sample.md', body, body, rejected))
        for dest, bad in ((slash+b'example', True), (b'docs/example', False)):
            for template in (b'''cap'12" DEST' ''', b'''caption'size 6" DEST' ''',
                             br'''cap"12\" DEST"''', br'''cap$'12\x22\tDEST' ''',
                             b'''c"ap"'12" DEST later"' ''', b'''cap"12' DEST"''',
                             b'''$(printf cap)'12" DEST' ''',
                             b"cap'" + b'https://example.test/a' + b'''" DEST' '''):
                add(template.strip().replace(b'DEST', dest), bad)
            for phrase in (b'see "DEST"', b'see (DEST)', b'see key=DEST',
                           b'see [ref](DEST)', b'see key:DEST', b'see [DEST]',
                           b'12" label=DEST', b'see `DEST`'):
                add(b"'"+phrase.replace(b'DEST', dest)+b"'", bad)
            for delim in (b'|', b';', b',', b'[', b']'):
                add(b"'see https://example.test/a"+delim+dest+b"'", bad)
        for url in (b'https://example.test/a(b)/c?key=/value&next=/other',
                    b'https://[::1]/a/b?key=/value'):
            add(b"'see "+url+b"'", False)
        add(b"'see [ref](https://example.test/a?key=/value)'", False)
        add(b"'see [ref](https://example.test/a(b)/c)="+slash+b"notes'", True)
        add(b"'see cap"+b'https://example.test/a?key='+slash+b"notes'", True)
        add(b"'see key=file:"+slash*3+b"notes'", True)
        for encoded, bad in ((br'\x43:\x5cnotes', True),
                             (br'\x5c\x5chost\x5cshare', True),
                             (br'docs\x5cnotes', False)):
            add(br"cap$'12\x22\x20"+encoded+b"'", bad)
        # A literal backslash cannot escape a whitespace boundary a second time.
        add(b"cap'12"+bs+b' '+slash+b"example'", True)
        add(b'''cap'12" https://example.test/a' ''', False)
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp); (checkout/'scripts').mkdir()
            shutil.copyfile(ROOT/'package.json',checkout/'package.json')
            for filename in ('public_identity.py','artifacts.py'):
                shutil.copyfile(ROOT/'scripts'/filename,checkout/'scripts'/filename)
            self.check_identity_cases(checkout, cases)

    def check_identity_cases(self, checkout, cases):
        for filename, source, data, rejected in cases:
            with self.subTest(data=source, filename=filename, boundary='source'):
                (checkout/filename).write_bytes(source)
                proc=subprocess.run([sys.executable,'-B','scripts/public_identity.py',filename],cwd=checkout,capture_output=True)
                self.assertEqual(proc.returncode != 0,rejected,proc.stderr)
                if rejected:self.assertIn(('non-public identity: '+filename).encode(),proc.stderr)
            with self.subTest(data=data, boundary='TGZ'):
                package_read=package_bytes
                def member(path):
                    return data if path=='package/README.md' else package_read(path)
                with patch('artifacts.package_bytes',side_effect=member):
                    buf=io.BytesIO()
                    with tarfile.open(fileobj=io.BytesIO(self.pack)) as src, tarfile.open(fileobj=buf,mode='w:gz') as dest:
                        for entry in src:
                            payload=member(entry.name); entry.size=len(payload); dest.addfile(entry,io.BytesIO(payload))
                    if rejected:
                        with self.assertRaisesRegex(ValueError,'non-public identity: package/README'):check_pack(buf.getvalue())
                    else:check_pack(buf.getvalue())
            with self.subTest(data=data, boundary='ZIP'):
                files=kit_files(); files[KIT+'/'+'README.md']=data
                with patch('artifacts.kit_files',return_value=files):
                    buf=io.BytesIO(); build_kit(buf)
                    if rejected:
                        with self.assertRaisesRegex(ValueError,'non-public identity: '+KIT):check_zip(buf.getvalue())
                    else:check_zip(buf.getvalue())

    def test_decoded_archive_members(self):
        slash_escape = bytes([92])
        for prefix, reject in ((b'', True), (b'assets', False)):
            value = prefix + slash_escape + b'u002fopt/review/logo.svg'
            raw = b'{"asset":"' + value + b'"}'
            target = 'package/package.json'
            buf = io.BytesIO()
            with tarfile.open(fileobj=io.BytesIO(self.pack)) as src, tarfile.open(fileobj=buf, mode='w:gz') as dest:
                for entry in src:
                    payload = raw if entry.name == target else src.extractfile(entry).read()
                    entry.size = len(payload); dest.addfile(entry, io.BytesIO(payload))
            with patch('artifacts.package_bytes', side_effect=lambda n: raw if n == target else package_bytes(n)):
                if reject:
                    with self.assertRaisesRegex(ValueError, 'non-public identity: '+target): check_pack(buf.getvalue())
                else: check_pack(buf.getvalue())
            for member, payload in [('example/index.html', b'<script>const logo="'+value+b'";</script>'),
                                    ('example/index.html', b"<button onclick=\"load('"+value+b"')\">Logo</button>"),
                                    ('example/index.html', b'<style>.x {background:url("'+prefix+slash_escape+b'2f opt/logo.svg")}</style>'),
                                    ('contracts/quote-operation-v1/manifest.json', raw)]:
                files = kit_files(); target = KIT+'/'+member; files[target] = payload
                with patch('artifacts.kit_files', return_value=files):
                    buf = io.BytesIO(); build_kit(buf)
                    if reject:
                        with self.assertRaisesRegex(ValueError, 'non-public identity: '+target): check_zip(buf.getvalue())
                    else: check_zip(buf.getvalue())

    def test_undeclared_source_change(self):
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)
            for name in inventory('repo'):
                dest = checkout/name; dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(repo_bytes(ROOT/name))
            manifest = checkout/'audit/extraction.json'
            original = manifest.read_bytes()
            for row in json.loads(original)['files']:
                source = checkout/row['path']; before = source.read_bytes()
                source.write_bytes(before+b'\n')
                forged = json.loads(original)
                next(r for r in forged['files'] if r['path']==row['path'])['sha256'] = sha256(source.read_bytes()).hexdigest()
                manifest.write_text(json.dumps(forged))
                result = subprocess.run(['node','scripts/verify-source.mjs'],cwd=checkout,capture_output=True,text=True)
                self.assertNotEqual(result.returncode,0); self.assertIn('AssertionError',result.stderr)
                self.assertIn(row['path'],result.stderr)
                source.write_bytes(before); manifest.write_bytes(original)

    def test_consumers(self):
        exercise(self.pack,self.kit)

    def test_public_source_in_shipped_guides(self):
        link = b'<https://github.com/Dora-com-mx/quote-cards>'
        with zipfile.ZipFile(io.BytesIO(self.kit)) as kit:
            self.assertIn(link, kit.read(f'{KIT}/README.md'))
        with tarfile.open(fileobj=io.BytesIO(self.pack), mode='r:gz') as pack:
            self.assertIn(link, pack.extractfile('package/README.md').read())

    def test_consumer_rejects_before_npm(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            marker = directory/'npm-called'
            fake = directory/'npm'
            fake.write_text('#!/bin/sh\n: > "$NPM_MARKER"\nexit 91\n'); fake.chmod(0o700)
            env = dict(os.environ, PATH=tmp+os.pathsep+os.environ['PATH'], NPM_MARKER=str(marker))
            tarball = directory/TGZ; tarball.write_bytes(self.pack+b'changed')
            pin = sha256(self.pack).hexdigest()
            link = directory/'link'; link.symlink_to(tarball)
            oversized = directory/'oversized'; oversized.write_bytes(bytes(2_000_001))
            for args,error in [([oversized,sha256(oversized.read_bytes()).hexdigest()],'exceeds 2,000,000 bytes'),
                               ([tarball,pin],'SHA-256 mismatch'),([tarball],'expected-sha256'),
                               ([link,sha256(tarball.read_bytes()).hexdigest()],'ELOOP'),([directory,pin],'regular file')]:
                with self.subTest(error=error):
                    result = subprocess.run(['node','test/consumer.mjs',*args],cwd=ROOT,env=env,capture_output=True,text=True)
                    self.assertNotEqual(result.returncode,0); self.assertIn(error,result.stderr)
                    self.assertFalse(marker.exists(),'npm ran before verification')

    def test_bad_zip(self):
        for extra in ('../outside','/'+'absolute',KIT+'/'+'index.js',KIT+'/'+'extra'):
            buf=io.BytesIO(self.kit)
            with warnings.catch_warnings(), zipfile.ZipFile(buf,'a') as z:
                warnings.simplefilter('ignore');z.writestr(extra,b'')
            with self.assertRaises(ValueError):check_zip(buf.getvalue())
        altered=self.kit.replace(b'Quote Cards',b'Quote Carts',1)
        with self.assertRaises((ValueError,zipfile.BadZipFile)):check_zip(altered)

    def test_zip_metadata_rejected_before_payload_or_consumers(self):
        buf=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(self.kit)) as src, zipfile.ZipFile(buf,'w') as dst:
            entries=src.infolist()
            for entry in entries:
                payload=src.read(entry)
                dst.writestr(entry,payload,compress_type=zipfile.ZIP_DEFLATED if entry is entries[-1] else zipfile.ZIP_STORED)
        inconsistent=bytearray(self.kit)
        offset=inconsistent.rindex(b'PK\x01\x02')
        struct.pack_into('<I',inconsistent,offset+20,0)
        read_text=Path.read_text
        for kit in (buf.getvalue(),bytes(inconsistent)):
            # Pin the fixture so we exercise structural verification, not just hash rejection.
            pins={ZIP:sha256(kit).hexdigest(),TGZ:sha256(self.pack).hexdigest()}
            with patch.object(Path,'read_text',lambda p: json.dumps(pins) if p == ROOT/'audit/release-hashes.json' else read_text(p)), \
                 patch.object(zipfile.ZipFile,'open') as payload, \
                 patch.object(tempfile,'TemporaryDirectory') as extraction, patch.object(subprocess,'run') as consumer:
                with self.assertRaisesRegex(ValueError,'kit storage or size'):exercise(self.pack,kit)
                payload.assert_not_called(); extraction.assert_not_called(); consumer.assert_not_called()

    def test_documented_accept_receipt(self):
        select = runpy.run_path(str(ROOT/'scripts/verify-release.py'))['receipt_path']
        prefix = 'python3 scripts/verify-release.py --accept artifacts --receipt-dir '
        canonical = '"$(cd .. && pwd -P)' + '/' + 'accepted-receipts"'
        with tempfile.TemporaryDirectory(prefix='receipt docs ') as tmp:
            checkout = Path(tmp)/'checkout'; checkout.mkdir()
            with chdir(checkout):
                received = Path('artifacts'); received.mkdir()
                for doc in (ROOT/'README.md', PKG/'RELEASE.md'):
                    with self.subTest(doc=doc):
                        commands = re.findall(r'`(python3 scripts/verify-release\.py --accept [^`]+)`', doc.read_text())
                        self.assertEqual(commands, [prefix + canonical])
                        # Expand the documented shell words without recursively running the release suite.
                        argv = subprocess.check_output(['sh','-c', 'set -- ' + commands[0] + '; printf "%s\\n" "$@"'], text=True).splitlines()
                        self.assertEqual(argv, prefix.split() + [str(checkout.parent/'accepted-receipts')])
                        self.assertEqual(select(Path(argv[-1]), received), checkout.parent/'accepted-receipts')
                with self.assertRaisesRegex(ValueError, 'must not traverse'):
                    select(Path('../accepted-receipts'), received)

    def test_local_archive_symlink_stops_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)/'checkout'
            for name in inventory('repo'):
                dest = checkout/name; dest.parent.mkdir(parents=True,exist_ok=True)
                shutil.copyfile(ROOT/name,dest)
            output = checkout/'artifacts'; output.mkdir()
            sentinel = Path(tmp)/'sentinel'; original = b'unchanged\x00'; sentinel.write_bytes(original)
            marker = Path(tmp)/'consumer-called'
            for tool in ('node','npm','chromium'):
                stub = Path(tmp)/tool
                stub.write_text('#!/bin/sh\n: > "$MARKER"\nexit 91\n'); stub.chmod(0o700)
            env = dict(os.environ,PATH=tmp+os.pathsep+os.environ['PATH'],MARKER=str(marker),CHROMIUM_BIN='chromium')
            for name in (TGZ,ZIP):
                with self.subTest(name=name):
                    link = output/name; link.symlink_to(sentinel)
                    result = subprocess.run([sys.executable,'scripts/verify-release.py','--uncommitted-preview'],
                                            cwd=checkout,env=env,capture_output=True,text=True)
                    self.assertNotEqual(result.returncode,0); self.assertIn(name+' is not a regular file',result.stderr)
                    self.assertEqual(result.stdout,''); self.assertEqual(list(output.iterdir()),[link])
                    self.assertTrue(link.is_symlink()); self.assertEqual(sentinel.read_bytes(),original)
                    self.assertFalse(marker.exists())
                    command = 'pack:sdk' if name == TGZ else 'kit'
                    result = subprocess.run(['npm','run',command], cwd=checkout,capture_output=True,text=True)
                    self.assertNotEqual(result.returncode,0); self.assertIn(name+' is not a regular file',result.stderr)
                    self.assertFalse((checkout/'packages/quote-cards-sdk/dist').exists())
                    self.assertEqual(list(output.iterdir()),[link])  # no new archive, temp file or receipt
                    self.assertTrue(link.is_symlink()); self.assertEqual(sentinel.read_bytes(),original)
                    link.unlink()

    def test_public_build_input_preflight(self):
        def snapshot(path):
            return {p.relative_to(path): (p.stat().st_ino, p.read_bytes() if p.is_file() else None)
                    for p in path.rglob('*')}

        with tempfile.TemporaryDirectory() as tmp:
            checkout = Path(tmp)/'checkout'
            for name in inventory('repo'):
                dest = checkout/name; dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT/name, dest)
            sdk = checkout/PKG.relative_to(ROOT)
            shutil.copytree(PKG/'dist', sdk/'dist')
            (sdk/'dist/preexisting').write_bytes(b'preserve this dist')

            def rejected(command):
                result = subprocess.run(['npm','run',command], cwd=checkout, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('build_preflight', result.stderr)
                self.assertNotIn('node scripts/build.mjs', result.stdout)
                self.assertFalse((checkout/'artifacts').exists())  # no publication or receipt

            for directory in (sdk.parent, sdk):
                sentinel = Path(tmp)/'sentinel-tree'
                directory.rename(sentinel); directory.symlink_to(sentinel, target_is_directory=True)
                before = snapshot(sentinel)
                for command in ('pack:sdk','kit'):
                    with self.subTest(directory=directory.name, command=command):
                        rejected(command)
                        self.assertEqual(snapshot(sentinel), before)
                directory.unlink(); sentinel.rename(directory)

            # Identical bytes must not make an unsafe source trustworthy to check_zip.
            for source in (checkout/'kit/README.md', checkout/'kit/example/demo.js', sdk/'API.md'):
                sentinel = Path(tmp)/'outside'; original = source.read_bytes()
                source.rename(sentinel); source.symlink_to(sentinel)
                rejected('kit')
                result = subprocess.run([sys.executable,'-B','-c',
                    "import sys; sys.path.insert(0,'scripts'); from artifacts import check_zip; check_zip(sys.stdin.buffer.read())"],
                    cwd=checkout, input=self.kit, capture_output=True)
                self.assertNotEqual(result.returncode, 0); self.assertIn(b'Too many levels', result.stderr)
                self.assertEqual(sentinel.read_bytes(), original)
                source.unlink(); sentinel.rename(source)

    def test_receipt_paths_and_symlink(self):
        release=runpy.run_path(str(ROOT/'scripts/verify-release.py'))
        select=release['receipt_path']; publish=release['publish_receipt']
        with tempfile.TemporaryDirectory() as tmp:
            parent=Path(tmp); received=parent/'input'; received.mkdir()
            sentinel=parent/'sentinel'; original=b'unchanged\x00'; sentinel.write_bytes(original)
            trusted=parent/'trusted'; trusted.mkdir()
            link=trusted/'preview-accept-receipt.json'; link.symlink_to(sentinel)
            alias=parent/'alias'; alias.symlink_to(received,target_is_directory=True)
            for output in (None,received,received/'nested',alias/'nested',trusted,sentinel):
                with self.subTest(output=output), self.assertRaises(ValueError):select(output,received)
            with self.assertRaisesRegex(ValueError,'not a regular file'):
                publish(trusted,link.name,{},fresh=False)
            self.assertTrue(link.is_symlink()); self.assertEqual(list(trusted.iterdir()),[link])
            self.assertEqual(sentinel.read_bytes(),original); self.assertEqual(list(received.iterdir()),[])

    def test_bad_tar(self):
        for name in ('../outside','package/extra','package/index.d.ts'):
            buf=io.BytesIO()
            with tarfile.open(fileobj=buf,mode='w:gz') as dest,tarfile.open(fileobj=io.BytesIO(self.pack)) as src:
                for member in src:dest.addfile(member,src.extractfile(member))
                dest.addfile(tarfile.TarInfo(name))
            with self.assertRaises(ValueError):check_pack(buf.getvalue())
        with self.assertRaises(ValueError):check_pack(gzip.compress(gzip.decompress(self.pack).replace(b'MIT License',b'MIT LicensX',1)))

    def test_symlink(self):
        link=Path(self.tmp.name)/'link';link.symlink_to(ZIP)
        with self.assertRaises(OSError):archive_bytes(link)

if __name__=='__main__':
    if len(sys.argv)==3:exercise(archive_bytes(sys.argv[1]),archive_bytes(sys.argv[2]))
    else:unittest.main()
