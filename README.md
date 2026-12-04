# Customer Segmentation — Online Retail II (RFM + K-Means)

Team project (EELU). We segment the customers of a UK online gift-ware retailer from their purchase behaviour, enrich the data with a geolocation API and a web-scraped event calendar, and serve the result in a small Flask dashboard.

> **Dataset:** [UCI Online Retail II](https://archive.ics.uci.edu/dataset/502/online+retail+ii) — 1,067,371 raw transaction rows, 2009-12-01 → 2011-12-09.
> The data files are **not** in this repository (size). See [Data](#data).

## Pipeline

| Step | What it does | Where |
|---|---|---|
| 1. Cleaning + EDA | Removes duplicates, returns/cancellations, invalid prices, non-product codes and guest checkouts; seasonality, weekday/hour and country analysis | `notebooks/01_eda_data_cleaning.ipynb` |
| 2. API enrichment | Country → latitude/longitude through OpenStreetMap Nominatim (1 request/s, cached) | `scripts/api_enrichment.py` → `output/api/country_geo.csv` |
| 3. Web scraping | UK shopping-event calendar 2009–2011 from bimcal.com, turned into promo windows | `scripts/web_scraping.py` → `output/scraping/promo_calendar.csv` |
| 4. Modeling + evaluation | RFM features, `log1p` + `StandardScaler`, K-Means, model comparison, ablation, profiling | `notebooks/02_customer_segmentation_modeling.ipynb` |
| 5. Dashboard | Flask app: EDA, segment analytics and a live segment predictor | `flask_app/` |

## Results (modeling table: 5,846 customers, K = 4)

| Segment | Customers | Revenue share | Recency (d) | Frequency | Monetary (£) |
|---|---|---|---|---|---|
| Champions | 20.2% | 73.3% | 16 | 13 | 4,910 |
| At risk | 24.9% | 16.9% | 184 | 5 | 1,460 |
| New customers | 21.3% | 6.2% | 24 | 3 | 720 |
| Lapsed | 33.7% | 3.7% | 401 | 1 | 276 |

- **Model choice:** K-Means beats Ward (silhouette 0.292), GMM (0.219) and a classic RFM-quantile baseline (0.204) on silhouette 0.365; bootstrap stability ARI at K = 4 is 0.964.
- **Honest reading:** silhouette < 0.5 means weak structure — the customer base is a continuum, so the four segments are a *useful partition*, not natural clusters. K = 4 is a business choice (four target segments); K = 2 has the highest silhouette (0.438).
- **Ablation:** adding Tenure, ReturnRate or geo coordinates to the RFM features does not improve the clustering. `PromoShare` is the most disruptive: silhouette on the RFM space falls from 0.365 to 0.142 and ARI vs. RFM-only is 0.43. The final model therefore stays **RFM only**.
- **Promo result (negative):** the mean `PromoShare` per segment is 0.24–0.29, close to the overall 26.4% of invoices inside promo windows, so no "deal hunter" segment emerges.

## Limitations

- The promo calendar is a **proxy** (public UK gifting events, with assumed lead times of 7–14 days), not the retailer's real promotion history. Windows overlap the Oct–Jan peak season, so `PromoShare` is confounded with seasonality. Black Friday is excluded on purpose (not a UK retail event in 2009–2011).
- Country centroids (bounding-box centres) are coarse, and `West Indies` has no coordinates; Hong Kong and the United States rows were added manually in `output/api/country_geo.csv`.
- Customers with one invoice get `PromoShare` of exactly 0 or 1.
- The dashboard reads a static `flask_app/model_data/dashboard_data.json` exported from the notebook; it is not recomputed automatically.

## Data

1. Download Online Retail II from the UCI link above and put it in `data/`.
2. Run `notebooks/01_eda_data_cleaning.ipynb` to create `output/cleaning/clean_transactions.csv` (about 72 MB, git-ignored).

## How to run

```bash
# environment
pip install pandas numpy scikit-learn matplotlib requests beautifulsoup4 jupyter

# 1) cleaning / EDA notebook, then
# 2) enrichment and scraping (each writes into output/)
cd output/api && python ../../scripts/api_enrichment.py   # only if country_geo.csv must be rebuilt
python scripts/web_scraping.py                            # uses cached pages in output/scraping/raw

# 3) modeling notebook
jupyter notebook notebooks/02_customer_segmentation_modeling.ipynb

# 4) dashboard
cd flask_app
pip install -r requirements.txt
python app.py        # http://127.0.0.1:5000
```

> Re-running `api_enrichment.py` overwrites `country_geo.csv` and drops the manual Hong Kong / United States rows — add them back (or use the manual fallback) afterwards.

## Repository layout

```
data/            raw data (not tracked)
notebooks/       01 cleaning + EDA, 02 modeling + evaluation
scripts/         api_enrichment.py, web_scraping.py
output/          cleaning/, api/, scraping/ results
flask_app/       Flask dashboard (app.py, templates/, public/, model_data/, vercel.json)
```

## Sources and attribution

- Dataset: Chen, D. (2012). *Online Retail II*, UCI Machine Learning Repository.
- Geocoding: © OpenStreetMap contributors, data under the [ODbL](https://www.openstreetmap.org/copyright), via [Nominatim](https://operations.osmfoundation.org/policies/nominatim/).
- Event dates: [bimcal.com](https://bimcal.com/uk-2010) (UK calendars 2009–2011).

## Team

| Role | Member |
|---|---|
| 1. Business & EDA | _TODO_ |
| 2. Data cleaning | _TODO_ |
| 3. API integration | _TODO_ |
| 4. Web scraping | _TODO_ |
| 5. Modeling & evaluation | Mokhtar |
