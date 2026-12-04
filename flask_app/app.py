"""
Flask web application for E-Commerce Customer Segmentation (Online Retail II).

Serves:
  - GET  /                   3-tab analytics & model testing website (Jinja2 template)
  - GET  /api/health         Health & model metadata check
  - GET  /api/dashboard      Aggregated EDA, Geo API, and K-Means cluster analytics
  - POST /api/predict        Real-time single-customer K-Means (K=4) inference in Python
  - POST /api/predict-batch  Batch customer K-Means inference in Python

Run locally:
    cd flask_app
    pip install -r requirements.txt
    python app.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

from flask import Flask, jsonify, render_template, request

BASE_DIR = Path(__file__).resolve().parent
DATA_PATH = BASE_DIR / "model_data" / "dashboard_data.json"

# Vercel serves public/** directly from CDN; setting static_folder="public"
# keeps identical root URLs (/styles.css, /app.js) when running locally.
app = Flask(
    __name__,
    template_folder="templates",
    static_folder="public",
    static_url_path="",
)

with open(DATA_PATH, encoding="utf-8") as _f:
    DASHBOARD_DATA = json.load(_f)

PROFILES_BY_CLUSTER = {
    int(p["cluster"]): p for p in DASHBOARD_DATA["modeling"]["profiles"]
}


def fmt_gbp(val: float) -> str:
    if val >= 1000:
        return f"£{val:,.0f}"
    return f"£{val:,.2f}"


def predict_customer_rfm(recency: float, frequency: float, monetary: float, promo_share: float = 0.0) -> dict:
    """
    Exact Python K-Means (K=4) inference matching the modeling notebook:
      1. log1p transform on Recency, Frequency, Monetary
      2. StandardScaler: (x - mean) / scale
      3. Euclidean distance to each of the 4 cluster centroids
      4. Softmax affinity score & exact 2D PCA projection
    """
    model = DASHBOARD_DATA["modeling"]["model"]
    features = model["features"]
    log_features = set(model["log1p_features"])
    means = model["scaler_mean"]
    scales = model["scaler_scale"]

    r = max(0.0, float(recency))
    f = max(1.0, float(frequency))
    m = max(0.01, float(monetary))
    promo = min(100.0, max(0.0, float(promo_share)))

    raw_vec = [r, f, m, promo / 100.0] if model["has_promo_feature"] else [r, f, m]
    log_vec = [
        math.log1p(max(0.0, val)) if features[idx] in log_features else val
        for idx, val in enumerate(raw_vec)
    ]
    z_vec = [(val - means[idx]) / scales[idx] for idx, val in enumerate(log_vec)]

    distances = []
    for cid_str, centroid in model["centroids"].items():
        dist = math.sqrt(sum((z_vec[j] - centroid[j]) ** 2 for j in range(len(z_vec))))
        distances.append({"cluster": int(cid_str), "distance": round(dist, 4)})

    distances.sort(key=lambda item: item["distance"])

    # Softmax proximity affinity (temperature = 0.75)
    temp = 0.75
    min_d = distances[0]["distance"]
    exps = [math.exp(-(d["distance"] - min_d) / temp) for d in distances]
    sum_exp = sum(exps) or 1.0
    for d, e_val in zip(distances, exps):
        d["affinity"] = round(100.0 * e_val / sum_exp, 2)

    # Exact 2D PCA projection
    pca_mean = model["pca_mean"]
    pca_comp = model["pca_components"]
    pc = [
        round(sum((z_vec[j] - pca_mean[j]) * pca_comp[axis][j] for j in range(len(z_vec))), 4)
        for axis in (0, 1)
    ]

    pred_cluster = distances[0]["cluster"]
    profile = PROFILES_BY_CLUSTER[pred_cluster]
    runner_up = PROFILES_BY_CLUSTER[distances[1]["cluster"]]

    # Coaching tip
    if pred_cluster == 0:
        coaching_tip = (
            "<strong>Retention Focus:</strong> This customer is already in <strong>Champions</strong> "
            "(top 20.2% driving 73.3% of revenue). Keep recency under ~45 days with VIP loyalty perks "
            "to prevent migration into <em>At Risk</em>."
        )
    else:
        champ = PROFILES_BY_CLUSTER[0]
        tips = []
        if r > 45:
            tips.append(f"reduce Recency from <strong>{round(r)}d</strong> toward <strong>≤30d</strong> via a win-back trigger")
        if f < 8:
            tips.append(f"lift Frequency from <strong>{round(f)}</strong> toward <strong>8–13 orders</strong>")
        if m < 2500:
            tips.append(f"grow total spend from <strong>{fmt_gbp(m)}</strong> toward Champions median (<strong>{fmt_gbp(champ['Monetary'])}</strong>)")
        tip_body = ", and ".join(tips) if tips else "maintain consistent repeat purchasing"
        coaching_tip = (
            f"<strong>Path to Champions:</strong> To upgrade this customer, {tip_body}. "
            f"Closest neighboring segment is <strong>{runner_up['short']}</strong> "
            f"(distance {distances[1]['distance']:.2f} vs. {distances[0]['distance']:.2f})."
        )

    return {
        "predicted_cluster": pred_cluster,
        "affinity_pct": distances[0]["affinity"],
        "distances": distances,
        "raw_vec": raw_vec,
        "log_vec": [round(v, 5) for v in log_vec],
        "z_vec": [round(v, 5) for v in z_vec],
        "pc": pc,
        "profile": profile,
        "coaching_tip": coaching_tip,
        "served_by": "Flask Python API",
    }


@app.route("/")
def index():
    meta = DASHBOARD_DATA["meta"]
    return render_template(
        "index.html",
        deploy_stage=meta["deploy_stage"],
        generated_at=meta["generated_at"],
    )


@app.route("/api/health", methods=["GET"])
def api_health():
    model = DASHBOARD_DATA["modeling"]["model"]
    return jsonify({
        "status": "ok",
        "framework": "Flask",
        "algorithm": model["algorithm"],
        "features": model["features"],
        "has_promo_feature": model["has_promo_feature"],
        "n_customers": model["n_customers"],
        "verification_match_pct": model["verification_match_pct"],
        "deploy_stage": DASHBOARD_DATA["meta"]["deploy_stage"],
    })


@app.route("/api/dashboard", methods=["GET"])
def api_dashboard():
    return jsonify(DASHBOARD_DATA)


@app.route("/api/predict", methods=["POST"])
def api_predict():
    payload = request.get_json(silent=True) or {}
    try:
        recency = float(payload.get("recency", 18))
        frequency = float(payload.get("frequency", 12))
        monetary = float(payload.get("monetary", 4800))
        promo_share = float(payload.get("promo_share", 0))
    except (TypeError, ValueError):
        return jsonify({"error": "Recency, frequency, and monetary must be numeric."}), 400

    result = predict_customer_rfm(recency, frequency, monetary, promo_share)
    return jsonify(result)


@app.route("/api/predict-batch", methods=["POST"])
def api_predict_batch():
    payload = request.get_json(silent=True) or {}
    customers = payload.get("customers", [])
    if not isinstance(customers, list) or not customers:
        return jsonify({"error": "Provide a non-empty 'customers' list."}), 400
    if len(customers) > 5000:
        return jsonify({"error": "Maximum 5,000 customers per batch request."}), 400

    scored = []
    counts = {str(p["cluster"]): 0 for p in DASHBOARD_DATA["modeling"]["profiles"]}

    for idx, row in enumerate(customers, start=1):
        try:
            r = float(row.get("R", row.get("recency", row.get("Recency"))))
            f = float(row.get("F", row.get("frequency", row.get("Frequency"))))
            m = float(row.get("M", row.get("monetary", row.get("Monetary"))))
            promo = float(row.get("promo_share", 0) or 0)
        except (TypeError, ValueError):
            continue

        pred = predict_customer_rfm(r, f, m, promo)
        prof = pred["profile"]
        counts[str(prof["cluster"])] += 1
        scored.append({
            "id": str(row.get("id", f"Row-{idx}")),
            "R": r,
            "F": f,
            "M": m,
            "cluster": prof["cluster"],
            "segment": prof["short"],
            "color": prof["color"],
            "badge_bg": prof["badge_bg"],
            "affinity": pred["affinity_pct"],
            "action": prof["action"],
        })

    return jsonify({
        "count": len(scored),
        "segment_counts": counts,
        "results": scored,
        "served_by": "Flask Python API",
    })


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
