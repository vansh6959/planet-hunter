"""Find small planets by stacking: noise averages away, a repeating dip stays.

Run it from the project folder, with any star name from stars.py:

    .venv\\Scripts\\python stack_planet.py
    .venv\\Scripts\\python stack_planet.py "LHS 3844"
"""

import sys

import numpy as np
import matplotlib
matplotlib.use("Agg")  # draw to a file, no window needed
import matplotlib.pyplot as plt

from find_planet import load_star, planet_radius
from stars import STARS, file_for

# ---------------------------------------------------------------- CHANGE THESE
STRENGTH_LIMIT = 9      # the stacked dip must be this many times bigger than the stack's other bumps
MIN_DIPS = 3            # we must have seen at least this many separate dips
MIN_REAL_DIPS = 0.7     # at least this share of them must look like dips on their own
SHORTEST_ORBIT = 0.4    # days
LONGEST_ORBIT = 10.0    # days. One recording is 27 days, so longer orbits rarely give 3 dips
DIP_HOURS = [0.5, 1, 1.5, 2, 3, 4]  # dip lengths to try
MAX_DIP_SHARE = 0.15    # a dip may last at most this share of the orbit (real ones: up to about 0.1)
FLATTEN_DAYS = 1.0      # waves slower than about this are removed. Too short also removes dips!
BIN_MINUTES = 10        # average readings in groups this long, to go faster
ORBIT_STEP_MINUTES = 10  # try orbits so close together that the last dip moves only this much


def flatten(time, light):
    """Divide out slow waves: compare every reading with the middle value of the day around it."""
    step = 0.02  # days between the points where we measure the slow wave
    points = np.arange(time[0], time[-1] + step, step)
    starts = np.searchsorted(time, points - FLATTEN_DAYS / 2)
    ends = np.searchsorted(time, points + FLATTEN_DAYS / 2)
    enough = ends - starts > 30
    wave = [np.median(light[a:b]) for a, b in zip(starts[enough], ends[enough])]
    return light / np.interp(time, points[enough], wave)


def group(time, light, minutes):
    """Average neighbouring readings. Returns time, brightness change, readings per group."""
    number = np.floor((time - time[0]) * 24 * 60 / minutes).astype(int)
    count = np.bincount(number)
    change = np.bincount(number, light - 1)
    used = count > 0
    middle = time[0] + (np.flatnonzero(used) + 0.5) * minutes / 60 / 24
    return middle, change[used] / count[used], count[used]


def stack(time, change, count, orbit, minutes):
    """Pile all orbits on top of each other. Returns total light and readings per time slot."""
    slots = max(int(round(orbit * 24 * 60 / minutes)), 8)
    slot = (time / orbit % 1 * slots).astype(int) % slots
    return np.bincount(slot, change * count, slots), np.bincount(slot, count, slots)


def slide(pile, hours, minutes):
    """Slide a dip-shaped window along the pile.

    Returns, for every window position: how much darker it is inside than outside,
    and how many readings are inside.
    """
    light, readings = pile
    slots = len(light)
    width = max(int(round(hours * 60 / minutes)), 1)
    # A running total makes sliding windows fast. The pile wraps around like a clock.
    light_total = np.concatenate([[0], light, light[:width]]).cumsum()
    count_total = np.concatenate([[0], readings, readings[:width]]).cumsum()
    inside = light_total[width:width + slots] - light_total[:slots]
    n_inside = count_total[width:width + slots] - count_total[:slots]
    n_outside = np.maximum(count_total[slots] - n_inside, 1)
    depth = (light_total[slots] - inside) / n_outside - inside / np.maximum(n_inside, 1)
    depth[n_inside < 5] = 0
    return depth, n_inside


def try_orbits(time, change, count, orbits, noise, minutes):
    """Stack at every orbit. Returns the best score of each orbit and the overall winner."""
    scores = np.zeros(len(orbits))
    best = (0, orbits[0], DIP_HOURS[0], 0.0)
    for i, orbit in enumerate(orbits):
        pile = stack(time, change, count, orbit, minutes)
        for hours in DIP_HOURS:
            if hours > orbit * 24 * MAX_DIP_SHARE:
                continue
            depth, inside = slide(pile, hours, minutes)
            score = depth * np.sqrt(inside) / noise  # more readings = less noise
            top = np.argmax(score)
            if score[top] > scores[i]:
                scores[i] = score[top]
            if score[top] > best[0]:
                middle = ((top + hours * 60 / minutes / 2) / len(depth)) % 1 * orbit
                best = (score[top], orbit, hours, middle)
    return scores, best


def orbits_to_try(length):
    """Orbits from shortest to longest. Neighbours differ just enough to matter."""
    ratio = 1 + ORBIT_STEP_MINUTES / 60 / 24 / length
    return SHORTEST_ORBIT * ratio ** np.arange(np.log(LONGEST_ORBIT / SHORTEST_ORBIT) / np.log(ratio))


def hours_from_dip(time, orbit, middle):
    return ((time - middle + orbit / 2) % orbit - orbit / 2) * 24


def each_dip(time, light, orbit, middle, hours):
    """Depth of every single dip, compared with the light just before and after it."""
    number = np.round((time - middle) / orbit)
    away = np.abs(hours_from_dip(time, orbit, middle))
    depths, times = [], []
    for n in np.unique(number):
        inside = light[(number == n) & (away < hours / 2)]
        beside = light[(number == n) & (away > hours) & (away < 3 * hours)]
        if len(inside) >= hours * 30 / 2 and len(beside) >= 10:  # at least half the dip was recorded
            depths.append(np.mean(beside) - np.mean(inside))
            times.append(middle + n * orbit)
    return np.array(depths), np.array(times)


def search(time, light):
    """Run every step on one star. "found" is True only if all the checks pass."""
    return search_flat(time, flatten(time, light))


def search_flat(time, flat):
    """The same, for a recording whose waves are already gone."""
    length = time[-1] - time[0]
    grouped = group(time, flat, BIN_MINUTES)
    noise = 1.4826 * np.median(np.abs(flat - np.median(flat)))

    # First look at all orbits roughly, then look closely around the winner.
    orbits = orbits_to_try(length)
    scores, (_, orbit, _, _) = try_orbits(*grouped, orbits, noise, BIN_MINUTES)
    fine = group(time, flat, 2)
    close = orbit * (1 + np.linspace(-1, 1, 61) * ORBIT_STEP_MINUTES / 60 / 24 / length)
    _, (_, orbit, hours, middle) = try_orbits(*fine, close, noise, 2)

    # How big is this dip compared with the random bumps elsewhere in the same stack?
    depth, inside = slide(stack(*grouped, orbit, BIN_MINUTES), hours, BIN_MINUTES)
    where = (np.arange(len(depth)) + hours * 60 / BIN_MINUTES / 2) / len(depth) * orbit
    bumps = depth[np.abs(hours_from_dip(where, orbit, middle)) > 1.5 * hours]  # skip the dip's own edges
    # The bumps can look too small by luck, so never go below what pure noise would give.
    pure_noise = noise / np.sqrt(inside[np.argmax(depth)])
    strength = (depth.max() - np.mean(bumps)) / max(np.std(bumps), pure_noise)

    depths, times = each_dip(time, flat, orbit, middle, hours)
    away = np.abs(hours_from_dip(time, orbit, middle))
    centre = np.median(flat[away < hours / 4])
    beside = np.median(flat[(away > hours) & (away < 3 * hours)])
    dip = 1 - centre / beside
    real = np.mean(depths > dip / 3) if len(depths) else 0

    answer = {"flat": flat, "noise": noise, "orbits": orbits, "scores": scores, "orbit": orbit,
              "hours": hours, "middle": middle, "strength": strength, "depth": dip,
              "dips": times, "real": real, "found": False}
    if len(depths) < MIN_DIPS:
        answer["why"] = f"only {len(depths)} dips recorded"
    elif strength < STRENGTH_LIMIT:
        answer["why"] = f"strength {strength:.1f} is under {STRENGTH_LIMIT}"
    elif real < MIN_REAL_DIPS:
        answer["why"] = f"only {real:.0%} of dips look real"
    else:
        answer["found"] = True
        answer["why"] = f"strength {strength:.1f}"
    return answer


def draw(name, time, answer):
    blue, orange, grey = "#257de0", "#f47230", "#666666"
    figure, (top, middle, bottom) = plt.subplots(3, 1, figsize=(12, 11), layout="constrained")
    percent = (answer["flat"] - 1) * 100
    top.plot(time, percent, ".", ms=2, color=blue)
    top.plot(answer["dips"], np.full(len(answer["dips"]), percent.min()), "^", ms=7, color=orange)
    top.set_title(f"{name}: slow waves removed. Triangles = where the dips should be", loc="left")
    top.set_xlabel("Time (days, TESS clock)")
    top.set_ylabel("Brightness change (%)")

    middle.plot(answer["orbits"], answer["scores"], lw=1, color=blue)
    middle.plot(answer["orbit"], answer["scores"].max(), "v", ms=9, color=orange)
    middle.set_xscale("log")
    middle.set_xticks([0.5, 1, 2, 3, 5, 10], ["0.5", "1", "2", "3", "5", "10"])
    middle.set_xticks([], minor=True)
    middle.set_title(f"Every orbit we tried. The best is {answer['orbit']:.4f} days", loc="left")
    middle.set_xlabel("Orbit (days)")
    middle.set_ylabel("How well a dip appears")

    hours = hours_from_dip(time, answer["orbit"], answer["middle"])
    view = max(3 * answer["hours"], 3)
    near = np.abs(hours) < view
    bottom.plot(hours[near], percent[near], ".", ms=2, color=blue, alpha=0.4, label="One reading")
    edges = np.linspace(-view, view, 49)
    slot = np.digitize(hours[near], edges) - 1
    average = [np.mean(percent[near][slot == i]) if np.any(slot == i) else np.nan for i in range(48)]
    bottom.plot((edges[1:] + edges[:-1]) / 2, average, "o", ms=6, color=orange, label="Average")
    bottom.set_ylim(*np.percentile(percent[near], [0.5, 99.5]) * 1.2)
    bottom.set_title("All orbits stacked", loc="left")
    bottom.set_xlabel("Hours from the middle of the dip")
    bottom.set_ylabel("Brightness change (%)")
    bottom.legend(loc="lower right", frameon=False)
    for axis in (top, middle, bottom):
        axis.spines[["top", "right"]].set_visible(False)
        axis.tick_params(colors=grey)
        axis.grid(axis="y", color="#eeeeee")
        axis.set_axisbelow(True)
    path = f"stacked_{name.replace(' ', '_')}.png"
    figure.savefig(path, dpi=100)
    plt.close(figure)
    return path


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else "LHS 3844"
    if name not in STARS:
        print(f"I don't know {name}. Pick one of: {', '.join(STARS)}")
        return
    _, _, star_radius, planets = STARS[name]
    time, light = load_star(file_for(name))
    answer = search(time, light)
    print(f"Star:     {name}")
    print(f"Result:   {'FOUND SOMETHING' if answer['found'] else 'nothing found'} ({answer['why']})")
    print(f"Best try: orbit {answer['orbit']:.5f} days, dip {answer['depth'] * 100:.4f}% deep, "
          f"{len(answer['dips'])} dips recorded")
    if answer["found"] and star_radius:
        print(f"Radius:   {planet_radius(answer['depth'], star_radius):.3f} Jupiters")
    for planet, (orbit, radius) in planets.items():
        print(f"Published planet {planet}: orbit {orbit:.5f} days, radius {radius:.3f} Jupiters")
    print(f"Picture saved: {draw(name, time, answer)}")


if __name__ == "__main__":
    main()
