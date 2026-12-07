import argparse, io, subprocess, sys
sys.dont_write_bytecode = True
from artifacts import ROOT, OUT, TGZ, ZIP, sdk_bytes, build_kit, build_preflight, check_destination, publication_directory, publish_file


def main():
    parser = argparse.ArgumentParser(description='Build and atomically install a local archive.')
    parser.add_argument('--sdk', action='store_true')
    parser.add_argument('--build', action='store_true', help='build SDK inputs first')
    args = parser.parse_args()
    name = TGZ if args.sdk else ZIP
    if args.build:
        build_preflight()
    with publication_directory(OUT) as directory:
        check_destination(directory, name)
        if args.build:
            subprocess.run(['npm','run','build'], cwd=ROOT, check=True)
        if args.sdk:
            data = sdk_bytes()
        else:
            buf = io.BytesIO()
            build_kit(buf)
            data = buf.getvalue()
        publish_file(directory, name, data)


if __name__ == '__main__': main()
