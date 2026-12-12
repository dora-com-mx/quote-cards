"""Verify twice from one clean commit, or verify received files without repacking."""
import argparse, os, subprocess, sys, tempfile
from contextlib import nullcontext
sys.dont_write_bytecode=True
from artifacts import *


def run(cwd,*args):
    subprocess.run(args,cwd=cwd,check=True)


def git(*args):
    return subprocess.check_output(['git',*args],cwd=ROOT)


def receipt_path(output, received):
    require(received is None or output is not None, '--accept requires --receipt-dir')
    path = (output or OUT/'receipts').absolute()
    require(path == path.resolve(), 'receipt directory must not traverse symlinks or ..')
    for ancestor in path.parents:
        if not ancestor.exists() and ancestor == OUT and received is None:
            continue  # locally built artifacts create OUT before publication
        st = ancestor.stat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid in (0,os.geteuid())
                and (not st.st_mode & 0o022 or st.st_mode & stat.S_ISVTX), 'untrusted receipt parent')
    if received is not None:
        require(received.is_dir() and received.absolute() == received.resolve(), 'invalid input directory')
        require(not path.is_relative_to(received.resolve()), 'receipt directory must be outside input')
        require(not os.path.lexists(path), 'receipt directory must be fresh')
    return path


def publish_receipt(path, filename, receipt, fresh):
    with publication_directory(path, fresh) as directory:
        publish_file(directory, filename, (json.dumps(receipt,indent=2)+'\n').encode())


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--accept',type=Path,metavar='DIRECTORY')
    parser.add_argument('--uncommitted-preview',action='store_true',help='pre-commit rehearsal only; never attests a commit')
    parser.add_argument('--receipt-dir',type=Path,help='trusted receipt directory; must be new and outside input with --accept')
    args=parser.parse_args()
    receipts=receipt_path(args.receipt_dir,args.accept)
    with (nullcontext(None) if args.accept else publication_directory(OUT)) as output:
        if output is not None:
            for name in (TGZ,ZIP): check_destination(output, name)
        verify(args, receipts, output)


def verify(args, receipts, output):
    run(ROOT,'node','scripts/verify-source.mjs')
    require_pack_toolchain()
    paths=inventory('repo')
    if args.uncommitted_preview:
        require(subprocess.run(['git','rev-parse','--verify','-q','HEAD'],cwd=ROOT).returncode==1,'preview only for unborn HEAD')
        commit=None
        snapshot={p:repo_bytes(ROOT/p) for p in paths}
    else:
        commit=git('rev-parse','--verify','HEAD^{commit}').decode().strip()
        require(not git('status','--porcelain','--untracked-files=all'),'source tree must be clean')
        require(sorted(git('ls-tree','-r','--name-only',commit).decode().splitlines())==paths,'commit inventory')
        snapshot={p:git('show',commit+':'+p) for p in paths}
    tree=sha256(b''.join(p.encode()+b'\0'+sha256(b).digest() for p,b in snapshot.items())).hexdigest()
    accepted=None
    for _ in range(1 if args.accept else 2):
        with tempfile.TemporaryDirectory() as tmp:
            candidate=Path(tmp)
            for name,data in snapshot.items():
                file=candidate/name;file.parent.mkdir(exist_ok=True,parents=True);file.write_bytes(data)
            run(candidate,'npm','ci','--ignore-scripts','--no-fund','--no-audit')
            for target in ('source','contracts','build','typecheck'):run(candidate,'npm','run',target)
            staging=candidate/'artifacts'
            if args.accept:
                for name in (TGZ,ZIP):(staging/name).write_bytes(archive_bytes(args.accept/name))
            else:
                run(candidate,sys.executable,'-B','scripts/build-kit.py','--sdk')
                run(candidate,sys.executable,'-B','scripts/build-kit.py')
            run(candidate,sys.executable,'-B','test/artifacts.py',str(staging/TGZ),str(staging/ZIP))
            run(candidate,'node','--test',*sorted(str(p.relative_to(candidate)) for p in (candidate/'test').glob('*.test.mjs')))
            pair={name:archive_bytes(staging/name) for name in (TGZ,ZIP)}
            require(accepted is None or pair==accepted,'artifacts differ between clean builds')
            accepted=pair
    hashes={name:sha256(data).hexdigest() for name,data in accepted.items()}
    receipt=dict(version=VERSION,commit=commit,sourceSha256=tree,lockSha256=sha256(snapshot['package-lock.json']).hexdigest(),
                 mode='accept-existing' if args.accept else 'two-clean-builds', artifacts=hashes)
    provenance=json.loads(snapshot['audit/extraction.json'])
    receipt.update(tree=git('rev-parse',commit+'^{tree}').decode().strip() if commit else None,
                   supersedes=provenance['supersedes'],sourceLineage=provenance['sourceLineage'],
                   sourceInputs=provenance['files'],moduleAppend=provenance['moduleAppend'],members={TGZ:inventory('pack'),ZIP:inventory('kit')})
    if output is not None:
        for name,data in accepted.items(): publish_file(output, name, data)
    filename=('preview-' if not commit else '')+('accept-' if args.accept else '')+'receipt.json'
    publish_receipt(receipts,filename,receipt,fresh=args.accept is not None)
    print(json.dumps(receipt,indent=2))

if __name__=='__main__':main()
