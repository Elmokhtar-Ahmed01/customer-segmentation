"""
API enrichment: add lat/lon + ISO code per country using the Nominatim geocoding API
(OpenStreetMap), free, no key. Data: (c) OpenStreetMap contributors (ODbL).

Usage (from the project root):
    python scripts/api_enrichment.py --data data/online_retail_II.csv

Outputs (project_root/output/api/):
    country_geo.csv         lookup table (Country_clean, lat, lon, iso2)
    country_unmatched.csv   countries with no coordinates
    retail_enriched.csv     (optional, with --merge) full dataset + geo columns
"""
import argparse
import time
from pathlib import Path

import pandas as pd
import requests

API_URL = "https://nominatim.openstreetmap.org/search"
HEADERS = {"User-Agent": "retail-rfm-student-project/1.0"}  # Nominatim requires one

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "output" / "api"

# Dataset name -> name Nominatim understands. None = not a real country.
COUNTRY_FIXES = {
    "EIRE": "Ireland",
    "USA": "United States",
    "RSA": "South Africa",
    "Korea": "South Korea",
    "Czech Republic": "Czechia",
    "Channel Islands": "Jersey",  # approximation, document in report
    "Unspecified": None,
    "European Community": None,
    "West Indies": None,
}

# Nominatim did not return these as a country; added by hand (state this in the report).
MANUAL = {
    "Hong Kong": (22.3193, 114.1694, "HK"),
    "United States": (39.7837, -100.4459, "US"),  # verify this value in a browser
}


def get_geo(name: str):
    """Return (lat, lon, iso2) for a country name, or (None, None, None)."""
    params = {"country": name, "format": "jsonv2", "limit": 1, "addressdetails": 1}
    for attempt in range(2):  # one retry
        try:
            r = requests.get(API_URL, params=params, headers=HEADERS, timeout=15)
            if r.ok and r.json():
                d = r.json()[0]
                iso2 = d.get("address", {}).get("country_code", "").upper() or None
                return float(d["lat"]), float(d["lon"]), iso2
            if r.ok:
                return None, None, None
            print(f"  HTTP {r.status_code} for {name}")
        except (requests.RequestException, ValueError) as e:
            print(f"  attempt {attempt + 1} failed for {name}: {e}")
        time.sleep(2)
    return None, None, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, help="path to online_retail_II.csv")
    ap.add_argument("--merge", action="store_true", help="also save full enriched dataset")
    args = ap.parse_args()

    df = pd.read_csv(args.data, encoding="latin-1")

    # 1. Clean country names
    df["Country_clean"] = df["Country"].str.strip().replace(COUNTRY_FIXES)

    # 2. One API call per unique country (~40 calls, not 1M)
    countries = sorted(df["Country_clean"].dropna().unique())
    rows, manual_used = [], []
    for c in countries:
        print(f"Looking up {c}...")
        lat, lon, iso2 = get_geo(c)
        if lat is None and c in MANUAL:
            lat, lon, iso2 = MANUAL[c]
            manual_used.append(c)
        rows.append((c, lat, lon, iso2))
        time.sleep(1.1)  # Nominatim limit: max 1 request/second

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    geo = pd.DataFrame(rows, columns=["Country_clean", "lat", "lon", "iso2"])
    geo.to_csv(OUT_DIR / "country_geo.csv", index=False)

    # 3. Report failures
    unmatched = geo[geo["lat"].isna()]
    unmatched.to_csv(OUT_DIR / "country_unmatched.csv", index=False)
    print(f"\nResolved {len(geo) - len(unmatched)}/{len(geo)} countries.")
    if manual_used:
        print("Coordinates added by hand:", manual_used)
    if len(unmatched):
        print("Unmatched:", list(unmatched["Country_clean"]))

    # 4. Optional full merge
    if args.merge:
        df.merge(geo, on="Country_clean", how="left").to_csv(OUT_DIR / "retail_enriched.csv", index=False)
        print("Saved retail_enriched.csv")


if __name__ == "__main__":
    main()