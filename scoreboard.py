"""Race both planet finders on every test star: hits, misses and false alarms.

    .venv\\Scripts\\python scoreboard.py        (takes about half a minute)
"""

from concurrent.futures import ProcessPoolExecutor

import numpy as np
import matplotlib.pyplot as plt

import find_planet
import stack_planet
from stars import STARS, file_for

SAME_ORBIT = 0.01  # our orbit matches a published one if it is within 1%
PICTURE = "scoreboard.png"


def judge(answer, planets):
    """Compare a finder's answer with what astronomers already know."""
    if not answer["found"]:
        # Quiet does not prove there is no planet. We only know we missed one if others found it.
        return "MISSED" if planets else "nothing found"
    if not planets:
        return "FALSE ALARM?"
    for planet, (orbit, _) in planets.items():
        if abs(answer["orbit"] / orbit - 1) < SAME_ORBIT:
            return f"found {planet}"
    return "WRONG ORBIT"


def check(name):
    time, light = find_planet.load_star(file_for(name))
    return name, time, find_planet.search(time, light), stack_planet.search(time, light)


def main():
    figure, axes = plt.subplots(6, 3, figsize=(15, 16), layout="constrained")
    results = []
    print(f"{'star':<15}{'simple':<15}{'stacking':<15}{'orbit':>9}{'radius':>8}  why (stacking)")
    with ProcessPoolExecutor(4) as pool:
        for axis, (name, time, simple, stacked) in zip(axes.flat, pool.map(check, STARS)):
            _, _, star_radius, planets = STARS[name]
            verdicts = judge(simple, planets), judge(stacked, planets)
            results.append((bool(planets), *verdicts))
            orbit = radius = "-"
            if stacked["found"]:
                orbit = f"{stacked['orbit']:.4f}"
                if star_radius:
                    radius = f"{find_planet.planet_radius(stacked['depth'], star_radius):.3f}"
            print(f"{name:<15}{verdicts[0]:<15}{verdicts[1]:<15}{orbit:>9}{radius:>8}  {stacked['why']}")

            percent = (stacked["flat"] - 1) * 100
            axis.plot(time, percent, ".", ms=1, color="#257de0")
            if stacked["found"]:
                axis.plot(stacked["dips"], np.full(len(stacked["dips"]), percent.min()), "^", ms=5, color="#f47230")
            axis.set_title(f"{name}: {verdicts[1]}", loc="left", fontsize=11, color="#191919")
            axis.spines[["top", "right"]].set_visible(False)
            axis.tick_params(colors="#666666", labelsize=8)
    for axis in axes.flat[len(STARS):]:
        axis.set_visible(False)
    figure.supxlabel("Time (days, TESS clock)")
    figure.supylabel("Brightness change (%), slow waves removed. Triangles = dips of the planet found by stacking")
    figure.savefig(PICTURE, dpi=80)

    for column, finder in ((1, "Simple"), (2, "Stacking")):
        known = [row[column] for row in results if row[0]]
        empty = [row[column] for row in results if not row[0]]
        print(f"\n{finder}: found {sum(v.startswith('found') for v in known)} of {len(known)} planet stars, "
              f"{empty.count('FALSE ALARM?')} possible false alarms on {len(empty)} others", end="")
    print(f"\nPicture saved: {PICTURE}")


if __name__ == "__main__":
    main()
