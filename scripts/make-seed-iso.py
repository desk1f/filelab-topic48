"""Build a cloud-init CIDATA seed ISO for Ubuntu Server autoinstall.

Usage: python -I scripts/make-seed-iso.py SEED_DIR OUTPUT_ISO
SEED_DIR must contain user-data and meta-data. The volume label CIDATA is what
subiquity/cloud-init looks for on attached media.
"""
import io
import sys
import os
import pycdlib

seed_dir, out_iso = sys.argv[1], sys.argv[2]
iso = pycdlib.PyCdlib()
iso.new(interchange_level=3, joliet=3, rock_ridge="1.09", vol_ident="CIDATA")
for name in ("user-data", "meta-data"):
    with open(os.path.join(seed_dir, name), "rb") as f:
        data = f.read()
    iso.add_fp(
        io.BytesIO(data),
        len(data),
        f"/{name.upper().replace('-', '_')}.;1",
        rr_name=name,
        joliet_path=f"/{name}",
    )
iso.write(out_iso)
iso.close()
print(f"seed ISO written: {out_iso}")
