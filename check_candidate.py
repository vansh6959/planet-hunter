"""Try to prove that a candidate is NOT a planet.

    .venv\\Scripts\\python check_candidate.py            check everything hunt.py wants a closer look at
    .venv\\Scripts\\python check_candidate.py 12345678   check one star by its TIC number

Passing every test does not make it a planet. It only means we failed to kill it.
"""

import json
import sys
import warnings
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np
from astropy.io import fits
from astropy.wcs import WCS

import stack_planet
from find_planet import load_star
from hunt import RESULTS, file_for

# ---------------------------------------------------------------- CHANGE THESE
SURE = 4             # a difference counts if it is this many times bigger than its own error
SECOND_DIP_SHARE = 0.1  # a second dip deeper than this share of the main one means a star
BIGGEST_PLANET = 22  # in Earths. Wider than this is almost certainly a star
OUR_STAR_ARCSECONDS = 10  # closer than this, TESS cannot tell it apart from our star (1 pixel = 21)
SUN_RADII_PER_AU = 215.03


def compare(values, inside, outside):
    """Average inside the dips minus average beside them, and how many errors that is."""
    a, b = values[inside], values[outside]
    a, b = a[np.isfinite(a)], b[np.isfinite(b)]
    difference = np.mean(a) - np.mean(b)
    error = np.sqrt(np.var(a) / len(a) + np.var(b) / len(b))
    return difference, difference / error if error else 0


def remove_waves(time, values):
    """Same one-day flattening as the finder, but subtracting, for positions and background."""
    points = np.arange(time[0], time[-1], 0.05)
    starts, ends = np.searchsorted(time, points - 0.5), np.searchsorted(time, points + 0.5)
    enough = ends - starts > 30
    wave = [np.nanmedian(values[a:b]) for a, b in zip(starts[enough], ends[enough])]
    return values - np.interp(time, points[enough], wave)


def sky_offset(a, b):
    """Direction (degrees, 0 = north, 90 = east) and distance (arcseconds) from a to b."""
    east = (b[0] - a[0]) * np.cos(np.radians(a[1])) * 3600
    north = (b[1] - a[1]) * 3600
    return np.degrees(np.arctan2(east, north)) % 360, np.hypot(east, north)


def find_culprit(path, shifts, depth):
    """If our star does not move, but the light does, the dimming comes from somewhere else.

    The light moves AWAY from whatever gets dimmer. The distance often comes out too short,
    because only part of a neighbour's light falls on our pixels. Trust the direction more.
    """
    with fits.open(path) as file, warnings.catch_warnings():
        warnings.simplefilter("ignore")  # these files use a slightly old map format
        star = file[0].header["RA_OBJ"], file[0].header["DEC_OBJ"]
        sky = WCS(file[2].header)
        x, y = sky.all_world2pix(*star, 0)
        source = [float(v) for v in sky.all_pix2world(x - shifts[0] / depth, y - shifts[1] / depth, 0)]
    direction, distance = sky_offset(star, source)
    if distance < OUR_STAR_ARCSECONDS:
        print(f"  The dimming comes from within {distance:.0f} arcseconds, so it is our star itself, or something right next to it.")
        return
    print(f"  The dimming comes from direction {direction:.0f} degrees, at least {distance:.0f} arcseconds away. Neighbours:")
    question = {"service": "Mast.Catalogs.Tic.Cone", "format": "json", "pagesize": 300, "page": 1,
                "params": {"ra": star[0], "dec": star[1], "radius": 0.035}}
    try:
        with urlopen("https://mast.stsci.edu/api/v0/invoke", urlencode({"request": json.dumps(question)}).encode(), timeout=45) as reply:
            neighbours = json.load(reply)["data"]
    except (OSError, KeyError, ValueError) as error:
        print(f"    could not ask NASA's catalogue ({error})")
        return
    ours = min(neighbours, key=lambda n: sky_offset(star, (n["ra"], n["dec"]))[1])
    for n in sorted(neighbours, key=lambda n: n["Tmag"] or 99):
        light = 10 ** (-0.4 * ((n["Tmag"] or 99) - ours["Tmag"]))
        if n is ours or light < depth:
            continue  # too faint: even vanishing completely would not make this dip
        angle, apart = sky_offset(star, (n["ra"], n["dec"]))
        off = abs((angle - direction + 180) % 360 - 180)
        print(f"    TIC {n['ID']}: direction {angle:.0f}, {apart:.0f} arcseconds, {light:.1%} as bright as our star"
              f"{'   <-- SUSPECT' if off < 25 else ''}")


def check(star):
    path = file_for(star)
    time, light = load_star(path)
    answer = stack_planet.search(time, light)
    flat, orbit, hours, middle = (answer[k] for k in ("flat", "orbit", "hours", "middle"))
    away = np.abs(stack_planet.hours_from_dip(time, orbit, middle))
    inside, beside = away < hours * 0.4, (away > hours) & (away < 3 * hours)
    tests = []

    # 1. Two stars circling each other give a deep dip and a shallow dip in turn.
    number = np.round((time - middle) / orbit).astype(int)
    even, odd = (number % 2 == 0), (number % 2 != 0)
    depth_even, sure_even = compare(flat, inside & even, beside & even)
    depth_odd, sure_odd = compare(flat, inside & odd, beside & odd)
    errors = [abs(d / s) if s else np.inf for d, s in ((depth_even, sure_even), (depth_odd, sure_odd))]
    gap = abs(depth_even - depth_odd) / np.hypot(*errors)
    tests.append((gap < SURE, "Every other dip is the same depth",
                  f"{-depth_even * 100:.3f}% and {-depth_odd * 100:.3f}%, {gap:.1f} errors apart"))

    # 2. A second star also dims the light when it goes BEHIND. A planet barely does,
    # though a very hot one glows a little: WASP-18 b's second dip is 4% as deep as its main one.
    opposite = np.abs(stack_planet.hours_from_dip(time, orbit, middle + orbit / 2))
    second, sure = compare(flat, opposite < hours * 0.4, (opposite > hours) & (opposite < 3 * hours))
    tests.append((sure > -SURE or -second < answer["depth"] * SECOND_DIP_SHARE, "No big second dip halfway round", f"{-second * 100:.3f}%, {-sure:.1f} errors"))

    # 3. Too big for a planet?
    tests.append((star["earths"] < BIGGEST_PLANET, "Small enough to be a planet", f"{star['earths']:.1f} times Earth's width"))

    # 4. A planet on this orbit needs a certain time to cross this star.
    distance = (star["mass"] * (orbit / 365.25) ** 2) ** (1 / 3) * SUN_RADII_PER_AU / star["radius"]
    longest = orbit * 24 / np.pi / distance * (1 + np.sqrt(max(answer["depth"], 0)))
    tests.append((hours < longest * 1.6, "Dip is not too long for this star", f"{hours} hours, a planet needs at most about {longest:.1f}"))

    # 5 and 6. If the light moves sideways during a dip, the dip belongs to a neighbour star.
    # If the background jumps, it is stray light or a glitch.
    with fits.open(path) as file:
        table = file[1].data
        good = (table["QUALITY"] == 0) & np.isfinite(table["TIME"]) & np.isfinite(table["PDCSAP_FLUX"])
        columns = {name: np.array(table[name][good], dtype=float) for name in ("MOM_CENTR1", "MOM_CENTR2", "SAP_BKG", "SAP_FLUX")}
    shifts, moved = [], False
    for name, words in (("MOM_CENTR1", "Star does not move left or right"), ("MOM_CENTR2", "Star does not move up or down")):
        shift, sure = compare(remove_waves(time, columns[name]), inside, beside)
        shifts.append(shift)
        moved = moved or abs(sure) >= SURE
        tests.append((abs(sure) < SURE, words, f"{shift * 1000:+.2f} thousandths of a pixel, {abs(sure):.1f} errors"))
    jump, sure = compare(remove_waves(time, columns["SAP_BKG"]), inside, beside)
    share = jump / np.nanmedian(columns["SAP_FLUX"])
    tests.append((abs(share) < answer["depth"] / 3 or abs(sure) < SURE, "Background light stays calm",
                  f"changes by {share * 100:+.4f}% of the star's light, {abs(sure):.1f} errors"))

    # 7. The dip must also be there before NASA's software cleaned the recording.
    raw = columns["SAP_FLUX"] / np.nanmedian(columns["SAP_FLUX"])
    depth_raw, sure = compare(stack_planet.flatten(time, raw), inside, beside)
    depth_clean, _ = compare(flat, inside, beside)
    tests.append((0.6 < depth_raw / depth_clean < 1.6, "Dip is also in the uncleaned recording",
                  f"{-depth_raw * 100:.3f}%, and {-depth_clean * 100:.3f}% when cleaned"))

    print(f"\nTIC {star['tic']}, sector {star['sector']}: orbit {orbit:.4f} days, dip {answer['depth'] * 100:.3f}%, "
          f"{hours} hours, {len(answer['dips'])} dips, strength {answer['strength']:.1f}")
    for passed, words, detail in tests:
        print(f"  {'pass' if passed else 'FAIL'}  {words}: {detail}")
    if moved:
        find_culprit(path, shifts, -depth_clean)
    print(f"  Picture: {stack_planet.draw(f'TIC {star['tic']}', time, answer)}")


def main():
    stars = json.loads(RESULTS.read_text(encoding="utf-8"))
    wanted = [int(a) for a in sys.argv[1:]]
    chosen = [s for s in stars if (s["tic"] in wanted if wanted else s["found"])]
    if not chosen:
        print("Nothing to check.")
    for star in chosen:
        check(star)


if __name__ == "__main__":
    main()
