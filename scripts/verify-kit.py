import sys
sys.dont_write_bytecode = True
from artifacts import OUT, ZIP, archive_bytes, check_zip

check_zip(archive_bytes(sys.argv[1] if len(sys.argv)>1 else OUT/ZIP))
