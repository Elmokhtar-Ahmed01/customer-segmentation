/* ==========================================================================
   Customer Segmentation Dashboard & Live K-Means Predictor
   Online Retail II · RFM + Geo API + K-Means (K=4)
   ========================================================================== */

(() => {
  "use strict";

  let DATA = null;
  let ACTIVE_TAB = "eda";
  const RENDERED_TABS = new Set();

  // Interactive UI state
  let distMetric = "Monetary";
  let geoScope = "intl"; // "intl" | "all"
  let clusterView = "pca"; // "pca" | "rfm3d"
  let activeClusters = new Set([0, 1, 2, 3]);
  let profileMetric = "Monetary";
  let ksweepMetric = "silhouette";
  let lastBatchRows = [];

  const PLOTLY_CONFIG = {
    responsive: true,
    displayModeBar: false,
  };

  const BASE_LAYOUT = {
    font: { family: "Inter, system-ui, sans-serif", color: "#334155", size: 12 },
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "rgba(0,0,0,0)",
    margin: { t: 24, r: 20, b: 44, l: 56 },
    hoverlabel: {
      bgcolor: "#0f172a",
      bordercolor: "#0f172a",
      font: { family: "Inter, sans-serif", color: "#ffffff", size: 12 },
    },
  };

  const PRESETS = {
    champion: { R: 12, F: 15, M: 5400, tenure: 680, country: "United Kingdom" },
    atrisk: { R: 190, F: 5, M: 1550, tenure: 610, country: "United Kingdom" },
    new: { R: 19, F: 2, M: 580, tenure: 120, country: "Germany" },
    lapsed: { R: 420, F: 1, M: 260, tenure: 430, country: "France" },
  };

  // Helpers
  const fmtInt = (v) => Math.round(v).toLocaleString("en-GB");
  const fmtGBP = (v) =>
    "£" + Number(v).toLocaleString("en-GB", { maximumFractionDigits: v >= 1000 ? 0 : 2 });
  const fmtCompactGBP = (v) => {
    if (v >= 1e6) return "£" + (v / 1e6).toFixed(2) + "M";
    if (v >= 1e3) return "£" + (v / 1e3).toFixed(1) + "k";
    return fmtGBP(v);
  };

  function getProfile(clusterId) {
    return DATA.modeling.profiles.find((p) => p.cluster === Number(clusterId));
  }

  /* ========================================================================
     BOOTSTRAP
     ======================================================================== */
  document.addEventListener("DOMContentLoaded", async () => {
    wireTabs();
    try {
      const res = await fetch("/api/dashboard");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      DATA = await res.json();
      initApp();
    } catch (err) {
      const banner = document.getElementById("loading-banner");
      banner.innerHTML = `
        <div style="text-align:center;">
          <strong style="color:#e11d48;">Could not reach Flask API (/api/dashboard)</strong>
          <p style="margin:0.4rem 0 0;font-size:0.86rem;">
            Start the Flask server with <code>python flask_app/app.py</code> or check your deployment. (${err.message})
          </p>
        </div>
      `;
    }
  });

  function initApp() {
    document.getElementById("loading-banner").classList.add("hidden");
    updateDeployBadge();
    populateEdaKpis();
    populateSegmentCards();
    populateClusterFilterPills();
    populateCountryDropdown();
    setupPromoFeatureState();
    wireControls();

    // Render Tab 1 immediately
    renderTab("eda");

    // Re-fit charts on resize
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => resizeVisiblePlots(ACTIVE_TAB), 120);
    });
  }

  function updateDeployBadge() {
    const badge = document.getElementById("deploy-badge");
    const footerMeta = document.getElementById("footer-meta");
    const hasPromo = DATA.modeling.model.has_promo_feature;
    if (hasPromo) {
      badge.className = "status-pill status-final";
      badge.innerHTML = `<span class="status-dot"></span> Final Deploy · RFM + Promo + Geo`;
      footerMeta.textContent = `Final build · generated ${DATA.meta.generated_at}`;
      document.getElementById("scraping-roadmap-card").classList.add("hidden");
    } else {
      badge.className = "status-pill status-staging";
      badge.innerHTML = `<span class="status-dot"></span> Staging Deploy · Web Scraping Pending`;
      footerMeta.textContent = `Staging build (${DATA.meta.generated_at}) · ready for web scraping file`;
    }
  }

  /* ========================================================================
     TAB SWITCHING (3 TABS)
     ======================================================================== */
  function wireTabs() {
    const buttons = document.querySelectorAll(".tab-btn");
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        if (target === ACTIVE_TAB) return;

        buttons.forEach((b) => {
          const isMatch = b.dataset.tab === target;
          b.classList.toggle("active", isMatch);
          b.setAttribute("aria-selected", String(isMatch));
        });

        document.querySelectorAll(".tab-panel").forEach((panel) => {
          panel.classList.toggle("active", panel.id === `panel-${target}`);
        });

        ACTIVE_TAB = target;
        if (DATA) {
          renderTab(target);
        }
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  function renderTab(tabId) {
    if (!RENDERED_TABS.has(tabId)) {
      RENDERED_TABS.add(tabId);
      if (tabId === "eda") {
        renderMonthlyChart();
        renderWeekdayChart();
        renderHourlyChart();
        renderCleaningFunnel();
        renderRfmDistributions();
        renderGeoMap();
        renderTopCountriesChart();
      } else if (tabId === "segments") {
        renderClusterScatter();
        renderParetoChart();
        renderCentroidRadar();
        renderClusterIqrChart();
        renderKSweepChart();
        renderModelCompareChart();
      } else if (tabId === "predict") {
        runSinglePrediction();
      }
    } else {
      // Ensure Plotly resizes cleanly after becoming visible
      requestAnimationFrame(() => resizeVisiblePlots(tabId));
    }
  }

  function resizeVisiblePlots(tabId) {
    const panel = document.getElementById(`panel-${tabId}`);
    if (!panel) return;
    panel.querySelectorAll(".js-plotly-plot").forEach((el) => {
      if (window.Plotly) Plotly.Plots.resize(el);
    });
  }

  /* ========================================================================
     TAB 1: DATA & BUSINESS EDA
     ======================================================================== */
  function populateEdaKpis() {
    const s = DATA.eda.summary;
    const rawRows = DATA.cleaning_log[0]?.rows_after || 1067371;
    const keptPct = ((100 * s.clean_rows) / rawRows).toFixed(1);

    document.getElementById("eda-date-range").textContent = `${s.date_min} → ${s.date_max}`;
    document.getElementById("kpi-clean-rows").textContent = fmtInt(s.clean_rows);
    document.getElementById("kpi-clean-ratio").textContent = `${keptPct}% kept from ${fmtInt(rawRows)} raw rows`;
    document.getElementById("kpi-customers").textContent = fmtInt(s.unique_customers);
    document.getElementById("kpi-invoices").textContent = `${fmtInt(s.unique_invoices)} invoices · ${fmtInt(s.unique_products)} SKUs`;
    document.getElementById("kpi-revenue").textContent = fmtCompactGBP(s.total_revenue);
    document.getElementById("kpi-uk-share").textContent = `UK: ${s.uk_revenue_share_pct}% revenue (${s.uk_row_share_pct}% rows)`;
    document.getElementById("kpi-countries").textContent = `${s.geocoded_countries} / ${s.countries_count}`;
  }

  function renderMonthlyChart() {
    const m = DATA.eda.monthly;
    const months = m.map((d) => d.month);
    const rev = m.map((d) => d.revenue);
    const orders = m.map((d) => d.orders);

    const traces = [
      {
        x: months,
        y: rev,
        type: "scatter",
        mode: "lines+markers",
        name: "Monthly Revenue (£)",
        fill: "tozeroy",
        fillcolor: "rgba(79, 70, 229, 0.09)",
        line: { color: "#4F46E5", width: 2.6, shape: "spline" },
        marker: {
          size: months.map((mo) => (mo.endsWith("-11") ? 10 : 6)),
          color: months.map((mo) => (mo.endsWith("-11") ? "#E11D48" : "#4F46E5")),
          line: { color: "#ffffff", width: 1.5 },
        },
        hovertemplate: "<b>%{x}</b><br>Revenue: £%{y:,.0f}<extra></extra>",
      },
      {
        x: months,
        y: orders,
        type: "bar",
        name: "Unique Orders",
        yaxis: "y2",
        opacity: 0.25,
        marker: { color: "#0D9488" },
        hovertemplate: "<b>%{x}</b><br>Orders: %{y:,}<extra></extra>",
      },
    ];

    const novPeaks = m.filter((d) => d.month.endsWith("-11"));
    const annotations = novPeaks.map((p) => ({
      x: p.month,
      y: p.revenue,
      text: `Nov Peak (${fmtCompactGBP(p.revenue)})`,
      showarrow: true,
      arrowhead: 2,
      ax: 0,
      ay: -30,
      font: { size: 11, color: "#be123c", weight: 600 },
      bgcolor: "#fff1f2",
      bordercolor: "#fecdd3",
      borderpad: 4,
    }));

    Plotly.newPlot(
      "chart-monthly",
      traces,
      {
        ...BASE_LAYOUT,
        margin: { t: 28, r: 58, b: 48, l: 64 },
        legend: { orientation: "h", y: 1.12, x: 0 },
        xaxis: { gridcolor: "#f1f5f9", tickangle: -30 },
        yaxis: { title: "Revenue (£)", gridcolor: "#e2e8f0", tickprefix: "£" },
        yaxis2: {
          title: "Orders",
          overlaying: "y",
          side: "right",
          showgrid: false,
        },
        annotations,
      },
      PLOTLY_CONFIG
    );
  }

  function renderWeekdayChart() {
    const w = DATA.eda.weekday;
    const maxRev = Math.max(...w.map((d) => d.revenue));
    const colors = w.map((d) => {
      if (d.revenue === 0) return "#cbd5e1";
      return d.revenue >= maxRev * 0.92 ? "#4F46E5" : "#818cf8";
    });

    Plotly.newPlot(
      "chart-weekday",
      [
        {
          x: w.map((d) => d.day.slice(0, 3)),
          y: w.map((d) => d.revenue),
          type: "bar",
          marker: { color: colors, cornerradius: 6 },
          text: w.map((d) => (d.revenue === 0 ? "Closed" : fmtCompactGBP(d.revenue))),
          textposition: "outside",
          textfont: { size: 11, color: "#475569" },
          customdata: w.map((d) => d.orders),
          hovertemplate: "<b>%{x}</b><br>Revenue: £%{y:,.0f}<br>Orders: %{customdata:,}<extra></extra>",
        },
      ],
      {
        ...BASE_LAYOUT,
        margin: { t: 24, r: 16, b: 38, l: 58 },
        yaxis: { tickprefix: "£", gridcolor: "#e2e8f0", range: [0, maxRev * 1.18] },
        xaxis: { showgrid: false },
      },
      PLOTLY_CONFIG
    );
  }

  function renderHourlyChart() {
    const h = DATA.eda.hourly;
    const colors = h.map((d) => (d.hour >= 10 && d.hour <= 15 ? "#0D9488" : "#99f6e4"));

    Plotly.newPlot(
      "chart-hourly",
      [
        {
          x: h.map((d) => d.label),
          y: h.map((d) => d.revenue),
          type: "bar",
          marker: { color: colors, cornerradius: 5 },
          hovertemplate: "<b>%{x}</b><br>Revenue: £%{y:,.0f}<extra></extra>",
        },
      ],
      {
        ...BASE_LAYOUT,
        margin: { t: 24, r: 16, b: 44, l: 58 },
        yaxis: { tickprefix: "£", gridcolor: "#e2e8f0" },
        xaxis: { showgrid: false, tickangle: -35 },
        annotations: [
          {
            x: "12:00",
            y: Math.max(...h.map((d) => d.revenue)),
            text: "Peak Window (10:00–15:00)",
            showarrow: true,
            arrowhead: 2,
            ax: 45,
            ay: -22,
            font: { size: 11, color: "#115e59" },
            bgcolor: "#f0fdfa",
            bordercolor: "#99f6e4",
            borderpad: 4,
          },
        ],
      },
      PLOTLY_CONFIG
    );
  }

  function renderCleaningFunnel() {
    // Keep meaningful steps where rows changed or start/end
    const raw = DATA.cleaning_log.filter(
      (s, i) => i === 0 || i === DATA.cleaning_log.length - 1 || s.removed !== 0
    );

    const labels = raw.map((s) =>
      s.step
        .replace(/^\d+b?\.\s*/, "")
        .replace("drop guest checkouts (no CustomerID)", "Drop guest checkouts")
        .replace("drop duplicates created by description cleanup", "Final clean transactions")
        .replace("raw", "Raw dataset")
        .replace(/^./, (ch) => ch.toUpperCase())
    );
    const values = raw.map((s) => s.rows_after);
    const removed = raw.map((s) => s.removed);

    Plotly.newPlot(
      "chart-cleaning",
      [
        {
          y: [...labels].reverse(),
          x: [...values].reverse(),
          type: "bar",
          orientation: "h",
          marker: {
            color: [...raw]
              .reverse()
              .map((_, idx, arr) =>
                idx === 0 ? "#0D9488" : idx === arr.length - 1 ? "#4F46E5" : "#94a3b8"
              ),
          },
          text: [...raw]
            .reverse()
            .map((s) =>
              s.removed < 0
                ? `${fmtInt(s.rows_after)} (${fmtInt(s.removed)})`
                : fmtInt(s.rows_after)
            ),
          textposition: "outside",
          cliponaxis: false,
          textfont: { size: 10.5, color: "#334155" },
          customdata: [...removed].reverse(),
          hovertemplate:
            "<b>%{y}</b><br>Rows after step: %{x:,}<br>Change: %{customdata:,}<extra></extra>",
        },
      ],
      {
        ...BASE_LAYOUT,
        margin: { t: 14, r: 150, b: 36, l: 170 },
        xaxis: { gridcolor: "#e2e8f0", range: [0, 1480000] },
        yaxis: { showgrid: false },
      },
      PLOTLY_CONFIG
    );
  }

  function renderRfmDistributions() {
    const dist = DATA.modeling.rfm_distributions[distMetric];
    const badgesEl = document.getElementById("skew-badges");
    const clipText = dist.raw.clipped_at
      ? ` (display clipped at 98th pct: ${distMetric === "Monetary" ? fmtGBP(dist.raw.clipped_at) : dist.raw.clipped_at})`
      : "";

    badgesEl.innerHTML = `
      <span class="skew-badge">Raw <strong>${distMetric}</strong> skew: <strong style="color:#e11d48;">${dist.raw.skew}</strong>${clipText}</span>
      <span class="skew-badge"><code>log1p(${distMetric})</code> skew: <strong style="color:#0d9488;">${dist.log1p.skew}</strong></span>
    `;

    Plotly.newPlot(
      "chart-rfm-dist",
      [
        {
          x: dist.raw.centers,
          y: dist.raw.counts,
          type: "bar",
          name: `Raw ${distMetric}`,
          marker: { color: "#f43f5e", opacity: 0.85 },
          xaxis: "x",
          yaxis: "y",
          hovertemplate: `${distMetric}: %{x:.1f}<br>Customers: %{y:,}<extra></extra>`,
        },
        {
          x: dist.log1p.centers,
          y: dist.log1p.counts,
          type: "bar",
          name: `log1p(${distMetric})`,
          marker: { color: "#0D9488", opacity: 0.88 },
          xaxis: "x2",
          yaxis: "y2",
          hovertemplate: `log1p(${distMetric}): %{x:.2f}<br>Customers: %{y:,}<extra></extra>`,
        },
      ],
      {
        ...BASE_LAYOUT,
        margin: { t: 30, r: 18, b: 42, l: 48 },
        showlegend: false,
        grid: { rows: 1, columns: 2, pattern: "independent", xgap: 0.14 },
        xaxis: { title: `Raw ${distMetric}`, gridcolor: "#f1f5f9" },
        yaxis: { title: "Customers", gridcolor: "#e2e8f0" },
        xaxis2: { title: `log1p(${distMetric})`, gridcolor: "#f1f5f9" },
        yaxis2: { gridcolor: "#e2e8f0" },
        annotations: [
          {
            text: "Before: Raw Distribution",
            x: 0.21,
            y: 1.09,
            xref: "paper",
            yref: "paper",
            showarrow: false,
            font: { size: 12, color: "#be123c", weight: 700 },
          },
          {
            text: "After: log1p Transform",
            x: 0.8,
            y: 1.09,
            xref: "paper",
            yref: "paper",
            showarrow: false,
            font: { size: 12, color: "#0f766e", weight: 700 },
          },
        ],
      },
      PLOTLY_CONFIG
    );
  }

  function renderGeoMap() {
    let items = DATA.eda.countries.filter((c) => c.lat !== null && c.lon !== null);
    if (geoScope === "intl") {
      items = items.filter((c) => c.country !== "United Kingdom");
    }

    const maxRev = Math.max(...items.map((c) => c.revenue), 1);
    const sizes = items.map((c) => 9 + 34 * Math.sqrt(c.revenue / maxRev));

    Plotly.newPlot(
      "chart-geo-map",
      [
        {
          type: "scattergeo",
          mode: "markers",
          lat: items.map((c) => c.lat),
          lon: items.map((c) => c.lon),
          text: items.map(
            (c) =>
              `<b>${c.country}</b> (${c.iso2})<br>` +
              `Revenue: ${fmtGBP(c.revenue)} (${c.revenue_share_pct}%)<br>` +
              `Customers: ${fmtInt(c.customers)} · Rows: ${fmtInt(c.rows)}<br>` +
              `Coords: ${c.lat.toFixed(2)}, ${c.lon.toFixed(2)}`
          ),
          hovertemplate: "%{text}<extra></extra>",
          marker: {
            size: sizes,
            color: items.map((c) => Math.log10(Math.max(c.revenue, 1))),
            colorscale: [
              [0, "#99f6e4"],
              [0.5, "#0D9488"],
              [1, "#4F46E5"],
            ],
            opacity: 0.86,
            line: { color: "#ffffff", width: 1.2 },
          },
        },
      ],
      {
        ...BASE_LAYOUT,
        margin: { t: 8, r: 8, b: 8, l: 8 },
        geo: {
          projection: { type: "natural earth" },
          showland: true,
          landcolor: "#f1f5f9",
          showocean: true,
          oceancolor: "#ffffff",
          showcountries: true,
          countrycolor: "#cbd5e1",
          coastlinecolor: "#cbd5e1",
          bgcolor: "rgba(0,0,0,0)",
        },
      },
      PLOTLY_CONFIG
    );
  }

  function renderTopCountriesChart() {
    let list = DATA.eda.countries;
    if (geoScope === "intl") {
      list = list.filter((c) => c.country !== "United Kingdom");
    }
    const top = list.slice(0, 10).reverse();

    Plotly.newPlot(
      "chart-top-countries",
      [
        {
          y: top.map((c) => c.country),
          x: top.map((c) => c.revenue),
          type: "bar",
          orientation: "h",
          marker: {
            color: top.map((c) => (c.country === "United Kingdom" ? "#4F46E5" : "#0D9488")),
          },
          text: top.map((c) => `${fmtCompactGBP(c.revenue)} (${c.customers} cust)`),
          textposition: "outside",
          textfont: { size: 11, color: "#334155" },
          customdata: top.map((c) => [c.customers, c.revenue_share_pct]),
          hovertemplate:
            "<b>%{y}</b><br>Revenue: £%{x:,.0f} (%{customdata[1]}%)<br>Customers: %{customdata[0]:,}<extra></extra>",
        },
      ],
      {
        ...BASE_LAYOUT,
        margin: { t: 10, r: 105, b: 40, l: 115 },
        xaxis: {
          title: "Total Revenue (£)",
          tickprefix: "£",
          gridcolor: "#e2e8f0",
          range: [0, Math.max(...top.map((c) => c.revenue)) * 1.32],
        },
        yaxis: { showgrid: false },
      },
      PLOTLY_CONFIG
    );
  }

  /* ========================================================================
     TAB 2: SEGMENTS & MODEL ANALYTICS
     ======================================================================== */
  function populateSegmentCards() {
    const model = DATA.modeling.model;
    document.getElementById("model-fidelity").textContent =
      `${model.verification_match_pct}% exact match · ${fmtInt(model.n_customers)} customers`;

    const container = document.getElementById("segment-cards");
    container.innerHTML = DATA.modeling.profiles
      .map(
        (p) => `
        <article class="seg-card" style="--seg-color:${p.color};--seg-bg:${p.badge_bg};">
          <div class="seg-card-head">
            <h3>${p.short}</h3>
            <span class="seg-cluster-id">Cluster ${p.cluster}</span>
          </div>
          <div class="seg-share-row">
            <div class="seg-share-item">
              <span>Customers</span>
              <strong>${p.customer_share_pct.toFixed(1)}%</strong>
            </div>
            <div class="seg-share-item">
              <span>Revenue Share</span>
              <strong style="color:${p.color};">${p.revenue_share_pct.toFixed(1)}%</strong>
            </div>
          </div>
          <div class="seg-metrics">
            <div class="seg-metric">
              <span>Med. Recency</span>
              <strong>${Math.round(p.Recency)}d</strong>
            </div>
            <div class="seg-metric">
              <span>Med. Freq.</span>
              <strong>${p.Frequency}x</strong>
            </div>
            <div class="seg-metric">
              <span>Med. Spend</span>
              <strong>${fmtGBP(p.Monetary)}</strong>
            </div>
          </div>
          <p class="seg-action"><strong>Action:</strong> ${p.action}</p>
        </article>
      `
      )
      .join("");
  }

  function populateClusterFilterPills() {
    const el = document.getElementById("cluster-filter-pills");
    el.innerHTML = DATA.modeling.profiles
      .map(
        (p) => `
        <button type="button" class="filter-pill active" data-cluster="${p.cluster}"
          style="--pill-color:${p.color};--pill-bg:${p.badge_bg};">
          <span class="pill-dot"></span>
          ${p.short} (${fmtInt(p.customers)})
        </button>
      `
      )
      .join("");

    el.querySelectorAll(".filter-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = Number(btn.dataset.cluster);
        if (activeClusters.has(cid)) {
          if (activeClusters.size === 1) return; // keep at least 1 selected
          activeClusters.delete(cid);
          btn.classList.remove("active");
        } else {
          activeClusters.add(cid);
          btn.classList.add("active");
        }
        renderClusterScatter();
      });
    });
  }

  function renderClusterScatter() {
    const pts = DATA.modeling.sample_points;
    const varRatios = DATA.modeling.model.pca_explained_variance_ratio;
    const totalVar = ((varRatios[0] + varRatios[1]) * 100).toFixed(1);
    const subEl = document.getElementById("cluster-map-sub");

    if (clusterView === "pca") {
      subEl.textContent = `2D PCA projection capturing ${totalVar}% of standardized RFM variance (PC1: ${(varRatios[0] * 100).toFixed(1)}%, PC2: ${(varRatios[1] * 100).toFixed(1)}%).`;

      const traces = [];
      DATA.modeling.profiles.forEach((p) => {
        if (!activeClusters.has(p.cluster)) return;
        const sub = pts.filter((pt) => pt.c === p.cluster);
        traces.push({
          x: sub.map((s) => s.pc1),
          y: sub.map((s) => s.pc2),
          type: "scattergl",
          mode: "markers",
          name: p.short,
          marker: { color: p.color, size: 5.5, opacity: 0.62 },
          customdata: sub.map((s) => [s.id, s.R, s.F, s.M, s.t, s.rr]),
          hovertemplate:
            `<b>${p.short}</b> · ID %{customdata[0]}<br>` +
            `Recency: %{customdata[1]}d · Freq: %{customdata[2]}<br>` +
            `Monetary: £%{customdata[3]:,.2f} · Tenure: %{customdata[4]}d<extra></extra>`,
        });
      });

      // Centroids overlay
      const centProfiles = DATA.modeling.profiles.filter((p) => activeClusters.has(p.cluster));
      traces.push({
        x: centProfiles.map((p) => DATA.modeling.model.centroid_pca[String(p.cluster)][0]),
        y: centProfiles.map((p) => DATA.modeling.model.centroid_pca[String(p.cluster)][1]),
        type: "scatter",
        mode: "markers+text",
        name: "Centroids",
        text: centProfiles.map((p) => p.short),
        textposition: "top center",
        textfont: { size: 11, color: "#0f172a", weight: 700 },
        marker: {
          symbol: "diamond",
          size: 13,
          color: centProfiles.map((p) => p.color),
          line: { color: "#0f172a", width: 2 },
        },
        hovertemplate: "<b>%{text} Centroid</b><br>PC1: %{x:.2f}, PC2: %{y:.2f}<extra></extra>",
      });

      Plotly.newPlot(
        "chart-cluster-scatter",
        traces,
        {
          ...BASE_LAYOUT,
          margin: { t: 18, r: 16, b: 46, l: 54 },
          legend: { orientation: "h", y: 1.08, x: 0 },
          xaxis: { title: `PC1 (${(varRatios[0] * 100).toFixed(1)}% var)`, gridcolor: "#e2e8f0", zerolinecolor: "#cbd5e1" },
          yaxis: { title: `PC2 (${(varRatios[1] * 100).toFixed(1)}% var)`, gridcolor: "#e2e8f0", zerolinecolor: "#cbd5e1" },
        },
        PLOTLY_CONFIG
      );
    } else {
      subEl.textContent = "Interactive 3D view of log1p(Recency), log1p(Frequency), and log1p(Monetary) — drag to rotate.";
      const traces = [];
      DATA.modeling.profiles.forEach((p) => {
        if (!activeClusters.has(p.cluster)) return;
        const sub = pts.filter((pt) => pt.c === p.cluster);
        traces.push({
          x: sub.map((s) => s.lR),
          y: sub.map((s) => s.lF),
          z: sub.map((s) => s.lM),
          type: "scatter3d",
          mode: "markers",
          name: p.short,
          marker: { color: p.color, size: 3.2, opacity: 0.7 },
          customdata: sub.map((s) => [s.id, s.R, s.F, s.M]),
          hovertemplate:
            `<b>${p.short}</b> · ID %{customdata[0]}<br>` +
            `R: %{customdata[1]}d · F: %{customdata[2]} · M: £%{customdata[3]:,.0f}<extra></extra>`,
        });
      });

      Plotly.newPlot(
        "chart-cluster-scatter",
        traces,
        {
          ...BASE_LAYOUT,
          margin: { t: 8, r: 8, b: 8, l: 8 },
          legend: { orientation: "h", y: 1.02, x: 0 },
          scene: {
            xaxis: { title: "log1p(Recency)" },
            yaxis: { title: "log1p(Frequency)" },
            zaxis: { title: "log1p(Monetary)" },
          },
        },
        PLOTLY_CONFIG
      );
    }
  }

  function renderParetoChart() {
    const prof = DATA.modeling.profiles;
    const names = prof.map((p) => p.short);

    Plotly.newPlot(
      "chart-pareto",
      [
        {
          x: names,
          y: prof.map((p) => p.customer_share_pct),
          type: "bar",
          name: "Customer Share (%)",
          marker: { color: "#94a3b8" },
          text: prof.map((p) => `${p.customer_share_pct.toFixed(1)}%`),
          textposition: "outside",
          textfont: { size: 11 },
        },
        {
          x: names,
          y: prof.map((p) => p.revenue_share_pct),
          type: "bar",
          name: "Revenue Share (%)",
          marker: { color: prof.map((p) => p.color) },
          text: prof.map((p) => `${p.revenue_share_pct.toFixed(1)}%`),
          textposition: "outside",
          textfont: { size: 11, weight: 700 },
        },
      ],
      {
        ...BASE_LAYOUT,
        barmode: "group",
        margin: { t: 28, r: 16, b: 40, l: 48 },
        legend: { orientation: "h", y: 1.13, x: 0 },
        yaxis: { title: "Share (%)", ticksuffix: "%", range: [0, 86], gridcolor: "#e2e8f0" },
        xaxis: { showgrid: false },
      },
      PLOTLY_CONFIG
    );
  }

  function renderCentroidRadar() {
    const centroids = DATA.modeling.model.centroids;
    // Invert Recency Z-score for radar readability ("Freshness = -Recency Z")
    const labels = ["Freshness (-R)", "Frequency (F)", "Monetary (M)", "Freshness (-R)"];
    const traces = DATA.modeling.profiles.map((p) => {
      const c = centroids[String(p.cluster)];
      const vals = [-c[0], c[1], c[2], -c[0]];
      return {
        type: "scatterpolar",
        r: vals,
        theta: labels,
        fill: "toself",
        name: p.short,
        line: { color: p.color, width: 2 },
        opacity: 0.72,
        hovertemplate: `<b>${p.short}</b><br>%{theta}: %{r:.2f} σ<extra></extra>`,
      };
    });

    Plotly.newPlot(
      "chart-centroid-radar",
      traces,
      {
        ...BASE_LAYOUT,
        margin: { t: 26, r: 30, b: 22, l: 30 },
        legend: { orientation: "h", y: -0.15, x: 0.05, font: { size: 11 } },
        polar: {
          radialaxis: { visible: true, range: [-1.4, 1.8], gridcolor: "#e2e8f0", tickfont: { size: 10 } },
          angularaxis: { gridcolor: "#e2e8f0" },
        },
      },
      PLOTLY_CONFIG
    );
  }

  function renderClusterIqrChart() {
    const prof = DATA.modeling.profiles;
    const qAll = DATA.modeling.cluster_quantiles;
    const isMoney = profileMetric === "Monetary";

    const traces = prof.map((p) => {
      const q = qAll[String(p.cluster)][profileMetric];
      return {
        type: "box",
        name: p.short,
        x: [p.short],
        q1: [q.q1],
        median: [q.median],
        q3: [q.q3],
        lowerfence: [q.p10],
        upperfence: [q.p90],
        mean: [q.mean],
        marker: { color: p.color },
        fillcolor: p.badge_bg,
        line: { color: p.color, width: 2 },
        boxmean: true,
      };
    });

    Plotly.newPlot(
      "chart-cluster-iqr",
      traces,
      {
        ...BASE_LAYOUT,
        showlegend: false,
        margin: { t: 18, r: 24, b: 40, l: 66 },
        yaxis: {
          title:
            profileMetric === "Monetary"
              ? "Monetary (£) — p10 to p90"
              : `${profileMetric} — p10 to p90`,
          tickprefix: isMoney ? "£" : "",
          gridcolor: "#e2e8f0",
        },
      },
      PLOTLY_CONFIG
    );
  }

  function renderKSweepChart() {
    const sw = DATA.modeling.k_sweep;
    const labels = {
      silhouette: { title: "Silhouette Score (higher = better)", color: "#4F46E5" },
      inertia: { title: "Within-Cluster Inertia (Elbow)", color: "#0D9488" },
      stability_ARI: { title: "Bootstrap Stability ARI (higher = better)", color: "#D97706" },
      davies_bouldin: { title: "Davies-Bouldin Index (lower = better)", color: "#E11D48" },
    };
    const meta = labels[ksweepMetric];
    const k4 = sw.find((r) => r.k === 4);

    Plotly.newPlot(
      "chart-ksweep",
      [
        {
          x: sw.map((r) => r.k),
          y: sw.map((r) => r[ksweepMetric]),
          type: "scatter",
          mode: "lines+markers",
          line: { color: meta.color, width: 2.6 },
          marker: {
            size: sw.map((r) => (r.k === 4 ? 14 : 8)),
            symbol: sw.map((r) => (r.k === 4 ? "star" : "circle")),
            color: sw.map((r) => (r.k === 4 ? "#0f172a" : meta.color)),
          },
          hovertemplate: `k = %{x}<br>${meta.title}: %{y:.4f}<extra></extra>`,
        },
      ],
      {
        ...BASE_LAYOUT,
        margin: { t: 24, r: 24, b: 46, l: 64 },
        xaxis: { title: "Number of Clusters (k)", dtick: 1, gridcolor: "#f1f5f9" },
        yaxis: { title: meta.title, gridcolor: "#e2e8f0" },
        annotations: [
          {
            x: 4,
            y: k4[ksweepMetric],
            text: `Selected K = 4 (${k4[ksweepMetric]})`,
            showarrow: true,
            arrowhead: 2,
            ax: 42,
            ay: -30,
            font: { size: 11, color: "#0f172a", weight: 700 },
            bgcolor: "#eef2ff",
            bordercolor: "#c7d2fe",
            borderpad: 4,
          },
        ],
      },
      PLOTLY_CONFIG
    );
  }

  function renderModelCompareChart() {
    const rows = DATA.modeling.model_comparison.filter((r) => r.silhouette !== null);
    const names = rows.map((r) => r.model);

    Plotly.newPlot(
      "chart-model-compare",
      [
        {
          x: names,
          y: rows.map((r) => r.silhouette),
          type: "bar",
          name: "Silhouette (higher ↑)",
          marker: {
            color: rows.map((r) => (r.model === "KMeans" ? "#4F46E5" : "#94a3b8")),
          },
          text: rows.map((r) => r.silhouette.toFixed(3)),
          textposition: "outside",
          textfont: { size: 11 },
        },
        {
          x: names,
          y: rows.map((r) => r.davies_bouldin),
          type: "bar",
          name: "Davies-Bouldin (lower ↓)",
          marker: {
            color: rows.map((r) => (r.model === "KMeans" ? "#0D9488" : "#cbd5e1")),
          },
          text: rows.map((r) => r.davies_bouldin.toFixed(2)),
          textposition: "outside",
          textfont: { size: 11 },
        },
      ],
      {
        ...BASE_LAYOUT,
        barmode: "group",
        margin: { t: 28, r: 16, b: 68, l: 48 },
        legend: { orientation: "h", y: 1.13, x: 0 },
        yaxis: { gridcolor: "#e2e8f0", range: [0, 1.85] },
        xaxis: { tickangle: -20, showgrid: false },
      },
      PLOTLY_CONFIG
    );
  }

  /* ========================================================================
     TAB 3: LIVE SEGMENT PREDICTOR (EXACT K-MEANS INFERENCE)
     ======================================================================== */
  function populateCountryDropdown() {
    const sel = document.getElementById("inp-country");
    const countries = [...DATA.eda.countries].sort((a, b) => a.country.localeCompare(b.country));
    sel.innerHTML = countries
      .map(
        (c) =>
          `<option value="${c.country}" ${c.country === "United Kingdom" ? "selected" : ""}>${c.country}</option>`
      )
      .join("");
    updateCountryHint();
  }

  function updateCountryHint() {
    const name = document.getElementById("inp-country").value;
    const c = DATA.eda.countries.find((x) => x.country === name);
    const el = document.getElementById("country-geo-hint");
    if (c && c.lat !== null) {
      el.textContent = `${c.iso2} · lat ${c.lat.toFixed(2)}, lon ${c.lon.toFixed(2)} (${c.country === "United Kingdom" ? "Domestic UK" : "International"})`;
    } else {
      el.textContent = "No API coordinates (unmatched region)";
    }
  }

  function setupPromoFeatureState() {
    const hasPromo = DATA.modeling.model.has_promo_feature;
    const inp = document.getElementById("inp-promo");
    const box = document.getElementById("promo-input-box");
    const tag = document.getElementById("promo-status-tag");
    const help = document.getElementById("promo-help-text");

    if (hasPromo) {
      inp.disabled = false;
      box.classList.add("active-promo");
      tag.className = "tag-pill tag-teal micro-tag";
      tag.textContent = "Active Feature";
      help.textContent = "Share of customer invoices placed during scraped retail promotional windows (0–100%).";
    }
  }

  let predictSeq = 0;
  let predictDebounceTimer = null;

  function scheduleSinglePrediction(delayMs = 110) {
    clearTimeout(predictDebounceTimer);
    predictDebounceTimer = setTimeout(() => {
      runSinglePrediction();
    }, delayMs);
  }

  /**
   * Calls the Python Flask backend (POST /api/predict) to execute exact
   * log1p -> StandardScaler -> K-Means (K=4) inference on the server.
   */
  async function runSinglePrediction(groundTruthCustomer = null) {
    const reqId = ++predictSeq;
    const R = Math.max(0, Number(document.getElementById("inp-recency").value) || 0);
    const F = Math.max(1, Number(document.getElementById("inp-frequency").value) || 1);
    const M = Math.max(0.01, Number(document.getElementById("inp-monetary").value) || 1);
    const promoShare = Math.min(100, Math.max(0, Number(document.getElementById("inp-promo").value) || 0));

    const statusMeta = document.getElementById("api-status-meta");
    if (statusMeta) statusMeta.textContent = "Flask POST /api/predict…";

    const t0 = performance.now();
    let resData;
    try {
      const resp = await fetch("/api/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recency: R,
          frequency: F,
          monetary: M,
          promo_share: promoShare,
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      resData = await resp.json();
    } catch (err) {
      if (statusMeta) statusMeta.textContent = `Flask API error (${err.message})`;
      return;
    }

    // Ignore stale out-of-order responses from rapid slider drags
    if (reqId !== predictSeq) return;

    const elapsedMs = Math.round(performance.now() - t0);
    if (statusMeta) {
      statusMeta.textContent = `${resData.served_by || "Flask Python API"} · ${elapsedMs}ms`;
    }

    const pred = {
      predictedCluster: resData.predicted_cluster,
      affinityPct: resData.affinity_pct,
      distances: resData.distances,
      rawVec: resData.raw_vec,
      logVec: resData.log_vec,
      zVec: resData.z_vec,
      pc: resData.pc,
    };
    const prof = resData.profile || getProfile(pred.predictedCluster);

    // 1. Update Hero Card
    const hero = document.getElementById("result-hero");
    hero.style.setProperty("--res-color", prof.color);
    hero.style.setProperty("--res-bg", prof.badge_bg);

    document.getElementById("res-segment-name").textContent = prof.short;
    document.getElementById("res-cluster-pill").textContent = `Cluster ${prof.cluster}`;
    document.getElementById("res-tag-pill").textContent = prof.tag;
    document.getElementById("res-summary").textContent = prof.summary;
    document.getElementById("res-confidence").textContent = `${pred.affinityPct.toFixed(0)}%`;
    document.getElementById("res-action").textContent = prof.action;
    document.getElementById("res-channel").textContent = prof.channel;
    document.getElementById("res-timing").textContent = prof.timing;
    document.getElementById("res-coaching").innerHTML = resData.coaching_tip;

    if (groundTruthCustomer) {
      const matched = pred.predictedCluster === groundTruthCustomer.actual_cluster;
      const banner = document.getElementById("ground-truth-banner");
      banner.classList.remove("hidden");
      banner.innerHTML = `
        <strong>Real Customer #${groundTruthCustomer.id}</strong> (Online Retail II) ·
        Notebook label: <strong>${groundTruthCustomer.actual_segment}</strong> (Cluster ${groundTruthCustomer.actual_cluster}) —
        <strong>${matched ? "✓ Exact Match (Flask API)" : "Boundary Case"}</strong>
      `;
    }

    // 2. Distance Bars
    const barsEl = document.getElementById("distance-bars");
    barsEl.innerHTML = pred.distances
      .map((d, idx) => {
        const p = getProfile(d.cluster);
        const isWinner = idx === 0;
        return `
          <div class="dist-row">
            <div class="dist-head">
              <span class="dist-name" style="color:${isWinner ? p.color : "#334155"};">
                <span class="pill-dot" style="background:${p.color};"></span>
                ${p.short} ${isWinner ? "★" : ""}
              </span>
              <span class="dist-meta">dist: ${d.distance.toFixed(2)} · ${d.affinity.toFixed(1)}%</span>
            </div>
            <div class="dist-track">
              <div class="dist-fill" style="width:${Math.max(3, d.affinity).toFixed(1)}%;background:${p.color};opacity:${isWinner ? 1 : 0.45};"></div>
            </div>
          </div>
        `;
      })
      .join("");

    // 3. Live PCA Position Chart
    renderPredictPcaChart(pred, prof);

    // 4. Z-Score Comparison Chart
    renderPredictZScoreChart(pred, prof);

    // 5. Transparent Pipeline Math Trace
    renderPipelineTraceTable(pred);
  }

  function renderPredictPcaChart(pred, prof) {
    const pts = DATA.modeling.sample_points;
    const traces = DATA.modeling.profiles.map((p) => {
      const sub = pts.filter((pt) => pt.c === p.cluster);
      return {
        x: sub.map((s) => s.pc1),
        y: sub.map((s) => s.pc2),
        type: "scattergl",
        mode: "markers",
        name: p.short,
        marker: { color: p.color, size: 4, opacity: 0.28 },
        hoverinfo: "skip",
      };
    });

    // Cluster centroids
    traces.push({
      x: DATA.modeling.profiles.map((p) => DATA.modeling.model.centroid_pca[String(p.cluster)][0]),
      y: DATA.modeling.profiles.map((p) => DATA.modeling.model.centroid_pca[String(p.cluster)][1]),
      type: "scatter",
      mode: "markers",
      name: "Centroids",
      marker: {
        symbol: "diamond",
        size: 10,
        color: DATA.modeling.profiles.map((p) => p.color),
        line: { color: "#0f172a", width: 1.5 },
      },
      text: DATA.modeling.profiles.map((p) => `${p.short} Centroid`),
      hovertemplate: "<b>%{text}</b><extra></extra>",
    });

    // Test customer star
    traces.push({
      x: [pred.pc[0]],
      y: [pred.pc[1]],
      type: "scatter",
      mode: "markers+text",
      name: "Test Input",
      text: ["Your Input"],
      textposition: "top center",
      textfont: { size: 11, color: "#0f172a", weight: 800 },
      marker: {
        symbol: "star",
        size: 18,
        color: "#facc15",
        line: { color: "#0f172a", width: 2 },
      },
      hovertemplate: `<b>Test Customer</b><br>Predicted: ${prof.short}<br>PC1: %{x:.2f}, PC2: %{y:.2f}<extra></extra>`,
    });

    Plotly.react(
      "chart-predict-pca",
      traces,
      {
        ...BASE_LAYOUT,
        margin: { t: 16, r: 12, b: 38, l: 44 },
        showlegend: false,
        xaxis: { title: "PC1", gridcolor: "#e2e8f0", zerolinecolor: "#cbd5e1" },
        yaxis: { title: "PC2", gridcolor: "#e2e8f0", zerolinecolor: "#cbd5e1" },
      },
      PLOTLY_CONFIG
    );
  }

  function renderPredictZScoreChart(pred, prof) {
    const feats = DATA.modeling.model.features;
    const cent = DATA.modeling.model.centroids[String(prof.cluster)];
    const allVals = [...pred.zVec, ...cent];
    const minY = Math.min(-1.5, Math.min(...allVals) - 0.65);
    const maxY = Math.max(1.8, Math.max(...allVals) + 0.65);

    Plotly.react(
      "chart-predict-zscore",
      [
        {
          x: feats,
          y: pred.zVec,
          type: "bar",
          name: "Your Test Input",
          marker: { color: "#0f172a" },
          text: pred.zVec.map((z) => z.toFixed(2) + "σ"),
          textposition: "outside",
          cliponaxis: false,
          textfont: { size: 11 },
        },
        {
          x: feats,
          y: cent,
          type: "bar",
          name: `${prof.short} Centroid`,
          marker: { color: prof.color, opacity: 0.78 },
          text: cent.map((z) => z.toFixed(2) + "σ"),
          textposition: "outside",
          cliponaxis: false,
          textfont: { size: 11 },
        },
      ],
      {
        ...BASE_LAYOUT,
        barmode: "group",
        margin: { t: 34, r: 14, b: 36, l: 48 },
        legend: { orientation: "h", y: 1.16, x: 0 },
        yaxis: {
          title: "Standardized Z-Score (σ)",
          gridcolor: "#e2e8f0",
          zerolinecolor: "#94a3b8",
          range: [minY, maxY],
        },
      },
      PLOTLY_CONFIG
    );
  }

  function renderPipelineTraceTable(pred) {
    const feats = DATA.modeling.model.features;
    const stats = DATA.modeling.global_stats;
    const tbody = document.querySelector("#pipeline-trace-table tbody");

    tbody.innerHTML = feats
      .map((f, idx) => {
        const rawDisplay =
          f === "Monetary"
            ? fmtGBP(pred.rawVec[idx])
            : f === "Recency"
            ? `${Math.round(pred.rawVec[idx])}d`
            : f === "PromoShare"
            ? `${(pred.rawVec[idx] * 100).toFixed(0)}%`
            : `${Math.round(pred.rawVec[idx])}`;

        const medVal = stats[f]?.median;
        const medDisplay =
          medVal === undefined
            ? "—"
            : f === "Monetary"
            ? fmtGBP(medVal)
            : f === "Recency"
            ? `${Math.round(medVal)}d`
            : `${medVal}`;

        return `
          <tr>
            <td><strong>${f}</strong></td>
            <td class="mono-cell">${rawDisplay}</td>
            <td class="mono-cell">${pred.logVec[idx].toFixed(3)}</td>
            <td class="mono-cell">${pred.zVec[idx] >= 0 ? "+" : ""}${pred.zVec[idx].toFixed(3)} σ</td>
            <td class="mono-cell">${medDisplay}</td>
          </tr>
        `;
      })
      .join("");
  }

  /* ========================================================================
     BATCH CSV SCORING
     ======================================================================== */
  function parseCsvText(text) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));

    const findIdx = (candidates) =>
      headers.findIndex((h) => candidates.includes(h.toLowerCase()));

    const rIdx = findIdx(["recency", "r", "recency_days"]);
    const fIdx = findIdx(["frequency", "f", "orders"]);
    const mIdx = findIdx(["monetary", "m", "spend", "revenue"]);
    const idIdx = findIdx(["customerid", "customer id", "customer_id", "id"]);

    if (rIdx === -1 || fIdx === -1 || mIdx === -1) {
      throw new Error("CSV must include Recency, Frequency, and Monetary columns.");
    }

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const R = Number(cols[rIdx]);
      const F = Number(cols[fIdx]);
      const M = Number(cols[mIdx]);
      if (Number.isNaN(R) || Number.isNaN(F) || Number.isNaN(M)) continue;
      rows.push({
        id: idIdx !== -1 && cols[idIdx] ? cols[idIdx] : `Row-${i}`,
        R,
        F,
        M,
      });
    }
    return rows;
  }

  async function runBatchScoring(rows) {
    const countLabel = document.getElementById("batch-count-label");
    document.getElementById("batch-results-area").classList.remove("hidden");
    countLabel.textContent = `Sending ${rows.length.toLocaleString()} customers to Flask POST /api/predict-batch…`;

    let data;
    try {
      const resp = await fetch("/api/predict-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customers: rows }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      data = await resp.json();
    } catch (err) {
      countLabel.textContent = `Batch prediction failed: ${err.message}`;
      return;
    }

    const scored = data.results || [];
    lastBatchRows = scored;
    countLabel.textContent =
      `Scored ${scored.length.toLocaleString()} customers via ${data.served_by || "Flask API"} (K-Means, K=4)`;

    // Summary counts per segment
    const summaryEl = document.getElementById("batch-summary-bar");
    summaryEl.innerHTML = DATA.modeling.profiles
      .map((p) => {
        const cnt = scored.filter((r) => r.cluster === p.cluster).length;
        const pct = scored.length ? ((100 * cnt) / scored.length).toFixed(0) : 0;
        return `
          <div class="batch-stat" style="--b-color:${p.color};">
            <span>${p.short}</span>
            <strong>${cnt} <small style="font-size:0.75rem;color:#64748b;">(${pct}%)</small></strong>
          </div>
        `;
      })
      .join("");

    // Render table (first 250 rows in UI; full file on download)
    const tbody = document.querySelector("#batch-results-table tbody");
    tbody.innerHTML = scored
      .slice(0, 250)
      .map(
        (r) => `
        <tr>
          <td class="mono-cell">${r.id}</td>
          <td class="mono-cell">${r.R}</td>
          <td class="mono-cell">${r.F}</td>
          <td class="mono-cell">${fmtGBP(r.M)}</td>
          <td>
            <span class="tag-pill" style="background:${r.badge_bg};color:${r.color};">${r.segment}</span>
          </td>
          <td class="mono-cell">${r.affinity.toFixed(0)}%</td>
          <td style="white-space:normal;max-width:340px;">${r.action}</td>
        </tr>
      `
      )
      .join("");
  }

  function downloadCsv(filename, csvString) {
    const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /* ========================================================================
     EVENT WIRING
     ======================================================================== */
  function wireControls() {
    // Tab 1: RFM distribution metric toggle
    document.querySelectorAll("#dist-metric-ctrl .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#dist-metric-ctrl .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        distMetric = btn.dataset.metric;
        renderRfmDistributions();
      });
    });

    // Tab 1: Geo map scope toggle
    document.querySelectorAll("#geo-scope-ctrl .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#geo-scope-ctrl .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        geoScope = btn.dataset.scope;
        renderGeoMap();
        renderTopCountriesChart();
      });
    });

    // Tab 2: 2D PCA vs 3D RFM
    document.querySelectorAll("#cluster-view-ctrl .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#cluster-view-ctrl .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        clusterView = btn.dataset.view;
        renderClusterScatter();
      });
    });

    // Tab 2: IQR metric selector
    document.querySelectorAll("#profile-metric-ctrl .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#profile-metric-ctrl .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        profileMetric = btn.dataset.pmetric;
        renderClusterIqrChart();
      });
    });

    // Tab 2: K-sweep metric selector
    document.querySelectorAll("#ksweep-metric-ctrl .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#ksweep-metric-ctrl .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        ksweepMetric = btn.dataset.kmetric;
        renderKSweepChart();
      });
    });

    // Tab 3: Single vs Batch mode
    document.querySelectorAll("#predict-mode-ctrl .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#predict-mode-ctrl .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const isSingle = btn.dataset.mode === "single";
        document.getElementById("single-predict-view").classList.toggle("hidden", !isSingle);
        document.getElementById("batch-predict-view").classList.toggle("hidden", isSingle);
        if (isSingle) requestAnimationFrame(() => resizeVisiblePlots("predict"));
      });
    });

    // Sync sliders & numeric inputs
    const pairs = [
      ["inp-recency", "rng-recency"],
      ["inp-frequency", "rng-frequency"],
      ["inp-monetary", "rng-monetary"],
    ];
    pairs.forEach(([numId, rngId]) => {
      const numEl = document.getElementById(numId);
      const rngEl = document.getElementById(rngId);
      numEl.addEventListener("input", () => {
        rngEl.value = Math.min(Number(rngEl.max), Math.max(Number(rngEl.min), Number(numEl.value) || 0));
        hideGroundTruth();
        scheduleSinglePrediction(120);
      });
      rngEl.addEventListener("input", () => {
        numEl.value = rngEl.value;
        hideGroundTruth();
        scheduleSinglePrediction(120);
      });
    });

    document.getElementById("inp-country").addEventListener("change", updateCountryHint);
    document.getElementById("inp-promo").addEventListener("input", () => scheduleSinglePrediction(120));
    document.getElementById("predict-form").addEventListener("submit", (e) => {
      e.preventDefault();
      runSinglePrediction();
    });

    // Preset personas
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = PRESETS[btn.dataset.preset];
        setSingleInputs(p.R, p.F, p.M, p.tenure, p.country);
        hideGroundTruth();
        runSinglePrediction();
      });
    });

    // Random real customer from Online Retail II ground truth
    document.getElementById("btn-random-real").addEventListener("click", () => {
      const pool = DATA.modeling.demo_customers;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      setSingleInputs(
        pick.R,
        pick.F,
        pick.M,
        pick.tenure,
        pick.is_uk ? "United Kingdom" : "Germany"
      );
      runSinglePrediction(pick);
    });

    // Batch CSV controls
    const fileInput = document.getElementById("csv-file-input");
    const dropZone = document.getElementById("csv-upload-zone");

    document.getElementById("btn-browse-csv").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      if (fileInput.files[0]) handleCsvFile(fileInput.files[0]);
    });

    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
      if (e.dataTransfer.files[0]) handleCsvFile(e.dataTransfer.files[0]);
    });

    document.getElementById("btn-load-sample-batch").addEventListener("click", () => {
      // Pick 3 real customers from each of the 4 clusters (12 diverse customers total)
      const sample = [];
      for (const cl of [0, 1, 2, 3]) {
        const subset = DATA.modeling.demo_customers
          .filter((c) => c.actual_cluster === cl)
          .slice(0, 3);
        subset.forEach((c) => {
          sample.push({ id: String(c.id), R: c.R, F: c.F, M: c.M });
        });
      }
      runBatchScoring(sample);
    });

    document.getElementById("btn-download-template").addEventListener("click", () => {
      const template = [
        "CustomerID,Recency,Frequency,Monetary",
        "10001,10,16,5800.50",
        "10002,195,5,1420.00",
        "10003,21,2,490.25",
        "10004,450,1,210.00",
      ].join("\n");
      downloadCsv("rfm_sample_template.csv", template);
    });

    document.getElementById("btn-download-batch-results").addEventListener("click", () => {
      if (!lastBatchRows.length) return;
      const lines = [
        "CustomerID,Recency,Frequency,Monetary,Cluster,Segment,AffinityPct,RecommendedAction",
        ...lastBatchRows.map(
          (r) =>
            `"${r.id}",${r.R},${r.F},${r.M},${r.cluster},"${r.segment}",${r.affinity.toFixed(1)},"${r.action}"`
        ),
      ];
      downloadCsv("segmented_customers_output.csv", lines.join("\n"));
    });
  }

  function setSingleInputs(R, F, M, tenure, country) {
    document.getElementById("inp-recency").value = Math.round(R);
    document.getElementById("rng-recency").value = Math.min(740, Math.round(R));
    document.getElementById("inp-frequency").value = Math.round(F);
    document.getElementById("rng-frequency").value = Math.min(100, Math.round(F));
    document.getElementById("inp-monetary").value = Math.round(M);
    document.getElementById("rng-monetary").value = Math.min(25000, Math.round(M));
    document.getElementById("inp-tenure").value = Math.round(tenure);
    if (country) {
      document.getElementById("inp-country").value = country;
      updateCountryHint();
    }
  }

  function hideGroundTruth() {
    document.getElementById("ground-truth-banner").classList.add("hidden");
  }

  function handleCsvFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const rows = parseCsvText(String(reader.result || ""));
        if (!rows.length) {
          alert("No valid numeric RFM rows found in that CSV file.");
          return;
        }
        runBatchScoring(rows);
      } catch (err) {
        alert(err.message);
      }
    };
    reader.readAsText(file);
  }
})();
