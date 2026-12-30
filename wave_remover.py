"""Remove quick waves from restless stars, so a planet's dip can be seen.

flatten() in stack_planet.py follows waves that last days. Some stars spin so fast that their
spots go round in hours, and those waves stay in. This file tries stronger tools, gentlest first:

1. Slide a smooth curve along the recording and divide it out.
2. If that is not enough: a spinning star repeats itself, so predict every moment from the spins
   just before and after it, divide that out, and then slide the curve.

A planet whose year is very close to the star's spin, or a multiple of it, cannot be found this way.
"""

import numpy as np

from find_planet import measure_noise
from stack_planet import flatten

# ---------------------------------------------------------------- CHANGE THESE
RESTLESS = 1.5            # stars changing more than this many times their noise get the stronger tools
CALM_ENOUGH = 1.3         # the tools worked if the leftover waves are below this
CURVE_DAYS = [0.5, 0.35]  # length of the sliding curve. Too short eats dips
SPINS = 3                 # how many spins before and after to compare with
FASTEST_WAVE = 0.08       # days
SLOWEST_WAVE = 3.0        # days
FLARE = 4                 # throw away readings this many noises ABOVE normal

BIN_MINUTES = 6


def typical_spread(values):
    return 1.4826 * np.median(np.abs(values - np.median(values)))


def restlessness(light):
    """1 = only random noise. 3 = the star itself changes three times more than that."""
    return typical_spread(light) / measure_noise(light)


def averages(time, light, minutes):
    slot = np.floor((time - time[0]) * 1440 / minutes).astype(int)
    _, inverse = np.unique(slot, return_inverse=True)
    count = np.bincount(inverse)
    return np.bincount(inverse, time) / count, np.bincount(inverse, light) / count


def slide_curve(time, light, days):
    """Fit a gentle bend to every stretch, ignoring dips and flares, and divide it out."""
    t, y = averages(time, light, BIN_MINUTES)
    noise = measure_noise(light) / np.sqrt(BIN_MINUTES / 2)
    centres, levels = [], []
    for centre in np.arange(time[0], time[-1] + 0.02, 0.02):
        a, b = np.searchsorted(t, [centre - days / 2, centre + days / 2])
        if b - a < 10:
            continue
        shape = np.vander((t[a:b] - centre) / (days / 2), 3)
        keep = np.ones(b - a, bool)
        for _ in range(5):
            bend = np.linalg.lstsq(shape[keep], y[a:b][keep], rcond=None)[0]
            off = y[a:b] - shape @ bend
            off -= np.median(off[keep])
            better = np.abs(off) < 3 * max(typical_spread(off[keep]), noise)
            if better.sum() < 10 or (better == keep).all():
                break
            keep = better
        centres.append(centre)
        levels.append(bend[-1])
    return light / np.interp(time, centres, levels)


def strongest_wave(time, light):
    """The wave length, in days, that fits the recording best."""
    t, y = averages(time, light, 10)
    y = y - np.median(y)
    y = np.clip(y, *np.percentile(y, [1, 99]))
    step = 1 / (time[-1] - time[0]) / 8

    def power(speeds):
        return [np.abs(np.exp(-2j * np.pi * t * speed) @ y) for speed in speeds]

    speeds = np.arange(1 / SLOWEST_WAVE, 1 / FASTEST_WAVE, step)
    best = speeds[np.argmax(power(speeds))]
    close = best + np.linspace(-step, step, 41)
    return 1 / close[np.argmax(power(close))]


def remove_repeats(time, light, spin):
    """Compare every moment with the same moment in the spins before and after."""
    t, y = averages(time, light, BIN_MINUTES)
    others = []
    for turn in [*range(-SPINS, 0), *range(1, SPINS + 1)]:
        wanted = t + turn * spin
        after = np.clip(np.searchsorted(t, wanted), 1, len(t) - 1)
        in_gap = (t[after] - t[after - 1] > 0.02) | (wanted < t[0]) | (wanted > t[-1])
        others.append(np.where(in_gap, np.nan, np.interp(wanted, t, y)))
    others = np.array(others)
    known = np.isfinite(others).sum(axis=0) >= 2
    guess = np.nanmedian(others[:, known], axis=0)
    return light / np.interp(time, t[known], guess)


def clean(time, light):
    """Return times, flattened light, and how it was done."""
    flat, how = flatten(time, light), "slow waves removed"
    if restlessness(flat) <= RESTLESS:
        return time, flat, how

    gentle = time, flat, how
    tries = []
    for days in CURVE_DAYS:
        tries.append((slide_curve(time, light, days), f"{days}-day curve"))
        if restlessness(tries[-1][0]) < CALM_ENOUGH:
            break
    else:
        wave = strongest_wave(time, light)
        # Two spots, or two humps, look the same twice per spin, but never exactly. So use both.
        level = remove_repeats(time, light, 2 * wave)
        tries.append((slide_curve(time, level, CURVE_DAYS[0]), f"repeats every {2 * wave:.3f} days, then curve"))
    flat, how = min(tries, key=lambda t: restlessness(t[0]))
    if restlessness(flat) >= CALM_ENOUGH:
        return gentle  # it did not work, and a short curve would only eat long dips
    keep = flat < 1 + FLARE * typical_spread(flat)
    return time[keep], flat[keep], how
