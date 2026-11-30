"""Run the whole UniCiv pipeline in order.

    .venv/Scripts/python pipeline/run_all.py

Every HTTP response is cached under data/raw/, so a re-run after the first full run is offline.
The curated tables (pipeline/curated/*.json) are inputs and are not regenerated here; rebuild them
with pipeline/curated/build_curated.py if needed.
"""
from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
STEPS = ["fetch_openalex.py", "fetch_wikidata.py", "fetch_wikidata_zh.py", "fetch_worldbank.py", "build_grid.py", "build.py"]


def main() -> int:
    for step in STEPS:
        t = time.time()
        print(f"\n=== {step}", flush=True)
        r = subprocess.run([sys.executable, str(HERE / step)], cwd=str(HERE))
        if r.returncode != 0:
            print(f"!!! {step} failed with exit code {r.returncode}", flush=True)
            return r.returncode
        print(f"=== {step} done in {time.time() - t:.1f}s", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
