"""Join about a year of recordings per star and search for smaller planets with longer years.

    .venv\\Scripts\\python deep_hunt.py download   fetch the recordings in deep_list.json
    .venv\\Scripts\\python deep_hunt.py            search every star (takes a few minutes)

Anything found is only a candidate!
"""

import json
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

import numpy as np

from find_planet import load_star
from stack_planet import each_dip, flatten, group, hours_from_dip, slide, stack
from stars import ARCHIVE, DATA

# ---------------------------------------------------------------- CHANGE THESE
STRENGTH_LIMIT = 9      # the stacked dip must be this many times bigger than the stack's other bumps
MIN_DIPS = 3            # we must have seen at least this many separate dips
MIN_REAL_DIPS = 0.7     # at least this share of them must look like dips on their own
SHORTEST_ORBIT = 0.5    # days
LONGEST_ORBIT = 60.0    # days
STEP_MINUTES = 15       # size of the time slots
ORBIT_STEP = 0.25       # step to the next orbit once dips would slide by this share of a dip
EDGE_DAYS = 0.25        # throw away this much next to every gap, where TESS is often wobbly
FLARE = 4               # throw away readings this many noises ABOVE normal
SECOND_LOOKS = 6        # how many of the best orbits get a close look
DIP_HOURS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6]

HERE = Path(__file__).parent
SUN_RADII_PER_AU = 215.03
EARTHS_PER_SUN = 109.1
WORKERS = 8


def deep_stars():
    return json.loads((HERE / "deep_list.json").read_text(encoding="utf-8"))


def file_for(star, sector):
    return DATA / "hunt" / f"tic{star['tic']}_sector{sector}.fits"


def join(star, change=None):
    """One long recording: every sector is flattened by itself, then glued together.

    "change" lets tests edit the light first, for example to hide a fake planet in it.
    """
    times, lights = [], []
    for sector in star["recordings"]:
        time, light = load_star(file_for(star, sector))
        if change:
            light = change(time, light)
        gaps = np.flatnonzero(np.diff(time) > 0.5)
        starts, ends = np.r_[time[0], time[gaps + 1]], np.r_[time[gaps], time[-1]]
        piece = np.searchsorted(starts, time, side="right") - 1
        keep = (time - starts[piece] > EDGE_DAYS) & (ends[piece] - time > EDGE_DAYS)
        flat = flatten(time, light)
        noise = 1.4826 * np.median(np.abs(flat - np.median(flat)))
        keep &= flat < 1 + FLARE * noise
        times.append(time[keep])
        lights.append(flat[keep])
    return np.concatenate(times), np.concatenate(lights)


def crossing_hours(star, orbit):
    """The longest time a planet on this orbit can take to cross this star."""
    distance = (star["mass"] * (orbit / 365.25) ** 2) ** (1 / 3) * SUN_RADII_PER_AU / star["radius"]
    return orbit * 24 / np.pi / distance


def dip_lengths(star, orbit):
    longest = crossing_hours(star, orbit)
    return [h for h in DIP_HOURS if 0.45 * longest < h < 1.3 * longest] or [DIP_HOURS[0]]


def best_dip(star, grouped, orbit, noise, minutes):
    pile = stack(*grouped, orbit, minutes)
    best = (0, orbit, DIP_HOURS[0], 0.0)
    for hours in dip_lengths(star, orbit):
        depth, inside = slide(pile, hours, minutes)
        score = depth * np.sqrt(inside) / noise
        top = np.argmax(score)
        if score[top] > best[0]:
            best = (score[top], orbit, hours, ((top + hours * 60 / minutes / 2) / len(depth)) % 1 * orbit)
    return best


def orbit_step(star, orbit, length):
    """How far to the next orbit, as a share of this one. Long orbits have wide dips, so they
    can take bigger steps."""
    return ORBIT_STEP * crossing_hours(star, orbit) / 24 / length


def orbits_to_try(star, length):
    orbits = [SHORTEST_ORBIT]
    while orbits[-1] < LONGEST_ORBIT:
        orbits.append(orbits[-1] * (1 + orbit_step(star, orbits[-1], length)))
    return np.array(orbits)


def standouts(orbits, scores):
    """How far each score rises above the scores around it. Long orbits have fewer dips, so
    their scores are always a bit higher, and comparing with neighbours makes that fair."""
    size = 400
    blocks = [scores[i:i + size] for i in range(0, len(scores), size)]
    centres = np.arange(len(blocks)) * size + size / 2
    normal = np.interp(np.arange(len(scores)), centres, [np.median(b) for b in blocks])
    spread = np.interp(np.arange(len(scores)), centres, [1.4826 * np.median(np.abs(b - np.median(b))) for b in blocks])
    height = (scores - normal) / spread
    chosen = []
    for i in np.argsort(-height):
        if all(abs(orbits[i] / orbits[j] - 1) > 0.003 for j in chosen):
            chosen.append(i)
        if len(chosen) == SECOND_LOOKS:
            return chosen
    return chosen


def look_closely(star, time, flat, noise, rough, orbit):
    length = time[-1] - time[0]
    fine = group(time, flat, 4)
    close = orbit * (1 + np.linspace(-1.5, 1.5, 61) * orbit_step(star, orbit, length))
    _, orbit, hours, middle = max(best_dip(star, fine, o, noise, 4) for o in close)

    depth, inside = slide(stack(*rough, orbit, STEP_MINUTES), hours, STEP_MINUTES)
    where = (np.arange(len(depth)) + hours * 60 / STEP_MINUTES / 2) / len(depth) * orbit
    bumps = depth[np.abs(hours_from_dip(where, orbit, middle)) > 1.5 * hours]
    pure_noise = noise / np.sqrt(max(inside[np.argmax(depth)], 1))
    strength = (depth.max() - np.mean(bumps)) / max(np.std(bumps), pure_noise)

    depths, times = each_dip(time, flat, orbit, middle, hours)
    away = np.abs(hours_from_dip(time, orbit, middle))
    dip = np.mean(flat[(away > hours) & (away < 3 * hours)]) - np.mean(flat[away < hours * 0.35])
    real = np.mean(depths > dip / 3) if len(depths) else 0
    if len(depths) < MIN_DIPS:
        why = f"only {len(depths)} dips recorded"
    elif strength < STRENGTH_LIMIT:
        why = f"strength {strength:.1f} is under {STRENGTH_LIMIT}"
    elif real < MIN_REAL_DIPS:
        why = f"only {real:.0%} of dips look real"
    else:
        why = f"strength {strength:.1f}"
    found = len(depths) >= MIN_DIPS and strength >= STRENGTH_LIMIT and real >= MIN_REAL_DIPS
    return {"orbit": orbit, "hours": hours, "middle": middle, "strength": strength, "depth": dip,
            "dips": times, "real": real, "found": bool(found), "why": why,
            "earths": np.sqrt(max(dip, 0)) * star["radius"] * EARTHS_PER_SUN}


def search(star, time, flat):
    noise = 1.4826 * np.median(np.abs(flat - np.median(flat)))
    rough = group(time, flat, STEP_MINUTES)
    orbits = orbits_to_try(star, time[-1] - time[0])
    scores = np.array([best_dip(star, rough, orbit, noise, STEP_MINUTES)[0] for orbit in orbits])
    looks = [look_closely(star, time, flat, noise, rough, orbits[i]) for i in standouts(orbits, scores)]
    best = max(looks, key=lambda a: (a["found"], a["strength"]))
    return {**best, "flat": flat, "noise": noise, "orbits": orbits, "scores": scores}


def check(star):
    time, flat = join(star)
    answer = search(star, time, flat)
    keep = {k: v if isinstance(v, (bool, str)) else float(v) for k, v in answer.items()
            if k not in ("flat", "orbits", "scores", "dips")}
    return {**star, **keep, "dips": len(answer["dips"]), "days": float(time[-1] - time[0]), "readings": len(time)}


def fetch(job):
    path, name = job
    if path.exists():
        return f"{path.name}: already here"
    try:
        with urlopen(ARCHIVE + name, timeout=60) as reply:
            content = reply.read()
            expected = int(reply.headers.get("Content-Length", len(content)))
    except OSError as error:
        return f"{path.name}: FAILED, {error}"
    if len(content) != expected or not content.startswith(b"SIMPLE"):
        return f"{path.name}: FAILED, the file arrived damaged"
    path.write_bytes(content)
    return f"{path.name}: downloaded"


def main():
    if "download" in sys.argv:
        jobs = [(file_for(s, n), name) for s in deep_stars() for n, name in s["recordings"].items()]
        with ThreadPoolExecutor(5) as pool:
            for message in pool.map(fetch, jobs):
                print(message, flush=True)
        return
    with ProcessPoolExecutor(WORKERS) as pool:
        results = sorted(pool.map(check, deep_stars()), key=lambda r: -r["strength"])
    (HERE / "deep_results.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
    for r in results:
        print(f"TIC {r['tic']:<10} {r['days']:.0f} days, orbit {r['orbit']:8.4f}, dip {r['depth'] * 100:.4f}%, {r['dips']} dips, "
              f"{r['earths']:.1f} Earths: {'LOOK CLOSER' if r['found'] else 'nothing found'} ({r['why']})")


if __name__ == "__main__":
    main()
