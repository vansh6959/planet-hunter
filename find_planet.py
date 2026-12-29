"""Find a planet in a TESS brightness recording, then compare with published numbers.

Run it from the project folder, with any star name from stars.py:

    .venv\\Scripts\\python find_planet.py
    .venv\\Scripts\\python find_planet.py "HD 209458"
"""

import sys

import numpy as np
from astropy.io import fits
import matplotlib
matplotlib.use("Agg")  # draw to a file, no window needed
import matplotlib.pyplot as plt

from stars import STARS, file_for

# ---------------------------------------------------------------- CHANGE THESE
LIMIT = 5             # a reading counts as "low" if it is this many noises below normal
MIN_POINTS = 5        # this many low readings in a row make a dip (1 reading = 2 minutes)
SAME_DIP_HOURS = 1.0  # low stretches closer together than this are one dip
ON_TIME_HOURS = 0.5   # how far from the regular schedule a dip may be
MIN_ON_TIME = 0.7     # at least this share of the dips must be on schedule (0.7 = 70%)

JUPITERS_PER_SUN = 9.731  # the Sun is this many times wider than Jupiter (equator)


def load_star(path):
    """Return times (days) and brightness, where 1.0 is the star's normal brightness."""
    with fits.open(path) as file:
        table = file[1].data
        time = np.array(table["TIME"], dtype=float)
        light = np.array(table["PDCSAP_FLUX"], dtype=float)
        good = (table["QUALITY"] == 0) & np.isfinite(time) & np.isfinite(light)
    return time[good], light[good] / np.median(light[good])


def measure_noise(light):
    """Typical random jitter. Neighbouring readings should match, so differences are noise."""
    jumps = np.diff(light)
    # 1.4826 turns a median into a standard deviation; sqrt(2) because two readings jitter.
    return 1.4826 * np.median(np.abs(jumps - np.median(jumps))) / np.sqrt(2)


def find_dips(time, light, noise, limit):
    """Return the middle time of every dip."""
    low = np.flatnonzero(light < 1 - limit * noise)
    if len(low) == 0:
        return np.array([])

    # Split the low readings wherever a normal reading sits between them.
    runs = np.split(low, np.flatnonzero(np.diff(low) > 1) + 1)
    runs = [run for run in runs if len(run) >= MIN_POINTS]
    if not runs:
        return np.array([])

    # Join runs that are really one dip, chopped up by a noisy reading.
    dips = [[time[runs[0][0]], time[runs[0][-1]]]]
    for run in runs[1:]:
        start, end = time[run[0]], time[run[-1]]
        if (start - dips[-1][1]) * 24 < SAME_DIP_HOURS:
            dips[-1][1] = end
        else:
            dips.append([start, end])
    return np.array([(start + end) / 2 for start, end in dips])


def find_orbit(dips):
    """Real planets repeat evenly: fit  dip time = first dip + orbit * dip number.

    Returns orbit (days), time of first dip, and which dips arrive on schedule.
    """
    if len(dips) < 3:
        return None
    orbit = np.median(np.diff(dips))  # first guess; missing dips barely affect a median
    first = dips[0]
    on_time = np.ones(len(dips), dtype=bool)
    for _ in range(5):
        number = np.round((dips - first) / orbit)
        if len(np.unique(number[on_time])) < 3:
            return None
        orbit, first = np.polyfit(number[on_time], dips[on_time], 1)
        late = np.abs(dips - (first + orbit * number)) * 24
        on_time = late < ON_TIME_HOURS
    return orbit, first, on_time


def fold(time, orbit, first):
    """Stack all orbits on top of each other. Returns hours from the middle of a dip."""
    return ((time - first + orbit / 2) % orbit - orbit / 2) * 24


def measure_depth(hours, light):
    """How much light goes missing: middle of the dip versus just outside it."""
    middle = np.median(light[np.abs(hours) < 0.5])
    outside = np.median(light[(np.abs(hours) > 1.5) & (np.abs(hours) < 3)])
    return 1 - middle / outside


def planet_radius(depth, star_radius):
    """Blocked light = (planet width / star width) squared, so take the square root."""
    return np.sqrt(depth) * star_radius * JUPITERS_PER_SUN


def search(time, light):
    """Run every step on one star. "found" is True only if all the checks pass."""
    noise = measure_noise(light)
    dips = find_dips(time, light, noise, LIMIT)
    answer = {"found": False, "noise": noise, "dips": dips, "orbit": None}

    result = find_orbit(dips)
    if result is None:
        answer["why"] = "no repeating dips"
        return answer
    answer["orbit"], answer["first"], answer["on_time"] = result
    if answer["on_time"].mean() < MIN_ON_TIME:
        answer["why"] = f"only {answer['on_time'].mean():.0%} of dips on time"
        return answer

    answer["depth"] = measure_depth(fold(time, answer["orbit"], answer["first"]), light)
    if not answer["depth"] > 0:
        answer["why"] = "stacked graph has no dip"
        return answer
    answer["found"] = True
    answer["why"] = "repeating dips"
    return answer


def draw(name, time, light, answer):
    noise, dips, on_time = answer["noise"], answer["dips"], answer["on_time"]
    orbit, first = answer["orbit"], answer["first"]
    blue, orange, ink, grey = "#257de0", "#f47230", "#191919", "#666666"
    plt.rcParams.update({"text.color": ink, "axes.labelcolor": grey, "axes.edgecolor": "#cccccc",
                         "xtick.color": grey, "ytick.color": grey, "font.size": 10})
    figure, (top, bottom) = plt.subplots(2, 1, figsize=(12, 8), layout="constrained")
    percent = (light - 1) * 100

    top.plot(time, percent, ".", ms=2, color=blue, label="Brightness reading")
    top.axhline(-LIMIT * noise * 100, color=grey, lw=1, ls="--", label=f"Limit ({LIMIT} x noise)")
    marker_height = np.full(len(dips), percent.min() - 0.1)
    top.plot(dips[on_time], marker_height[on_time], "^", ms=8, color=orange, label="Dip, on schedule")
    if not on_time.all():
        top.plot(dips[~on_time], marker_height[~on_time], "x", ms=8, color=ink, label="Dip, off schedule")
    top.set_title(f"{name}: whole recording", loc="left", fontweight="bold")
    top.set_xlabel("Time (days, TESS clock)")
    top.legend(loc="lower center", bbox_to_anchor=(0.5, 1.0), ncols=4, frameon=False, markerscale=1.5)

    hours = fold(time, orbit, first)
    bottom.plot(hours, percent, ".", ms=2, color=blue)
    bottom.set_xlim(-4, 4)
    bottom.set_title(f"All orbits stacked, one orbit = {orbit:.4f} days", loc="left", fontweight="bold")
    bottom.set_xlabel("Hours from the middle of the dip")

    for axis in (top, bottom):
        axis.set_ylabel("Brightness change (%)")
        axis.spines[["top", "right"]].set_visible(False)
        axis.grid(axis="y", color="#eeeeee")
        axis.set_axisbelow(True)
    path = f"result_{name.replace(' ', '_')}.png"
    figure.savefig(path, dpi=120)
    return path


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else "WASP-18"
    if name not in STARS:
        print(f"I don't know {name}. Pick one of: {', '.join(STARS)}")
        return
    _, _, star_radius, planets = STARS[name]
    time, light = load_star(file_for(name))
    answer = search(time, light)

    print(f"Star:     {name}")
    print(f"Readings: {len(time)} over {time[-1] - time[0]:.1f} days")
    print(f"Noise:    {answer['noise'] * 100:.3f}% of the star's light")
    print(f"Dips:     {len(answer['dips'])}")
    print(f"Result:   {'FOUND SOMETHING' if answer['found'] else 'nothing'} ({answer['why']})")
    if answer["orbit"] is None:
        return
    print(f"On time:  {answer['on_time'].sum()} of {len(answer['dips'])} dips fit a regular schedule")
    print(f"Orbit:    {answer['orbit']:.5f} days")
    if answer["found"]:
        print(f"Depth:    {answer['depth'] * 100:.3f}% of the light is blocked")
        if star_radius:
            print(f"Radius:   {planet_radius(answer['depth'], star_radius):.3f} Jupiters")
    for planet, (orbit, radius) in planets.items():
        print(f"Published planet {planet}: orbit {orbit:.5f} days, radius {radius:.3f} Jupiters")
    print(f"Picture saved: {draw(name, time, light, answer)}")


if __name__ == "__main__":
    main()
