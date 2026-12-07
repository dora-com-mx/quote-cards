import sys
sys.dont_write_bytecode = True
from artifacts import OUT, TGZ, check_pack, archive_bytes

check_pack(archive_bytes(sys.argv[1] if len(sys.argv)>1 else OUT/TGZ))
