"""The test stars. Run this file to download any recordings that are missing:

    .venv\\Scripts\\python stars.py
"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

DATA = Path(__file__).parent / "data"
ARCHIVE = "https://mast.stsci.edu/api/v0.1/Download/file?uri=mast:TESS/product/"

# TESS watches one patch of sky ("sector") for about 27 days.
# Each sector has its own time stamp and code in NASA's file names.
SECTORS = {
    1: ("2018206045859", "0120"),
    2: ("2018234235059", "0121"),
    3: ("2018263035959", "0123"),
    7: ("2019006130736", "0131"),
    56: ("2022244194134", "0243"),
    106: ("2026192185000", "0308"),
}

# name: (TIC number, sector, star radius in Suns, {planet: (orbit in days, radius in Jupiters)})
# TIC is TESS's catalogue of stars. Published numbers: NASA Exoplanet Archive, December 2026.
KNOWN_PLANETS = {
    "WASP-18": (100100827, 2, 1.256, {"b": (0.94145238, 1.193)}),
    "WASP-121": (22529346, 7, 1.461, {"b": (1.27492504, 1.742)}),
    "HD 209458": (420814525, 56, 1.190, {"b": (3.52474859, 1.390)}),
    "WASP-126": (25155310, 1, 1.270, {"b": (3.28883, 0.938)}),
    "LHS 3844": (410153553, 1, 0.189, {"b": (0.462929709, 0.115)}),
    "TOI-270": (259377017, 3, 0.380, {"b": (3.35992, 0.114), "c": (5.66051, 0.208), "d": (11.38194, 0.178)}),
    "pi Men": (261136679, 1, 1.190, {"c": (6.267823, 0.188)}),
}

# Picked at random from bright sector 2 stars that are not on NASA's lists of
# confirmed planets or TESS candidates. "Nothing listed" does not mean "no planet".
NOTHING_LISTED = [80431036, 313888388, 33985272, 167305688, 66497652,
                  277173650, 251850982, 260947689, 389727564, 220569837]

STARS = dict(KNOWN_PLANETS)
STARS.update({f"TIC {tic}": (tic, 2, None, {}) for tic in NOTHING_LISTED})


def file_for(name):
    if name == "WASP-18":
        return DATA / "wasp18_sector2.fits"  # downloaded in step 1
    tic, sector, _, _ = STARS[name]
    return DATA / f"tic{tic}_sector{sector}.fits"


def download(name):
    tic, sector, _, _ = STARS[name]
    return fetch(name, tic, sector, file_for(name))


def fetch(name, tic, sector, path):
    if path.exists():
        return f"{name}: already here"
    stamp, code = SECTORS[sector]
    url = f"{ARCHIVE}tess{stamp}-s{sector:04d}-{tic:016d}-{code}-s_lc.fits"
    try:
        with urlopen(url, timeout=60) as reply:
            content = reply.read()
            expected = int(reply.headers.get("Content-Length", len(content)))
    except OSError as error:
        return f"{name}: FAILED, {error}"
    if len(content) != expected or not content.startswith(b"SIMPLE"):
        return f"{name}: FAILED, the file arrived damaged"
    path.write_bytes(content)
    return f"{name}: downloaded {len(content) / 1e6:.1f} MB"


if __name__ == "__main__":
    DATA.mkdir(exist_ok=True)
    with ThreadPoolExecutor(4) as pool:  # four at a time, to be polite to NASA
        for message in pool.map(download, STARS):
            print(message)
