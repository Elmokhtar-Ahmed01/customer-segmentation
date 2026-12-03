"""
Web scraping: UK shopping-event calendar (2009-2011) -> promo_calendar.csv

Source : https://bimcal.com/uk-2009, uk-2010, uk-2011  (3 pages, fetched once, cached)
Why    : Online Retail II is a UK gift-ware retailer (2009-12-01 .. 2011-12-09) and the data has
         no promotion information. A public event calendar gives a PROXY for "promo periods":
         the weeks before gifting events, plus the post-Christmas sale. It is NOT the retailer's
         real promotion history -- say so in the report.
Not used: Black Friday / Cyber Monday. They were not a UK retail event in 2009-2011
         (Amazon UK 2010, wide adoption from 2013), so they would mislabel these dates.

Usage (from anywhere):
    python scripts/web_scraping.py
Outputs (project_root/output/scraping/):
    promo_calendar.csv   year, event, event_date, window_start, window_end, source_url
    raw/uk-YYYY.html     cached pages (re-runs do NOT hit the website again)

Before the first run open https://bimcal.com/robots.txt in a browser and make sure it
does not disallow these pages.
"""
import argparse
import re
import time
from datetime import date, timedelta
from pathlib import Path

import pandas as pd
import requests
from bs4 import BeautifulSoup

SOURCE = "https://bimcal.com/uk-{year}"
YEARS = [2009, 2010, 2011]
HEADERS = {"User-Agent": "retail-rfm-student-project/1.0 (university project)"}
DELAY_SECONDS = 3

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "output" / "scraping"

BLOCKS = ["li", "p", "div", "td", "dd"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]

# event name on the site -> (days BEFORE the event the window starts, days AFTER it ends)
# These lead times are ASSUMPTIONS, not facts: test 7 / 14 / 28 as a sensitivity check.
EVENTS = {
    "Valentine's Day": (14, 0),
    "Mother's Day": (14, 0),
    "Easter Sunday": (14, 0),
    "Father's Day": (14, 0),
    "Halloween": (14, 0),
    "Guy Fawkes Day": (7, 0),
    "Christmas Day": (14, 0),
    "Boxing Day": (0, 14),          # post-Christmas sale
}
FIXED = {"Valentine's Day": (2, 14), "Halloween": (10, 31), "Guy Fawkes Day": (11, 5),
         "Christmas Day": (12, 25), "Boxing Day": (12, 26)}


def fetch(year):
    """Download one page, or read the cached copy."""
    raw = OUT_DIR / "raw" / f"uk-{year}.html"
    if raw.exists():
        print(f"{year}: using cached {raw.name}")
        return raw.read_text(encoding="utf-8")
    url = SOURCE.format(year=year)
    print(f"{year}: GET {url}")
    r = requests.get(url, headers=HEADERS, timeout=20)
    r.raise_for_status()
    raw.parent.mkdir(parents=True, exist_ok=True)
    raw.write_text(r.text, encoding="utf-8")
    time.sleep(DELAY_SECONDS)
    return r.text


def parse_year(html, year):
    """Return [(event name, date)] from lines like '14 - Mother's Day' under a month heading."""
    soup = BeautifulSoup(html, "html.parser")
    head = re.compile(r"(%s)(\s+%d)?:?" % ("|".join(MONTHS), year))
    item = re.compile(r"(\d{1,2})\s*[-–—]\s*(.+)$")
    month, found = None, set()
    for el in soup.find_all(True):                      # document order
        txt = " ".join(el.get_text(" ", strip=True).split()).replace("’", "'")
        h = head.fullmatch(txt)
        if h:                                           # an element holding just "February"
            month = MONTHS.index(h.group(1)) + 1
            continue
        # only the innermost block: a wrapper spanning two months would give events the wrong month
        if month and el.name in BLOCKS and not el.find(BLOCKS):
            # the site writes "14 - Valentine's Day," (trailing comma) and may put several
            # events in one element -> split on ", <day> -" and strip the punctuation
            for part in re.split(r",\s*(?=\d{1,2}\s*[-–—]\s)", txt):
                e = item.match(part.strip())            # "14 - Mother's Day"
                if e:
                    try:
                        found.add((e.group(2).strip(" ,;."), date(year, month, int(e.group(1)))))
                    except ValueError:
                        pass
    return sorted(found, key=lambda x: x[1])


def validate(cal):
    """Stop if the scrape looks wrong instead of silently writing a bad calendar."""
    for y in YEARS:
        sub = cal[cal["year"] == y]
        missing = set(EVENTS) - set(sub["event"])
        if missing:
            raise ValueError(f"{y}: events not found {sorted(missing)} -> the page layout "
                             f"differs from what the parser expects; open output/scraping/raw/uk-{y}.html")
        for name, (m, d) in FIXED.items():
            got = sub.loc[sub["event"] == name, "event_date"].iloc[0]
            if (got.month, got.day) != (m, d):
                raise ValueError(f"{y}: {name} parsed as {got}, expected {m:02d}-{d:02d}")
        mother = sub.loc[sub["event"] == "Mother's Day", "event_date"].iloc[0]
        easter = sub.loc[sub["event"] == "Easter Sunday", "event_date"].iloc[0]
        if mother != easter - timedelta(days=21):   # UK Mothering Sunday = 3 weeks before Easter
            raise ValueError(f"{y}: Mother's Day {mother} is not Easter {easter} minus 21 days")
    print("validation OK: fixed-date events and Mother's Day = Easter - 21 days")


def main():
    argparse.ArgumentParser(description=__doc__.splitlines()[1]).parse_args()
    rows = []
    for y in YEARS:
        for name, d in parse_year(fetch(y), y):
            if name in EVENTS:
                before, after = EVENTS[name]
                rows.append(dict(year=y, event=name, event_date=d,
                                 window_start=d - timedelta(days=before),
                                 window_end=d + timedelta(days=after),
                                 source_url=SOURCE.format(year=y)))
    cal = pd.DataFrame(rows)
    if cal.empty:
        raise SystemExit("No events parsed. Open output/scraping/raw/*.html and send the first 40 lines.")
    dup = cal.groupby(["year", "event"])["event_date"].apply(list)
    dup = dup[dup.map(len) > 1]
    if len(dup):
        raise ValueError(f"the same event was parsed on several dates:\n{dup.to_string()}")
    validate(cal)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    cal.to_csv(OUT_DIR / "promo_calendar.csv", index=False)
    print(cal.to_string(index=False))
    print(f"\nSaved {len(cal)} windows -> {OUT_DIR / 'promo_calendar.csv'}")


if __name__ == "__main__":
    main()
