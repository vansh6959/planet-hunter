"""Measure every planet we can find and save it for the 3D page.

    .venv\\Scripts\\python build_planet_data.py

Orbit, size and the shape of the dip come from OUR measurements (stack_planet.py).
Things a dip cannot tell us come from the NASA Exoplanet Archive, December 2026.
"""

import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

import stack_planet
from find_planet import load_star, planet_radius
from stars import KNOWN_PLANETS, file_for

OUTPUT = Path(__file__).parent / "page" / "planets_data.js"
LIGHT_YEARS_PER_PARSEC = 3.2616
SUN_RADII_PER_AU = 215.03  # AU = the distance from Earth to the Sun

# star: (temperature in Celsius + 273, mass in Suns, distance in parsecs,
#        how far from the star's middle the planet crosses: 0 = middle, 1 = edge)
PUBLISHED = {
    "WASP-18": (6432, 1.294, 123.483, 0.36),
    "WASP-121": (6628, 1.330, 269.898, 0.10),
    "HD 209458": (6091, 1.230, 48.3016, 0.507),
    "WASP-126": (5800, 1.120, 216.526, 0.30),
    "LHS 3844": (3080, 0.151, 14.8846, 0.137),
    "pi Men": (5998, 1.070, 18.2702, 0.61),
}


def stacked_curve(time, answer, points=60):
    """The average shape of the dip: hours from its middle, and brightness change in %."""
    view = 2 * answer["hours"]
    hours = stack_planet.hours_from_dip(time, answer["orbit"], answer["middle"])
    slot = np.floor((hours + view) / (2 * view) * points).astype(int)
    curve = []
    for i in range(points):
        inside = answer["flat"][slot == i]
        if len(inside):
            curve.append([round(((i + 0.5) / points * 2 - 1) * view, 3), round((np.mean(inside) - 1) * 100, 5)])
    return curve


def measure(name):
    _, _, star_radius, planets = KNOWN_PLANETS[name]
    time, light = load_star(file_for(name))
    answer = stack_planet.search(time, light)
    if not answer["found"]:
        return name, None, answer["why"]

    temperature, mass, parsecs, crossing = PUBLISHED[name]
    # Kepler's law: a longer year or a heavier star means a wider orbit.
    distance_au = (mass * (answer["orbit"] / 365.25) ** 2) ** (1 / 3)
    letter = min(planets, key=lambda p: abs(planets[p][0] - answer["orbit"]))
    return name, {
        "star": name, "planet": f"{name} {letter}",
        "orbitDays": answer["orbit"], "depth": answer["depth"], "dips": len(answer["dips"]),
        "planetJupiters": planet_radius(answer["depth"], star_radius),
        "planetInStars": float(np.sqrt(answer["depth"])),       # planet width / star width
        "distanceInStars": distance_au * SUN_RADII_PER_AU / star_radius,  # orbit / star radius
        "distanceAu": distance_au, "crossing": crossing,
        "starRadius": star_radius, "starTemperature": temperature,
        "lightYears": parsecs * LIGHT_YEARS_PER_PARSEC,
        "curve": stacked_curve(time, answer),
    }, answer["why"]


def main():
    found = []
    with ProcessPoolExecutor(4) as pool:
        for name, planet, why in pool.map(measure, KNOWN_PLANETS):
            print(f"{name:<11}{'added' if planet else 'left out'} ({why})")
            if planet:
                found.append(planet)
    OUTPUT.write_text("// Made by build_planet_data.py. Do not edit by hand.\n"
                      f"const PLANETS = {json.dumps(found)};\n", encoding="utf-8")
    print(f"Saved {len(found)} planets: {OUTPUT}")


if __name__ == "__main__":
    main()
