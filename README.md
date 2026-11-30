# Customer Segmentation (RFM & K-Means)

Customer segmentation pipeline built on the **Online Retail II** dataset using **RFM** features (`Recency`, `Frequency`, `Monetary`), `log1p` + `StandardScaler` preprocessing, and **K-Means** clustering ($K = 4$).

## Overview & Key Findings
- **Dataset Scope:** Filtered from **1,067,371** raw transactions to **805,549** valid records across **5,878** unique customers.
- **Model Selection:** Evaluated $k \in [2, 10]$ and compared K-Means against GMM, Ward Hierarchical Clustering, and DBSCAN. **$K = 4$** with **K-Means** was selected for strong bootstrap stability (`Stability ARI = 0.985`), balanced cluster sizes (minimum share `20.2%`), and clear commercial interpretability.
- **Segment Highlights ($K = 4$):**
  - **Cluster 0 (VIP / Champions):** `20.2%` of customers (`1,188`) generating **`73.7%`** of total revenue (`Recency = 16.5d`, `Frequency = 13.0`, `Monetary = 5,126.8`).
  - **Cluster 2 (Promising / At-Risk Regulars):** `24.9%` of customers (`1,465`) generating **`16.5%`** of total revenue (`Recency = 185.0d`, `Frequency = 5.0`, `Monetary = 1,509.0`).
  - **Cluster 3 (Recent Low-Spend Buyers):** `21.3%` of customers (`1,251`) generating **`6.1%`** of total revenue (`Recency = 24.0d`, `Frequency = 3.0`, `Monetary = 743.2`).
  - **Cluster 1 (Churned / One-Time Buyers):** `33.6%` of customers (`1,974`) generating **`3.6%`** of total revenue (`Recency = 404.0d`, `Frequency = 1.0`, `Monetary = 283.6`).

## Repository Structure
- `.gitignore`: Ignores raw dataset files under `data/` and local cache/environment artifacts.
- `output/customer_segmentation_modeling.ipynb`: End-to-end modeling, evaluation, profiling, and export notebook.
- `output/customer_segments.csv`: Customer-level cluster assignments.
- `output/cluster_profile.csv`: Summary statistics and revenue/customer shares per cluster.
- `output/kmeans_k_sweep.csv`: Validation metrics across $k \in [2, 10]$.
- `output/model_comparison.csv`: Comparison across clustering algorithms at $K = 4$.

## Setup & Reproduction
1. Place `online_retail_II.csv` inside `data/online_retail_II.csv` (kept local and excluded from Git).
2. Create and activate the `seg-env` environment (Python 3.10) with `numpy`, `pandas`, `matplotlib`, `seaborn`, and `scikit-learn`.
3. Open `output/customer_segmentation_modeling.ipynb` in VS Code and run the cells sequentially.

## Pending Team Integrations
- **Data Cleaning:** Final cleaned dataset and column mapping (`CLEAN_ALREADY = True`).
- **API Integration:** Country coordinates lookup (`lat`, `lng`) to enable `RFM+Geo` ablation.
- **Web Scraping:** Promotional period flag (`purchased_during_promo_period`) to compute `PromoShare` and run full feature ablation.