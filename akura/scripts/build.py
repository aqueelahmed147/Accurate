#!/usr/bin/env python3
"""Bundle src/common.js + src/providers/*.js into standalone Nuvio providers/*.js files."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMMON_PATH = ROOT / "src" / "common.js"
SRC_PROVIDERS_DIR = ROOT / "src" / "providers"
OUT_PROVIDERS_DIR = ROOT / "providers"


def build():
    common_code = COMMON_PATH.read_text(encoding="utf-8").strip()
    # Strip duplicate "use strict"; when combining
    if common_code.startswith('"use strict";'):
        common_code = common_code[len('"use strict";'):].lstrip()

    OUT_PROVIDERS_DIR.mkdir(parents=True, exist_ok=True)
    built = []
    for src_file in sorted(SRC_PROVIDERS_DIR.glob("*.js")):
        prov_code = src_file.read_text(encoding="utf-8").strip()
        if prov_code.startswith('"use strict";'):
            prov_code = prov_code[len('"use strict";'):].lstrip()
        bundle = (
            '"use strict";\n\n'
            "// --- Shared Nuvio / CloudStream Helpers ---\n"
            f"{common_code}\n\n"
            "// --- Provider Implementation ---\n"
            f"{prov_code}\n"
        )
        out_file = OUT_PROVIDERS_DIR / src_file.name
        out_file.write_text(bundle, encoding="utf-8")
        built.append(src_file.name)
    print(f"Built {len(built)} standalone providers: {', '.join(built)}")


if __name__ == "__main__":
    build()
