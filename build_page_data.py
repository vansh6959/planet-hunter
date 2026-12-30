"""Pack every star's recording into one small file for the interactive page.

    .venv\\Scripts\\python build_page_data.py

Run it again after changing stars.py or the wave flattening. Then open page/index.html.
"""

import base64
import json
from pathlib import Path

import numpy as np

from find_planet import load_star
from stack_planet import flatten
from stars import DATA, STARS, file_for

# One restless star from our own hunt: it spins every 0.635 days. Name, TIC number, recording, width.
EXTRA = [("TIC 47423224 (spins fast)", 47423224, DATA / "hunt" / "tic47423224_sector2.fits", 0.2297)]
OUTPUT = Path(__file__).parent / "page" / "stars_data.js"


def pack(numbers, kind):
    return base64.b64encode(np.round(numbers).astype(kind).tobytes()).decode()


def main():
    stars = []
    chosen = [(name, tic, file_for(name), radius, planets) for name, (tic, _, radius, planets) in STARS.items()]
    chosen += [(name, tic, path, radius, {}) for name, tic, path, radius in EXTRA]
    for name, tic, path, star_radius, planets in chosen:
        time, light = load_star(path)
        length = time[-1] - time[0]
        # Whole numbers take less space. Brightness change is stored in millionths of the
        # star's light, and time in 65535 equal steps (about 37 seconds each).
        limits = -32767, 32767
        stars.append({
            "name": name, "tic": tic, "start": time[0], "length": length, "starRadius": star_radius,
            "planets": [{"name": p, "orbit": o, "radius": r} for p, (o, r) in planets.items()],
            "time": pack((time - time[0]) / length * 65535, "<u2"),
            "raw": pack(np.clip((light - 1) * 1e6, *limits), "<i2"),
            "flat": pack(np.clip((flatten(time, light) - 1) * 1e6, *limits), "<i2"),
        })
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_text("// Made by build_page_data.py. Do not edit by hand.\n"
                      f"const STAR_DATA = {json.dumps(stars)};\n", encoding="utf-8")
    print(f"Packed {len(stars)} stars, {OUTPUT.stat().st_size / 1e6:.1f} MB: {OUTPUT}")


if __name__ == "__main__":
    main()
