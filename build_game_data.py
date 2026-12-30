"""Pack the stars for the hide-a-planet game.

    .venv\\Scripts\\python build_game_data.py

Star widths and masses come from NASA's TESS Input Catalog, compared with our Sun.
"""

import json
from pathlib import Path

import numpy as np

from build_page_data import pack
from find_planet import load_star
from stack_planet import flatten
from stars import DATA, file_for
from wave_remover import RESTLESS, restlessness

OUTPUT = Path(__file__).parent / "page" / "game_data.js"

# name on the page, TIC number, recording, width, mass
STARS = [
    ("Small, calm star", 419012256, DATA / "hunt" / "tic419012256_sector2.fits", 0.634, 0.640),
    ("Tiny star", 224269420, DATA / "hunt" / "tic224269420_sector106.fits", None, None),
    ("Star like our Sun", 167305688, file_for("TIC 167305688"), 0.948, 0.990),
    ("Big, hot star", 260947689, file_for("TIC 260947689"), 1.814, 2.380),
    # Spins every 0.635 days, faster than the wave remover can follow, and it flares.
    ("Fast-spinning star", 47423224, DATA / "hunt" / "tic47423224_sector2.fits", None, None),
]


def main():
    hunted = {s["tic"]: s for s in json.loads((Path(__file__).parent / "hunt_list.json").read_text(encoding="utf-8"))}
    stars = []
    for name, tic, path, radius, mass in STARS:
        time, light = load_star(path)
        length = time[-1] - time[0]
        limits = -32767, 32767
        flat = flatten(time, light)
        # Restless stars also need the untouched light, so the page can remove their quick waves.
        extra = {"raw": pack(np.clip((light - 1) * 1e6, *limits), "<i2")} if restlessness(flat) > RESTLESS else {}
        stars.append({
            "name": name, "tic": tic, "start": time[0], "length": length,
            "radius": radius or hunted[tic]["radius"], "mass": mass or hunted[tic]["mass"],
            "time": pack((time - time[0]) / length * 65535, "<u2"),
            "flat": pack(np.clip((flat - 1) * 1e6, *limits), "<i2"), **extra,
        })
    OUTPUT.write_text("// Made by build_game_data.py. Do not edit by hand.\n"
                      f"const GAME_STARS = {json.dumps(stars)};\n", encoding="utf-8")
    print(f"Packed {len(stars)} stars, {OUTPUT.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
