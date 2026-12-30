"""Search stars where no planet is listed. Anything found is only a candidate!

    .venv\\Scripts\\python hunt.py            search every star in hunt_list.json
    .venv\\Scripts\\python hunt.py download   first fetch the recordings that are missing

hunt_list.json holds small, nearby stars (width in Suns under 0.65) that were not on NASA's
lists of confirmed planets or TESS candidates in December 2026.
"""

import json
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import stack_planet
from find_planet import load_star, planet_radius
from stars import DATA, fetch
from wave_remover import clean

HERE = Path(__file__).parent
RESULTS = HERE / "hunt_results.json"
EARTHS_PER_JUPITER = 11.21


def hunt_stars():
    return json.loads((HERE / "hunt_list.json").read_text(encoding="utf-8"))


def file_for(star):
    return DATA / "hunt" / f"tic{star['tic']}_sector{star['sector']}.fits"


def check(star):
    time, light = load_star(file_for(star))
    time, flat, how = clean(time, light)
    answer = stack_planet.search_flat(time, flat)
    return {
        **star, "waves": how, "found": bool(answer["found"]), "why": answer["why"],
        "strength": float(answer["strength"]), "orbit": float(answer["orbit"]),
        "middle": float(answer["middle"]), "hours": float(answer["hours"]),
        "depth": float(answer["depth"]), "dips": len(answer["dips"]), "noise": float(answer["noise"]),
        "earths": float(planet_radius(max(answer["depth"], 0), star["radius"]) * EARTHS_PER_JUPITER),
    }


def download_all():
    (DATA / "hunt").mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(5) as pool:
        jobs = [pool.submit(fetch, f"TIC {s['tic']}", s["tic"], s["sector"], file_for(s)) for s in hunt_stars()]
        for job in jobs:
            print(job.result(), flush=True)


def main():
    if "download" in sys.argv:
        download_all()
    stars = [s for s in hunt_stars() if file_for(s).exists()]
    with ProcessPoolExecutor(5) as pool:
        results = sorted(pool.map(check, stars), key=lambda r: -r["strength"])
    RESULTS.write_text(json.dumps(results, indent=1), encoding="utf-8")
    print(f"{'star':<16}{'sector':>6}{'strength':>9}{'orbit':>9}{'dip %':>8}{'dips':>5}{'Earths':>8}  result")
    for r in results:
        print(f"TIC {r['tic']:<12}{r['sector']:>6}{r['strength']:>9.1f}{r['orbit']:>9.4f}{r['depth'] * 100:>8.3f}"
              f"{r['dips']:>5}{r['earths']:>8.1f}  {'LOOK CLOSER' if r['found'] else 'nothing found'} ({r['why']})")
    print(f"\nSearched {len(results)} stars. Worth a closer look: {sum(r['found'] for r in results)}")


if __name__ == "__main__":
    main()
