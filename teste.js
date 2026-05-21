// =====================================================================
// teste.js - PlaidCloud Financial Dashboard (standalone)
// 100% browser-side. No server, no Python.
// =====================================================================

// Brand colors (constant across themes)
const BRAND = {
  navy: "#001E47", gold: "#FFC72C", blue: "#0072B5",
  green: "#22C55E", red: "#EF4444",
};
// Cycle palette for series
const SERIES_COLORS = ["#FFC72C", "#0072B5", "#22C55E", "#EF4444",
                       "#A855F7", "#06B6D4", "#F97316", "#EC4899"];

// =====================================================================
// THEME (read CSS variables for chart styling)
// =====================================================================
function getTheme() {
  return document.documentElement.getAttribute("data-theme") || "dark";
}
function getThemeColors() {
  const cs = getComputedStyle(document.documentElement);
  return {
    text:     cs.getPropertyValue("--text").trim() || "#FFFFFF",
    muted:    cs.getPropertyValue("--text-muted").trim() || "#94A3B8",
    grid:     cs.getPropertyValue("--chart-grid").trim() || "#003B7A",
    surface:  cs.getPropertyValue("--surface").trim() || "#002659",
    accent:   cs.getPropertyValue("--accent").trim() || "#FFC72C",
  };
}

// =====================================================================
// 1) DATA GENERATOR (Geometric Brownian Motion, seeded)
// =====================================================================
function mulberry32(seed) {
  return function() {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = seed;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(42);
function randn() {
  const u = 1 - rng(), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const ASSETS_CFG = {
  "PETR4":        {asset_class: "Equities",     price: 35.00,    vol: 0.025, drift:  0.00030},
  "VALE3":        {asset_class: "Equities",     price: 70.00,    vol: 0.023, drift:  0.00020},
  "ITUB4":        {asset_class: "Equities",     price: 32.00,    vol: 0.018, drift:  0.00040},
  "MGLU3":        {asset_class: "Equities",     price: 8.00,     vol: 0.035, drift: -0.00020},
  "CDB_PRE":      {asset_class: "Fixed Income", price: 1000.00,  vol: 0.002, drift:  0.00040},
  "TESOURO_IPCA": {asset_class: "Fixed Income", price: 3000.00,  vol: 0.004, drift:  0.00035},
  "BTC":          {asset_class: "Crypto",       price: 60000.00, vol: 0.040, drift:  0.00060},
  "ETH":          {asset_class: "Crypto",       price: 3000.00,  vol: 0.045, drift:  0.00030},
};

function businessDays(from, to) {
  const dates = [];
  const start = new Date(from), end = new Date(to);
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const dow = d.getDay();
    if (dow !== 0 && dow !== 6) dates.push(new Date(d));
  }
  return dates;
}

function generateData() {
  const dates = businessDays("2024-01-01", "2026-05-13");
  const rows = [];
  for (const [asset, cfg] of Object.entries(ASSETS_CFG)) {
    let cum = 0;
    for (let i = 0; i < dates.length; i++) {
      const ret = cfg.drift + cfg.vol * randn();
      cum += ret;
      const price = cfg.price * Math.exp(cum);
      rows.push({
        date: dates[i],
        asset: asset,
        asset_class: cfg.asset_class,
        price: +price.toFixed(2),
        return: +ret.toFixed(5),
      });
    }
  }
  return rows;
}

const DATA       = generateData();
const CLASSES    = [...new Set(DATA.map(d => d.asset_class))].sort();
const ASSETS     = [...new Set(DATA.map(d => d.asset))].sort();
const DATE_MIN   = DATA.reduce((a, d) => d.date < a ? d.date : a, DATA[0].date);
const DATE_MAX   = DATA.reduce((a, d) => d.date > a ? d.date : a, DATA[0].date);

// =====================================================================
// 2) FILTER STATE
// =====================================================================
const state = {
  classes: new Set(CLASSES),
  assets:  new Set(ASSETS),
  dateMin: DATE_MIN,
  dateMax: DATE_MAX,
};
function filter() {
  return DATA.filter(d =>
    state.classes.has(d.asset_class) &&
    state.assets.has(d.asset) &&
    d.date >= state.dateMin &&
    d.date <= state.dateMax
  );
}

// =====================================================================
// 3) STATISTICS
// =====================================================================
const Stats = {
  mean(a) { return a.reduce((s, x) => s + x, 0) / a.length; },
  variance(a, m) {
    m = m === undefined ? this.mean(a) : m;
    return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1);
  },
  std(a) { return Math.sqrt(this.variance(a)); },
  normalCDF(x) {
    const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741;
    const a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
    const sign = x < 0 ? -1 : 1;
    x = Math.abs(x) / Math.sqrt(2);
    const t = 1.0 / (1.0 + p * x);
    const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
    return 0.5 * (1.0 + sign * y);
  },
  welchT(a, b) {
    const ma = this.mean(a), mb = this.mean(b);
    const va = this.variance(a, ma), vb = this.variance(b, mb);
    const na = a.length, nb = b.length;
    const t = (ma - mb) / Math.sqrt(va / na + vb / nb);
    const df = (va / na + vb / nb) ** 2 /
               ((va / na) ** 2 / (na - 1) + (vb / nb) ** 2 / (nb - 1));
    const p = 2 * (1 - this.normalCDF(Math.abs(t)));
    return { t, df, p, ma, mb, na, nb };
  },
  pearson(a, b) {
    const n = a.length;
    const ma = this.mean(a), mb = this.mean(b);
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da  += (a[i] - ma) ** 2;
      db  += (b[i] - mb) ** 2;
    }
    return num / Math.sqrt(da * db);
  },
  linregress(x, y) {
    const n = x.length;
    const mx = this.mean(x), my = this.mean(y);
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      num += (x[i] - mx) * (y[i] - my);
      den += (x[i] - mx) ** 2;
    }
    const slope = num / den;
    const intercept = my - slope * mx;
    const r = this.pearson(x, y);
    const yPred = x.map(xi => slope * xi + intercept);
    const residuals = y.map((yi, i) => yi - yPred[i]);
    const se_res = Math.sqrt(residuals.reduce((s, e) => s + e * e, 0) / (n - 2));
    const se_slope = se_res / Math.sqrt(den);
    const tStat = slope / se_slope;
    const p = 2 * (1 - this.normalCDF(Math.abs(tStat)));
    return { slope, intercept, r, p };
  },
  confInt95(a) {
    const m = this.mean(a), s = this.std(a), n = a.length;
    const se = s / Math.sqrt(n);
    const z = 1.96;
    return { mean: m, lo: m - z * se, hi: m + z * se, n };
  },
};

// =====================================================================
// 4) UI: MULTI-SELECT
// =====================================================================
function buildMultiSelect(containerId, options, getStateSet) {
  const c = document.getElementById(containerId);
  c.innerHTML = "";
  options.forEach(op => {
    const l = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = getStateSet().has(op);
    cb.addEventListener("change", () => {
      if (cb.checked) getStateSet().add(op);
      else getStateSet().delete(op);
      refreshAll();
    });
    l.appendChild(cb);
    l.appendChild(document.createTextNode(" " + op));
    c.appendChild(l);
  });
}
function fmtDateInput(d) {
  return d.toISOString().slice(0, 10);
}
function setupFilters() {
  buildMultiSelect("filter-classe", CLASSES, () => state.classes);
  buildMultiSelect("filter-ativo",  ASSETS,  () => state.assets);
  const inpIni = document.getElementById("filter-data-ini");
  const inpFim = document.getElementById("filter-data-fim");
  inpIni.value = fmtDateInput(DATE_MIN);
  inpFim.value = fmtDateInput(DATE_MAX);
  inpIni.min = inpFim.min = fmtDateInput(DATE_MIN);
  inpIni.max = inpFim.max = fmtDateInput(DATE_MAX);
  inpIni.addEventListener("change", () => {
    state.dateMin = new Date(inpIni.value);
    refreshAll();
  });
  inpFim.addEventListener("change", () => {
    state.dateMax = new Date(inpFim.value);
    refreshAll();
  });
}

// =====================================================================
// 5) UI: TABS
// =====================================================================
function setupTabs() {
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById("panel-" + btn.dataset.tab).classList.add("active");
    });
  });
}

// =====================================================================
// 6) UI: THEME TOGGLE
// =====================================================================
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const icon  = document.getElementById("theme-icon");
  const label = document.getElementById("theme-label");
  if (theme === "dark") {
    icon.textContent = "☀";       // sun
    label.textContent = "Light mode";
  } else {
    icon.textContent = "☾";       // moon
    label.textContent = "Dark mode";
  }
  try { localStorage.setItem("plaid_theme", theme); } catch (e) {}
}
function setupThemeToggle() {
  let initial = "dark";
  try { initial = localStorage.getItem("plaid_theme") || "dark"; } catch (e) {}
  applyTheme(initial);
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const next = getTheme() === "dark" ? "light" : "dark";
    applyTheme(next);
    refreshAll();
  });
}

// =====================================================================
// 7) RENDER FUNCTIONS
// =====================================================================
let chartSerie, chartHist, chartReg;

function renderKPIs(df) {
  const el = document.getElementById("kpis");
  if (df.length === 0) { el.innerHTML = "<div class='kpi'>No data</div>"; return; }
  const r = df.map(d => d.return);
  const meanDailyReturn = Stats.mean(r) * 100;
  const annualVol       = Stats.std(r) * Math.sqrt(252) * 100;
  const sharpe          = (Stats.mean(r) / Stats.std(r)) * Math.sqrt(252);
  const groups = {};
  df.forEach(d => { (groups[d.asset] = groups[d.asset] || []).push(d.return); });
  const totalReturns = Object.values(groups).map(a => Math.exp(a.reduce((s, x) => s + x, 0)) - 1);
  const meanTotalReturn = Stats.mean(totalReturns) * 100;

  el.innerHTML = `
    <div class="kpi ${meanDailyReturn >= 0 ? 'green' : 'red'}">
      <div class="label">Mean Daily Return</div>
      <div class="value">${meanDailyReturn.toFixed(3)}%</div>
    </div>
    <div class="kpi gold">
      <div class="label">Annualized Volatility</div>
      <div class="value">${annualVol.toFixed(2)}%</div>
    </div>
    <div class="kpi ${sharpe >= 0 ? 'gold' : 'red'}">
      <div class="label">Sharpe Ratio</div>
      <div class="value">${sharpe.toFixed(2)}</div>
    </div>
    <div class="kpi ${meanTotalReturn >= 0 ? 'green' : 'red'}">
      <div class="label">Mean Total Return</div>
      <div class="value">${meanTotalReturn.toFixed(2)}%</div>
    </div>
  `;
}

function renderTimeSeries(df) {
  const canvas = document.getElementById("chart-serie");
  if (chartSerie) chartSerie.destroy();
  if (df.length === 0) return;
  const T = getThemeColors();

  const assets = [...new Set(df.map(d => d.asset))].sort();
  const datasets = assets.map((asset, i) => {
    const rows = df.filter(d => d.asset === asset).sort((a, b) => a.date - b.date);
    if (rows.length === 0) return null;
    const base = rows[0].price;
    return {
      label: asset,
      data: rows.map(d => ({ x: d.date, y: (d.price / base) * 100 })),
      borderColor: SERIES_COLORS[i % SERIES_COLORS.length],
      backgroundColor: SERIES_COLORS[i % SERIES_COLORS.length] + "20",
      borderWidth: 2, pointRadius: 0, tension: 0.1,
    };
  }).filter(Boolean);

  chartSerie = new Chart(canvas, {
    type: "line",
    data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: "nearest", axis: "x", intersect: false },
      plugins: {
        legend: { labels: { color: T.text } },
        tooltip: { mode: "index", intersect: false },
      },
      scales: {
        x: {
          type: "time", time: { unit: "month" },
          ticks: { color: T.muted },
          grid: { color: T.grid },
        },
        y: {
          title: { display: true, text: "Price (base 100)", color: T.muted },
          ticks: { color: T.muted },
          grid: { color: T.grid },
        },
      },
    },
  });
}

function renderHistogram(df) {
  const canvas = document.getElementById("chart-hist");
  if (chartHist) chartHist.destroy();
  if (df.length === 0) return;
  const T = getThemeColors();

  const classes = [...new Set(df.map(d => d.asset_class))].sort();
  const BINS = 40;
  const all = df.map(d => d.return);
  const min = Math.min(...all), max = Math.max(...all);
  const width = (max - min) / BINS;
  const labels = Array.from({length: BINS}, (_, i) => (min + (i + 0.5) * width).toFixed(3));

  const datasets = classes.map((classe, i) => {
    const values = df.filter(d => d.asset_class === classe).map(d => d.return);
    const counts = new Array(BINS).fill(0);
    values.forEach(v => {
      let bin = Math.floor((v - min) / width);
      if (bin >= BINS) bin = BINS - 1;
      if (bin < 0) bin = 0;
      counts[bin]++;
    });
    return {
      label: classe,
      data: counts,
      backgroundColor: SERIES_COLORS[i % SERIES_COLORS.length] + "AA",
      borderColor: SERIES_COLORS[i % SERIES_COLORS.length],
      borderWidth: 1,
    };
  });

  chartHist = new Chart(canvas, {
    type: "bar",
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: T.text } } },
      scales: {
        x: {
          ticks: { color: T.muted, maxTicksLimit: 10 },
          grid:  { color: T.grid },
          title: { display: true, text: "Daily return", color: T.muted },
        },
        y: {
          ticks: { color: T.muted },
          grid:  { color: T.grid },
          title: { display: true, text: "Frequency", color: T.muted },
        },
      },
    },
  });
}

function renderDescriptiveTable(df) {
  const el = document.getElementById("table-descritiva");
  if (df.length === 0) { el.innerHTML = "<p>No data</p>"; return; }
  const assets = [...new Set(df.map(d => d.asset))].sort();
  const rows = assets.map(a => {
    const r = df.filter(d => d.asset === a).map(d => d.return);
    return {
      asset: a, n: r.length,
      mean: Stats.mean(r), std: Stats.std(r),
      min: Math.min(...r), max: Math.max(...r),
    };
  });
  el.innerHTML = `
    <table class="stat-table">
      <thead><tr>
        <th>Asset</th><th>N</th><th>Mean</th><th>StdDev</th><th>Min</th><th>Max</th>
      </tr></thead>
      <tbody>
        ${rows.map(l => `
          <tr>
            <td>${l.asset}</td>
            <td>${l.n}</td>
            <td>${l.mean.toFixed(5)}</td>
            <td>${l.std.toFixed(5)}</td>
            <td>${l.min.toFixed(5)}</td>
            <td>${l.max.toFixed(5)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderTTest(df) {
  const el = document.getElementById("ttest-result");
  const classes = [...new Set(df.map(d => d.asset_class))].sort();
  if (classes.length < 2) {
    el.innerHTML = "<p>Select at least 2 asset classes for the t-test.</p>";
    return;
  }
  const g = classes.slice(0, 2);
  const a = df.filter(d => d.asset_class === g[0]).map(d => d.return);
  const b = df.filter(d => d.asset_class === g[1]).map(d => d.return);
  if (a.length < 2 || b.length < 2) {
    el.innerHTML = "<p>Insufficient sample in one class.</p>";
    return;
  }
  const r = Stats.welchT(a, b);
  const reject = r.p < 0.05;
  const cls = reject ? "reject" : "fail";
  const txt = reject ? "REJECT H0 (significant difference)" : "Do NOT reject H0";
  el.innerHTML = `
    <p><b>H0:</b> mean returns of <b>${g[0]}</b> and <b>${g[1]}</b> are equal</p>
    <p><b>H1:</b> means are different (alpha = 0.05)</p>
    <table class="stat-table">
      <tr><th>Metric</th><th>Value</th></tr>
      <tr><td>n ${g[0]}</td><td>${r.na}</td></tr>
      <tr><td>n ${g[1]}</td><td>${r.nb}</td></tr>
      <tr><td>Mean ${g[0]}</td><td>${r.ma.toFixed(5)}</td></tr>
      <tr><td>Mean ${g[1]}</td><td>${r.mb.toFixed(5)}</td></tr>
      <tr><td>t-statistic</td><td>${r.t.toFixed(4)}</td></tr>
      <tr><td>Degrees of freedom</td><td>${r.df.toFixed(1)}</td></tr>
      <tr><td>p-value</td><td><b>${r.p.toFixed(5)}</b></td></tr>
    </table>
    <div class="verdict ${cls}">${txt}</div>
  `;
}

function corrColor(v) {
  // value in [-1, 1], map to red (-1) -> neutral (0) -> green (+1)
  if (v >= 0) {
    const t = v;
    const r = Math.round(0x55 + (0x22 - 0x55) * t);
    const g = Math.round(0x55 + (0xC5 - 0x55) * t);
    const b = Math.round(0x55 + (0x5E - 0x55) * t);
    return `rgb(${r}, ${g}, ${b})`;
  } else {
    const t = -v;
    const r = Math.round(0x55 + (0xEF - 0x55) * t);
    const g = Math.round(0x55 + (0x44 - 0x55) * t);
    const b = Math.round(0x55 + (0x44 - 0x55) * t);
    return `rgb(${r}, ${g}, ${b})`;
  }
}

function renderHeatmap(df) {
  const el = document.getElementById("corr-heatmap");
  const assets = [...new Set(df.map(d => d.asset))].sort();
  if (assets.length < 2) {
    el.innerHTML = "<p>Select at least 2 assets.</p>";
    return;
  }
  const byDate = {};
  df.forEach(d => {
    const k = d.date.toISOString();
    byDate[k] = byDate[k] || {};
    byDate[k][d.asset] = d.return;
  });
  const series = {};
  assets.forEach(a => series[a] = []);
  Object.keys(byDate).sort().forEach(k => {
    const row = byDate[k];
    if (assets.every(a => row[a] !== undefined)) {
      assets.forEach(a => series[a].push(row[a]));
    }
  });

  let html = `<div class="heatmap" style="grid-template-columns: 80px repeat(${assets.length}, 1fr);">`;
  html += `<div class="heatmap-axis"></div>`;
  assets.forEach(a => html += `<div class="heatmap-axis">${a}</div>`);
  assets.forEach(ay => {
    html += `<div class="heatmap-axis" style="text-align:right; padding-right:8px;">${ay}</div>`;
    assets.forEach(ax => {
      const c = Stats.pearson(series[ay], series[ax]);
      html += `<div class="heatmap-cell" style="background-color:${corrColor(c)}">${c.toFixed(2)}</div>`;
    });
  });
  html += `</div>`;
  el.innerHTML = html;
}

function renderCI(df) {
  const el = document.getElementById("ic-table");
  if (df.length === 0) { el.innerHTML = "<p>No data</p>"; return; }
  const assets = [...new Set(df.map(d => d.asset))].sort();
  const rows = assets.map(a => {
    const r = df.filter(d => d.asset === a).map(d => d.return);
    const ci = Stats.confInt95(r);
    return { ...ci, asset: a, sig: (ci.lo > 0 || ci.hi < 0) };
  });
  el.innerHTML = `
    <table class="stat-table">
      <thead><tr>
        <th>Asset</th><th>N</th><th>Mean</th>
        <th>95% CI Lower</th><th>95% CI Upper</th><th>Significant</th>
      </tr></thead>
      <tbody>
        ${rows.map(l => `
          <tr>
            <td>${l.asset}</td>
            <td>${l.n}</td>
            <td>${l.mean.toFixed(6)}</td>
            <td>${l.lo.toFixed(6)}</td>
            <td>${l.hi.toFixed(6)}</td>
            <td style="color: ${l.sig ? BRAND.green : 'var(--text-muted)'}; font-weight:700;">
              ${l.sig ? 'Yes' : 'No'}
            </td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderRegression(df) {
  const canvas = document.getElementById("chart-reg");
  const statsEl = document.getElementById("reg-stats");
  if (chartReg) chartReg.destroy();
  const T = getThemeColors();
  const assets = [...new Set(df.map(d => d.asset))].sort();
  if (assets.length < 2) {
    statsEl.innerHTML = "<p>Select at least 2 assets.</p>";
    return;
  }
  const xa = assets[0], ya = assets[1];
  const xMap = {}, yMap = {};
  df.forEach(d => {
    if (d.asset === xa) xMap[d.date.toISOString()] = d.return;
    if (d.asset === ya) yMap[d.date.toISOString()] = d.return;
  });
  const xs = [], ys = [];
  Object.keys(xMap).forEach(k => {
    if (yMap[k] !== undefined) { xs.push(xMap[k]); ys.push(yMap[k]); }
  });
  if (xs.length < 3) {
    statsEl.innerHTML = "<p>Not enough overlapping observations.</p>";
    return;
  }
  const reg = Stats.linregress(xs, ys);
  const points = xs.map((x, i) => ({ x, y: ys[i] }));
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const linePts = [
    { x: xMin, y: reg.slope * xMin + reg.intercept },
    { x: xMax, y: reg.slope * xMax + reg.intercept },
  ];
  chartReg = new Chart(canvas, {
    data: {
      datasets: [
        {
          type: "scatter",
          label: `${ya} vs ${xa}`,
          data: points,
          backgroundColor: BRAND.blue + "80",
          pointRadius: 3,
        },
        {
          type: "line",
          label: "Regression line",
          data: linePts,
          borderColor: BRAND.gold,
          borderWidth: 3, pointRadius: 0, fill: false,
        },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: T.text } } },
      scales: {
        x: {
          title: { display: true, text: `Return ${xa}`, color: T.muted },
          ticks: { color: T.muted },
          grid:  { color: T.grid },
        },
        y: {
          title: { display: true, text: `Return ${ya}`, color: T.muted },
          ticks: { color: T.muted },
          grid:  { color: T.grid },
        },
      },
    },
  });
  statsEl.innerHTML = `
    <table class="stat-table" style="max-width: 420px;">
      <tr><th>Parameter</th><th>Value</th></tr>
      <tr><td>beta (slope)</td><td>${reg.slope.toFixed(4)}</td></tr>
      <tr><td>alpha (intercept)</td><td>${reg.intercept.toFixed(6)}</td></tr>
      <tr><td>R</td><td>${reg.r.toFixed(4)}</td></tr>
      <tr><td>R squared</td><td>${(reg.r ** 2).toFixed(4)}</td></tr>
      <tr><td>p-value</td><td>${reg.p.toFixed(5)}</td></tr>
    </table>
  `;
}

// =====================================================================
// 8) MASTER REFRESH
// =====================================================================
function refreshAll() {
  const df = filter();
  renderKPIs(df);
  renderTimeSeries(df);
  renderHistogram(df);
  renderDescriptiveTable(df);
  renderTTest(df);
  renderHeatmap(df);
  renderCI(df);
  renderRegression(df);
}

// =====================================================================
// 9) BOOT
// =====================================================================
document.addEventListener("DOMContentLoaded", () => {
  setupThemeToggle();
  setupFilters();
  setupTabs();
  refreshAll();
});