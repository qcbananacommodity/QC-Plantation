/* =====================================================
   dashboard.js
   Halaman Dashboard: Girth, Sucker, Propping, Calibration, Recovery A, Box Weight.
   - Propping: grafik Terproping (weekly PG) + Minimum & Average (5 week terakhir)
   - Sucker: tabel rekap kebersihan & jumlah sucker per lokasi (dari agronomi_data)
   - Girth: dihapus dulu
   ===================================================== */
(() => {
  "use strict";

  /* ---------- KONFIGURASI ---------- */
  const PROPPING_TABLE = "propping_data";
  const PG_LIST = ["PG1", "PG2", "PG3", "PG4"];
  const STD = 95;
  const WEEKS = 5;
  const SERIES_COLORS = [
    "#156082", "#E97132", "#196B24", "#0F9ED5", "#A02B93", "#4EA72E",
    "#0B3A53", "#9C4A12", "#0E3B15", "#0A6C8C", "#5E1B56"
  ];

  /* ---------- UTIL ---------- */
  const $ = (id) => document.getElementById(id);
  const pad2 = (n) => String(n).padStart(2, "0");
  const charts = {};

  function getClient() {
    return typeof qcSupabase !== "undefined" && qcSupabase ? qcSupabase : null;
  }

  const avg = (list) => {
    const v = list.filter(Number.isFinite);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };

  /* Kolom WK mis. "126" = minggu 1 tahun '26 ("5225" = minggu 52 tahun '25), juga "1'26" */
  function parseWeek(wk) {
    const s = String(wk ?? "").trim();
    if (!s) return null;
    let week, yy;
    const apo = s.match(/^(\d+)\D+(\d{2,4})$/);
    if (apo) { week = +apo[1]; yy = +apo[2] % 100; }
    else {
      const d = s.replace(/\D/g, "");
      if (!d) return null;
      if (d.length >= 3) { week = +d.slice(0, -2); yy = +d.slice(-2); }
      else { week = +d; yy = 0; }
    }
    return { key: yy * 1000 + week, label: yy ? `W${week}'${pad2(yy)}` : `W${week}` };
  }

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
  const MONTH_NAMES = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

  /* Kolom Bulan mis. "Jan'26" -> urut berdasarkan tahun + bulan */
  function parseMonth(r) {
    const m = MONTHS[String(r.bulan || "").slice(0, 3).toLowerCase()];
    if (!m) return null;
    const y = String(r.bulan).match(/['’]\s*(\d{2})\b/);
    const year = y ? 2000 + +y[1] : r.tahun;
    if (!year) return null;
    return { key: year * 100 + m, label: `${MONTH_NAMES[m]}'${String(year).slice(-2)}` };
  }

  function lastPeriods(rows, field, n) {
    const map = new Map();
    rows.forEach((r) => { const p = r[field]; if (p) map.set(p.key, p.label); });
    return [...map.entries()].sort((a, b) => a[0] - b[0]).slice(-n).map(([key, label]) => ({ key, label }));
  }

  function drawChart(id, config) {
    if (charts[id]) { try { charts[id].destroy(); } catch (e) { /* abaikan */ } delete charts[id]; }
    const canvas = $(id);
    if (!canvas || typeof Chart === "undefined") return;
    charts[id] = new Chart(canvas, config);
  }

  const pctTicks = { callback: (v) => v + "%" };
  const pctTooltip = {
    callbacks: {
      label: (ctx) => {
        const v = ctx.parsed?.y ?? ctx.raw;
        return v == null ? `${ctx.dataset.label}: -` : `${ctx.dataset.label}: ${Number(v).toFixed(1)}%`;
      }
    }
  };

  /* Angka di titik garis Average (di atas) dan Minimum (di bawah) */
  const minAvgLabels = {
    id: "dashMinAvgLabels",
    afterDatasetsDraw(chart) {
      const ctx = chart.ctx, area = chart.chartArea;
      ctx.save();
      ctx.font = "600 11px sans-serif";
      ctx.textAlign = "center";
      chart.data.datasets.forEach((ds, i) => {
        if (!chart.isDatasetVisible(i)) return;
        chart.getDatasetMeta(i).data.forEach((pt, idx) => {
          const v = ds.data[idx];
          if (v == null || isNaN(v)) return;
          const { x, y } = pt.getProps(["x", "y"], true);
          let below = ds.label === "Minimum";
          if (below && y > area.bottom - 18) below = false;
          ctx.fillStyle = ds.borderColor;
          ctx.textBaseline = below ? "top" : "bottom";
          ctx.fillText(`${Number(v).toFixed(1).replace(".", ",")}%`, x, below ? y + 8 : y - 8);
        });
      });
      ctx.restore();
    }
  };

  /* ---------- PROPPING ---------- */
  async function loadPropping(sb) {
    const all = [];
    const step = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await sb.from(PROPPING_TABLE).select("pg,wilayah,bulan,tahun,wk,terproping")
        .order("id", { ascending: true }).range(from, from + step - 1);
      if (error) throw error;
      all.push(...data);
      if (data.length < step) break;
      from += step;
    }
    return all.map((r) => ({ ...r, _w: parseWeek(r.wk), _m: parseMonth(r) }));
  }

  /* Grafik 1: batang menyatu per PG / Wilayah + garis ALL PG + garis Std 95% */
  function drawTerproping(canvasId, rows, field, groupKey, periods) {
    const names = [...new Set(rows.map((r) => r[groupKey]).filter(Boolean))]
      .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    const val = (list, p) => avg(list.filter((r) => r[field]?.key === p.key).map((r) => r.terproping));

    const datasets = [
      { type: "line", label: "ALL PG", data: periods.map((p) => val(rows, p)),
        borderColor: "#FFC000", backgroundColor: "#FFC000", borderWidth: 3, pointRadius: 4,
        pointHoverRadius: 6, tension: 0.3, fill: false, order: 0 },
      ...names.map((n, i) => ({
        type: "bar", label: n,
        data: periods.map((p) => val(rows.filter((r) => r[groupKey] === n), p)),
        backgroundColor: SERIES_COLORS[i % SERIES_COLORS.length],
        borderWidth: 0, barPercentage: 1.0, categoryPercentage: 0.85, order: 2
      })),
      { type: "line", label: "Std", data: periods.map(() => STD),
        borderColor: "#2e6b0f", backgroundColor: "#2e6b0f", borderWidth: 2,
        pointRadius: 0, pointHoverRadius: 0, fill: false, order: 1 }
    ];

    drawChart(canvasId, {
      type: "bar",
      data: { labels: periods.map((p) => p.label), datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        scales: {
          y: { min: 40, max: 100, ticks: { stepSize: 20, callback: (v) => v + "%" } },
          x: { grid: { display: false } }
        },
        plugins: {
          legend: { position: "bottom", labels: { usePointStyle: false, boxWidth: 30, boxHeight: 8 } },
          tooltip: pctTooltip
        }
      }
    });
  }

  /* Grafik 2: Minimum & Average per PG */
  function drawMinAvg(rows, periods) {
    PG_LIST.forEach((pg) => {
      const sub = rows.filter((r) => r.pg === pg);
      const at = (p) => sub.filter((r) => r._w?.key === p.key).map((r) => r.terproping).filter(Number.isFinite);

      drawChart(`dashMinAvg${pg}`, {
        type: "line",
        plugins: [minAvgLabels],
        data: {
          labels: periods.map((p) => p.label),
          datasets: [
            { label: "Average", data: periods.map((p) => avg(at(p))), borderColor: "#247447",
              backgroundColor: "#247447", borderWidth: 3, tension: 0.25, fill: false, pointRadius: 4 },
            { label: "Minimum", data: periods.map((p) => { const v = at(p); return v.length ? Math.min(...v) : null; }),
              borderColor: "#e53935", backgroundColor: "#e53935", borderWidth: 3, tension: 0.25, fill: false, pointRadius: 4 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          layout: { padding: { top: 24, right: 12 } },
          interaction: { mode: "index", intersect: false },
          scales: {
            y: { min: 0, max: 120, ticks: pctTicks, title: { display: true, text: "Terproping (%)" } },
            x: { title: { display: true, text: "Week" } }
          },
          plugins: { legend: { display: true, position: "top" }, tooltip: pctTooltip }
        }
      });
    });
  }

  async function initPropping() {
    const sb = getClient();
    if (!sb) { console.error("dashboard.js: client Supabase (qcSupabase) tidak ditemukan"); return; }

    try {
      const rows = await loadPropping(sb);
      const hasData = rows.length > 0;

      $("dashProppingEmpty").classList.toggle("hidden", hasData);
      $("dashProppingMain").classList.toggle("hidden", !hasData);
      if (!hasData) return;

      const cards = [
        { canvas: "dashPGMonthly", group: "pg", field: "_m" },
        { canvas: "dashPGWeekly", group: "pg", field: "_w" },
        { canvas: "dashWilayahMonthly", group: "wilayah", field: "_m" },
        { canvas: "dashWilayahWeekly", group: "wilayah", field: "_w" }
      ];
      cards.forEach((c) => drawTerproping(c.canvas, rows, c.field, c.group, lastPeriods(rows, c.field, WEEKS)));
      drawMinAvg(rows, lastPeriods(rows, "_w", WEEKS));
    } catch (err) {
      console.error(err);
      const box = $("dashProppingEmpty");
      box.textContent = "Gagal memuat data propping: " + (err.message || err);
      box.classList.remove("hidden");
      $("dashProppingMain").classList.add("hidden");
    }
  }

  /* ---------- ANALISIS QUARTAL AGRONOMI (Down Grade / Under Standard / Standard / Satisfactory) ---------- */
  const QUARTAL_AGES = [
    { key: "2PSFC", status: "PSFC", umur: 2, col: "c2psfc", range: ["≤ 13 cm", "13–18,9 cm", "19–20,9 cm", "≥ 21 cm"] },
    { key: "4PSFC", status: "PSFC", umur: 4, col: "c4psfc", range: ["< 36 cm", "36–42,9 cm", "43–45,9 cm", "> 46 cm"] },
    { key: "4PSSC", status: "PSSC", umur: 4, col: "c4pssc", range: ["< 28 cm", "28–33 cm", "34–36 cm", "> 36 cm"] },
    { key: "3PSSC", status: "PSSC", umur: 3, col: "c3pssc", range: ["< 21 cm", "21–24 cm", "25–27 cm", "> 27 cm"] }
  ];
  const QUARTAL_METRICS = [
    { key: "down", title: "Down Grade" }, { key: "under", title: "Under Standard" },
    { key: "standar", title: "Standard" }, { key: "satisfactory", title: "Satisfactory" }
  ];
  const QUARTAL_COLS = QUARTAL_AGES.flatMap((a) => QUARTAL_METRICS.map((m) => `${a.col}_${m.key}`)).join(",");
  const QUARTALS = ["Q1", "Q2", "Q3", "Q4"];
  const QUARTAL_LAST_MONTH = { Q1: 3, Q2: 6, Q3: 9, Q4: 12 };   // Q1 Jan-Mar, Q2 Apr-Jun, Q3 Jul-Sep, Q4 Okt-Des
  const QUARTAL_COLORS = ["rgba(23,107,135,0.65)", "rgba(237,113,53,0.65)", "rgba(23,107,44,0.65)", "rgba(21,155,211,0.65)"];
  let quartalIds = [];

  const quartalOf = (bulan) => {
    const m = MONTHS[String(bulan || "").toLowerCase().match(/^[a-z]+/)?.[0]];
    return m ? QUARTALS.find((q) => m <= QUARTAL_LAST_MONTH[q]) : null;
  };

  const quartalLabels = {
    id: "dashQuartalLabels",
    afterDatasetsDraw(chart) {
      const ctx = chart.ctx, narrow = chart.width < 520;
      ctx.save();
      ctx.font = `700 ${narrow ? 9 : 10}px sans-serif`; ctx.fillStyle = "#222";
      chart.data.datasets.forEach((ds, i) => {
        if (!chart.isDatasetVisible(i)) return;
        chart.getDatasetMeta(i).data.forEach((bar, j) => {
          const v = ds.data[j];
          if (v == null) return;
          const t = v.toFixed(1).replace(".", ",") + "%";
          if (narrow) { ctx.save(); ctx.translate(bar.x, bar.y - 4); ctx.rotate(-Math.PI / 2); ctx.textAlign = "left"; ctx.fillText(t, 0, 3); ctx.restore(); }
          else { ctx.textAlign = "center"; ctx.fillText(t, bar.x, bar.y - 5); }
        });
      });
      ctx.restore();
    }
  };

  function renderQuartal() {
    const grid = $("dashQuartalGrid"), sel = $("dashQuartalAge");
    if (!grid || !sel) return;
    quartalIds.forEach((id) => { if (charts[id]) { try { charts[id].destroy(); } catch (e) { /* abaikan */ } delete charts[id]; } });
    quartalIds = [];
    grid.innerHTML = "";

    const years = [...new Set(quartalRows.map((r) => r.tahun).filter(Boolean))].sort((a, b) => b - a);
    const year = years[0];                                   // selalu tahun terbaru di data
    const age = QUARTAL_AGES.find((a) => a.key === sel.value) || QUARTAL_AGES[0];
    $("dashQuartalInfo").textContent = `Tahun ${year ?? "-"} • ${age.key} • PG1–PG4`;
    if (!year) { grid.innerHTML = '<div class="empty-box" style="grid-column:1/-1">Belum ada data Agronomi.</div>'; return; }

    const rows = quartalRows.filter((r) => r.tahun === year && r.status && r.status.toUpperCase() === age.status && r.umur === age.umur);
    const narrow = window.innerWidth < 600;

    QUARTAL_METRICS.forEach((metric, mi) => {
      const col = `${age.col}_${metric.key}`;
      const datasets = PG_LIST.map((pg, i) => ({
        label: pg, backgroundColor: QUARTAL_COLORS[i],
        data: QUARTALS.map((q) => {
          const v = rows.filter((r) => r.pg === pg && quartalOf(r.bulan) === q && r[col] != null).map((r) => +r[col]);
          const a = avg(v);
          return a == null ? null : Math.round(a * 100) / 100;      // 0 tetap dihitung, kosong diabaikan
        })
      }));
      if (!datasets.some((d) => d.data.some((v) => v != null))) return;

      const id = `dashQ_${age.key}_${metric.key}`;
      const card = document.createElement("div");
      card.className = "chart-card";
      card.innerHTML = `<h3>${metric.title} — ${age.key} <small style="font-weight:600;color:var(--muted)">(${age.range[mi]})</small></h3>
        <div class="chart-box"><canvas id="${id}"></canvas></div>`;
      grid.appendChild(card);
      quartalIds.push(id);

      drawChart(id, {
        type: "bar",
        data: { labels: QUARTALS, datasets },
        plugins: [quartalLabels],
        options: {
          responsive: true, maintainAspectRatio: false,
          layout: { padding: { top: narrow ? 44 : 20 } },
          interaction: { mode: "index", intersect: false },
          scales: { y: { beginAtZero: true, min: 0, max: 100, ticks: { stepSize: 20, callback: (v) => v + "%" } } },
          plugins: {
            legend: { position: "bottom" },
            tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? "-" : String(c.raw).replace(".", ",") + "%"}` } }
          }
        }
      });
    });
    if (!grid.children.length) grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1">Belum ada data ${age.key} untuk tahun ${year}.</div>`;
  }

  /* ---------- REKAP SUCKER PER LOKASI (dari tabel agronomi_data) ---------- */
  const SUCKER_TABLE = "agronomi_data";
  const SUC_GREEN = 80, SUC_YELLOW = 50;      // batas warna kebersihan (%)
  const sucState = { rows: [], week: null, pg: "all" };
  let quartalRows = [];

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const weekKey = (w) => { const m = String(w || "").match(/^(\d+)\D+(\d{2})$/); return m ? +m[2] * 100 + +m[1] : 0; };
  const fmtP = (v) => (Math.round(v * 10) / 10).toString().replace(".", ",") + "%";

  function sucColor(v) {
    if (v == null) return "";
    if (v >= SUC_GREEN) return "background:#2e9e5b;color:#fff";
    if (v >= SUC_YELLOW) return "background:#ffe14d;color:#3d3300";
    return "background:#e53935;color:#fff";
  }

  async function loadSucker(sb) {
    const all = [];
    const step = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await sb.from(SUCKER_TABLE)
        .select("pg,lokasi,status,umur,week,tahun,bulan,kebersihan_sucker_pruning,jumlah_sucker,calon_anakan," + QUARTAL_COLS)
        .order("id", { ascending: true }).range(from, from + step - 1);
      if (error) throw error;
      all.push(...data);
      if (data.length < step) break;
      from += step;
    }
    quartalRows = all;
    sucState.rows = all.filter((r) => r.umur != null && r.lokasi && r.week);
  }

  function renderSucker() {
    const head = $("dashSuckerHead"), body = $("dashSuckerBody"), selW = $("dashSuckerWeek");
    if (!head || !body || !selW) return;

    const base = sucState.rows.filter((r) => sucState.pg === "all" || r.pg === sucState.pg);
    const weeks = [...new Set(base.map((r) => r.week))].sort((a, b) => weekKey(b) - weekKey(a));
    if (sucState.week !== "all" && !weeks.includes(sucState.week)) sucState.week = weeks[0] || null;
    selW.innerHTML = '<option value="all">Semua Week</option>' +
      weeks.map((w) => `<option value="${esc(w)}">Week ${esc(w)}</option>`).join("");
    selW.value = sucState.week ?? "all";

    // lokasi yang diamati pada week terpilih; nilai per umur = riwayat lokasi itu sampai week terpilih (seperti Excel)
    const selKey = sucState.week === "all" ? Infinity : weekKey(sucState.week);
    const listed = new Set(base.filter((r) => sucState.week === "all" || r.week === sucState.week).map((r) => r.pg + "|" + r.lokasi));
    const rows = base.filter((r) => listed.has(r.pg + "|" + r.lokasi) && weekKey(r.week) <= selKey)
      .sort((a, b) => weekKey(a.week) - weekKey(b.week));

    const maxUmur = Math.max(9, ...rows.map((r) => r.umur));
    const umurs = Array.from({ length: maxUmur }, (_, i) => i + 1);

    const locs = new Map();
    rows.forEach((r) => {
      const key = r.pg + "|" + r.lokasi;
      if (!locs.has(key)) locs.set(key, { pg: r.pg, lokasi: r.lokasi, u: {} });
      const item = locs.get(key);
      item.status = r.status;                                   // status terbaru
      const cell = (item.u[r.umur] ||= { k: [], j: [], c: [] });
      if (Number.isFinite(r.kebersihan_sucker_pruning)) cell.k.push(+r.kebersihan_sucker_pruning);
      if (Number.isFinite(r.jumlah_sucker)) cell.j.push(+r.jumlah_sucker);
      if (Number.isFinite(r.calon_anakan)) cell.c.push(+r.calon_anakan);
    });

    const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const cells = (item) =>
      umurs.map((u) => mean(item.u[u]?.k || [])).map((v) => `<td style="${sucColor(v)}">${v == null ? "" : fmtP(v)}</td>`).join("") +
      umurs.map((u) => mean(item.u[u]?.j || [])).map((v) => `<td>${v == null ? "" : v.toFixed(1).replace(".", ",")}</td>`).join("") +
      umurs.map((u) => mean(item.u[u]?.c || [])).map((v) => `<td>${v == null ? "" : v.toFixed(1).replace(".", ",")}</td>`).join("");

    head.innerHTML =
      `<tr><th rowspan="2">Status</th><th rowspan="2">PG</th><th rowspan="2">Lokasi</th>
        <th colspan="${umurs.length}">Rata-rata % Kebersihan Sucker per Umur Tanaman</th>
        <th colspan="${umurs.length}">Rata-rata Jumlah Sucker per Umur Tanaman</th>
        <th colspan="${umurs.length}">Rata-rata Calon Anakan Sucker per Umur Tanaman</th></tr>
       <tr>${[0, 1, 2].map(() => umurs.map((u) => `<th>${u}</th>`).join("")).join("")}</tr>`;

    const list = [...locs.values()].sort((a, b) =>
      a.pg.localeCompare(b.pg) || String(a.lokasi).localeCompare(String(b.lokasi), undefined, { numeric: true }));
    body.innerHTML = list.length
      ? list.map((l) => `<tr><td>${esc(l.status || "-")}</td><td>${esc(l.pg)}</td><td>${esc(l.lokasi)}</td>${cells(l)}</tr>`).join("")
      : `<tr><td class="table-empty" colspan="${3 + umurs.length * 3}">Belum ada data sucker.</td></tr>`;

    // baris header kedua menempel tepat di bawah baris pertama (tanpa celah)
    const h1 = head.rows[0].getBoundingClientRect().height;
    [...head.rows[1].cells].forEach((th) => { th.style.top = Math.max(0, h1 - 1) + "px"; });
    $("dashSuckerCount").textContent = list.length.toLocaleString("id-ID");
  }

  async function initSucker() {
    const sb = getClient();
    if (!sb || !$("dashSuckerBody")) return;
    $("dashQuartalAge")?.addEventListener("change", renderQuartal);
    $("dashSuckerWeek").addEventListener("change", (e) => { sucState.week = e.target.value; renderSucker(); });
    $("dashSuckerPG").addEventListener("change", (e) => { sucState.pg = e.target.value; renderSucker(); });
    try {
      await loadSucker(sb);
      renderSucker();
      renderQuartal();
    } catch (err) {
      console.error(err);
      $("dashSuckerBody").innerHTML =
        `<tr><td class="table-empty">Gagal memuat data sucker: ${esc(err.message || err)}</td></tr>`;
    }
  }

  /* ---------- HERO: TAHUN TERBARU DARI DATA ---------- */
  async function initHero() {
    const sb = getClient();
    let year = new Date().getFullYear();
    if (sb) {
      const latest = async (table) => {
        const { data } = await sb.from(table).select("tahun").not("tahun", "is", null)
          .order("tahun", { ascending: false }).limit(1);
        return data?.[0]?.tahun ?? null;
      };
      try {
        const ys = (await Promise.all([latest("propping_data"), latest("agronomi_data")])).filter(Boolean);
        if (ys.length) year = Math.max(...ys);
      } catch (e) { console.error(e); }
    }
    $("heroYearTitle").textContent = `Data Tahun ${year}`;
    $("heroYearChip").textContent = year;
  }

  /* ---------- DOKUMENTASI FOTO (Storage) ----------
     Agronomi : bucket agronomi-docs, folder agronomi (+ folder lama sucker) - sama dengan halaman Agronomi
     Propping : bucket propping-docs, folder propping - sama dengan halaman Propping */
  let staffMode = false;
  const docBoxes = [];

  function createDocs({ prefix, bucket, folder, label }) {
    const grid = $(prefix + "DocGrid"), btn = $(prefix + "DocUploadBtn"), input = $(prefix + "DocInput");
    if (!grid || !btn || !input) return;

    async function load() {
      const sb = getClient();
      if (!sb) return;
      const { data, error } = await sb.storage.from(bucket).list(folder, {
        limit: 100, sortBy: { column: "created_at", order: "desc" }
      });
      if (error) {
        grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1">Dokumentasi tidak bisa dimuat (${esc(error.message)}).</div>`;
        return;
      }
      const files = (data || []).filter((f) => f.id && /\.(jpe?g|png|webp|gif)$/i.test(f.name));
      if (!files.length) {
        grid.innerHTML = '<div class="empty-box" style="grid-column:1/-1">Belum ada dokumentasi.</div>';
        return;
      }
      grid.innerHTML = files.map((f) => {
        const url = sb.storage.from(bucket).getPublicUrl(`${folder}/${f.name}`).data.publicUrl;
        const date = f.created_at ? new Date(f.created_at).toLocaleDateString("id-ID") : "";
        return `<div class="doc-card">
          <img src="${esc(url)}" alt="Dokumentasi ${label}" loading="lazy" data-zoom="${esc(url)}">
          <div class="doc-card-body">${date ? `<small>${date}</small>` : ""}
            ${staffMode ? `<button class="icon-btn delete-btn" style="margin-top:6px" data-docdel="${esc(f.name)}">🗑 Hapus</button>` : ""}
          </div></div>`;
      }).join("");
    }

    async function upload(files) {
      const sb = getClient(), old = btn.textContent;
      btn.disabled = true;
      try {
        let i = 0;
        for (const f of files) {
          i++;
          btn.textContent = `Upload ${i}/${files.length}...`;
          const safe = f.name.replace(/[^\w.\-]/g, "_");
          const { error } = await sb.storage.from(bucket)
            .upload(`${folder}/${Date.now()}_${i}_${safe}`, f, { contentType: f.type });
          if (error) throw error;
        }
        await load();
      } catch (err) {
        console.error(err);
        alert("Upload foto gagal: " + (err.message || err));
      } finally {
        btn.disabled = false;
        btn.textContent = old;
        input.value = "";
      }
    }

    btn.addEventListener("click", () => input.click());
    input.addEventListener("change", (e) => { if (e.target.files.length) upload([...e.target.files]); });
    grid.addEventListener("click", async (e) => {
      const img = e.target.closest("img[data-zoom]");
      if (img) return window.open(img.dataset.zoom, "_blank");
      const del = e.target.closest("button[data-docdel]");
      if (!del || !confirm("Hapus foto ini?")) return;
      const { error } = await getClient().storage.from(bucket).remove([`${folder}/${del.dataset.docdel}`]);
      if (error) { alert("Gagal menghapus: " + error.message); return; }
      load();
    });
    docBoxes.push({ load });
    load();
  }

  function initDocs() {
    staffMode = typeof isStaff !== "undefined" ? isStaff : false;
    // Pakai galeri yang SAMA dengan halaman Agronomi & Propping (createDocGallery di app.js), supaya foto dan tampilannya persis sama.
    // Kalau createDocGallery tidak ada, jatuh ke galeri bawaan dashboard.
    const gallery = typeof createDocGallery === "function" ? createDocGallery : null;
    if (gallery) {
      gallery({ gridId: "dashAgronomiDocGrid", btnId: "dashAgronomiDocUploadBtn", inputId: "dashAgronomiDocInput",
        bucket: "agronomi-docs", folder: "agronomi", legacyFolders: ["sucker"], label: "Agronomi" });
      gallery({ gridId: "dashProppingDocGrid", btnId: "dashProppingDocUploadBtn", inputId: "dashProppingDocInput",
        bucket: "propping-docs", folder: "propping", label: "Propping" });
      gallery({ gridId: "dashCalibrationDocGrid", btnId: "dashCalibrationDocUploadBtn", inputId: "dashCalibrationDocInput",
        bucket: "calibration-docs", folder: "calibration", label: "Calibration" });
      gallery({ gridId: "dashRecoveryDocGrid", btnId: "dashRecoveryDocUploadBtn", inputId: "dashRecoveryDocInput",
        bucket: "recovery-docs", folder: "recovery", label: "Recovery A" });
      gallery({ gridId: "dashBoxWeightDocGrid", btnId: "dashBoxWeightDocUploadBtn", inputId: "dashBoxWeightDocInput",
        bucket: "box-weight-docs", folder: "box-weight", label: "Box Weight" });
    } else {
      createDocs({ prefix: "dashAgronomi", bucket: "agronomi-docs", folder: "agronomi", label: "Agronomi" });
      createDocs({ prefix: "dashPropping", bucket: "propping-docs", folder: "propping", label: "Propping" });
      createDocs({ prefix: "dashCalibration", bucket: "calibration-docs", folder: "calibration", label: "Calibration" });
      createDocs({ prefix: "dashRecovery", bucket: "recovery-docs", folder: "recovery", label: "Recovery A" });
      createDocs({ prefix: "dashBoxWeight", bucket: "box-weight-docs", folder: "box-weight", label: "Box Weight" });
    }
  }

  /* tombol Login di hero ikut tombol login di topbar; disembunyikan saat petugas sudah login */
  document.addEventListener("auth-changed", (e) => {
    staffMode = !!e.detail?.isStaff;
    $("heroLoginBtn")?.classList.toggle("hidden", staffMode);
    if ($("userModeTitle")) {
      $("userModeTitle").textContent = staffMode ? "Mode Petugas" : "Mode Pengunjung";
      $("userModeDesc").textContent = staffMode
        ? "Anda dapat menambah, mengubah, menghapus, dan mengunggah data QC."
        : "Anda dapat melihat dashboard dan seluruh data QC.";
    }
    docBoxes.forEach((d) => d.load());
  });

  /* ---------- RECOVERY A: Potensi & Actual Recovery A + tabel Mayor Defect (per PG, week terakhir) ---------- */
  const RC_WEEKS = 10;
  // kelompok kolom tabel Mayor Defect: [label, kolom di incoming_data]
  const RC_GROUPS = [
    { name: "HANDLING", cls: "rc-g-handling", cols: [["NB", "mh_nb"], ["SR", "mh_sr"], ["SCRT.", "mh_scrt"], ["F. LTX", "mh_fltx"], ["TB", "mh_tb"], ["DFL", "mh_dfl"], ["KC", "mh_kc"], ["NI", "mh_ni"], ["FPS", "mh_fps"], ["Total", "mh_total"]] },
    { name: "PLANTATION", cls: "rc-g-plant", cols: [["OB", "mp_ob"], ["CS", "mp_cs"], ["WS", "mp_ws"], ["FRC", "mp_frc"], ["SPC", "mp_spc"], ["SB", "mp_sb"], ["FS", "mp_fs"], ["AN. D,", "mp_and"], ["O. LTX", "mp_oltx"], ["WM/SM", "mp_wmsm"], ["CA", "mp_ca"], ["RR", "mp_rr"], ["Total", "mp_total"]] },
    { name: "OTHERS", cls: "rc-g-other", cols: [["UC", "mo_uc"], ["OC", "mo_oc"], ["SF", "mo_sf"], ["FG", "mo_fg"], ["SP", "mo_sp"], ["MQ", "mo_mq"], ["MF", "mo_mf"], ["MS", "mo_ms"], ["Total", "mo_total"], ["Total Defect", "m_total_defect"]] }
  ];
  const RC_TOTAL_KEYS = new Set(["mh_total", "mp_total", "mo_total", "m_total_defect"]);
  let rcIds = [];

  const rcRatio = (a, b) => (b > 0 ? ((+a || 0) / b) * 100 : null);
  const rcPct = (v) => (v == null ? "" : v.toFixed(1).replace(".", ",") + "%");
  const rcWeekLabel = (w) => `${String(w.tahun).slice(-2)}' ${w.week}`;

  function rcMessage(text) {
    const grid = $("dashRecoveryGrid");
    if (grid) grid.innerHTML = `<div class="empty-box">${text}</div>`;
  }

  /* baris data grafik (persen) untuk satu PG atau satu PH */
  function rcRows(weeks, getInc, getAct) {
    return weeks.map((w) => {
      const r = getInc(w);
      const good = r ? rcRatio(r.good, r.total) : null;
      const handling = r ? rcRatio(r.mh_total, r.total) : null;
      const a = getAct(w);
      return {
        good, handling,
        plant: r ? rcRatio(r.mp_total, r.total) : null,
        other: r ? rcRatio(r.mo_total, r.total) : null,
        potensi: good == null ? null : good + (handling || 0),
        actual: a == null || Number.isNaN(a) ? null : a
      };
    });
  }

  /* konfigurasi grafik Potensi & Actual Recovery A */
  function rcConfig(labels, rows) {
    const bar = (label, key, color) => ({ type: "bar", label, data: rows.map((r) => r[key]), backgroundColor: color, stack: "bars", order: 2 });
    const line = (label, key, color) => ({
      type: "line", label, data: rows.map((r) => r[key]), borderColor: color, backgroundColor: color,
      borderWidth: 3, pointRadius: 2, tension: 0.3, spanGaps: false, stack: "garis-" + key, order: 1   // stack berbeda: garis tidak ditumpuk
    });
    return {
      data: {
        labels,
        datasets: [
          bar("Good Fruit Incoming", "good", "#00c000"),
          bar("Defect Handling", "handling", "#ffff00"),
          bar("Defect Plantation", "plant", "#ff0000"),
          bar("Defect Others", "other", "#000000"),
          line("Potensi Recovery A", "potensi", "#4472c4"),
          line("Actual Recovery A", "actual", "#7030a0")
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },      // arahkan ke satu week: semua angkanya tampil
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 14 } },
          tooltip: {
            itemSort: (a, b) => b.dataset.order - a.dataset.order || a.datasetIndex - b.datasetIndex,
            filter: (c) => c.raw != null,
            callbacks: {
              title: (items) => "Week " + items[0].label,
              label: (c) => `${c.dataset.label}: ${rcPct(c.raw)}`
            }
          }
        },
        scales: {
          x: { stacked: true },
          y: { stacked: true, min: 0, max: 100, ticks: { callback: (v) => v + "%" } }
        }
      }
    };
  }

  /* isi tabel Mayor Defect (baris per week) */
  function rcDefectBody(weeks, getInc) {
    return weeks.map((w) => {
      const r = getInc(w);
      const cells = RC_GROUPS.map((g) => g.cols.map(([, k]) => {
        const v = r ? rcRatio(r[k], r.total) : null;
        const cls = [RC_TOTAL_KEYS.has(k) ? "rc-d-total" : "", v === 0 || (r && !r[k]) ? "rc-d-zero" : ""].join(" ").trim();
        return `<td class="${cls}">${r ? rcPct(v ?? 0) : ""}</td>`;
      }).join("")).join("");
      return `<tr><td class="rc-d-week">${rcWeekLabel(w)}</td>${cells}</tr>`;
    }).join("");
  }

  function rcInjectStyle() {
    if ($("rcPhStyle")) return;
    const st = document.createElement("style");
    st.id = "rcPhStyle";
    st.textContent = `
      .rc-ph-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:6px}
      .rc-ph-head h3{margin:0}
      .rc-ph-filter{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:800;color:#52645a}
      .rc-ph-filter select{border:1px solid #ccd9d1;border-radius:99px;padding:8px 12px;background:#fff;color:#183026;font-size:13px;min-width:120px}
      .rc-ph-note{font-size:11px;color:#718078;margin:0 0 8px}
      .rc-lk-filters{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
      .rc-lk-filters select{max-width:230px}
      .rc-ph-filter input{border:1px solid #ccd9d1;border-radius:99px;padding:8px 14px;background:#fff;color:#183026;font-size:13px;min-width:270px}
      .rc-row-eq{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px}
      @media (max-width:1100px){.rc-row-eq{grid-template-columns:minmax(0,1fr)}}
      .rc-par-wrap{overflow:auto;max-height:440px;border-radius:10px}
      .rc-par-table{border-collapse:separate;border-spacing:0;width:100%;font-size:11.5px;text-align:center;white-space:nowrap}
      .rc-par-table th,.rc-par-table td{padding:0 6px;height:24px;border-bottom:1px solid #edf1ee;box-sizing:border-box}
      .rc-par-table thead th{position:sticky;top:0;z-index:3;background:#00b0f0;color:#fff;font-weight:800}
      .rc-par-table td.rc-p-name{text-align:left;font-weight:700;background:#fff;position:sticky;left:34px;z-index:2;padding:0 10px;color:#183026}
      .rc-par-table th.rc-p-grp{position:sticky;left:0;z-index:2;width:34px;min-width:34px;padding:0;color:#fff;font-weight:800;letter-spacing:.06em}
      .rc-par-table th.rc-p-grp span{writing-mode:vertical-rl;transform:rotate(180deg);display:block;margin:auto}
      .rc-par-table td.rc-p-zero{color:#b3bdb7}
      .rc-par-table tr.rc-p-bold td{font-weight:800}
    `;
    document.head.appendChild(st);
  }

  async function initRecovery() {
    const grid = $("dashRecoveryGrid");
    if (!grid) return;
    const sb = getClient();
    if (!sb) { rcMessage("Supabase belum terhubung."); return; }

    const [main, phRes] = await Promise.all([
      sb.rpc("get_recovery_a", { jumlah_week: RC_WEEKS }),
      sb.rpc("get_recovery_ph", { jumlah_week: RC_WEEKS })
    ]);
    const { data, error } = main;
    if (error) {
      console.error(error);
      const missing = error.code === "PGRST202" || error.code === "42883" || /function|schema cache/i.test(error.message || "");
      rcMessage(missing
        ? "Fungsi <b>get_recovery_a</b> belum ada di Supabase. Jalankan <b>05-recovery-a.sql</b> di SQL Editor dulu."
        : "Data Recovery A tidak bisa dimuat: " + esc(error.message));
      return;
    }
    const weeks = data.weeks || [];
    if (!weeks.length) { rcMessage("Belum ada data Incoming. Upload di halaman Incoming by Hand."); return; }

    const inc = new Map((data.incoming || []).map((r) => [`${r.pg}|${r.tahun}|${r.week}`, r]));
    const act = new Map((data.produksi || []).map((r) => [`${r.pg}|${r.tahun}|${r.week}`, Number(r.actual)]));
    const labels = weeks.map(rcWeekLabel);

    // Per PH (boleh gagal: dashboard tetap jalan tanpa blok PH)
    let ph = null;
    if (phRes.error) {
      console.warn("Recovery A per PH belum tersedia (jalankan 06-recovery-ph.sql):", phRes.error.message);
    } else if (phRes.data) {
      ph = {
        list: phRes.data.phs || [],
        inc: new Map((phRes.data.incoming || []).map((r) => [`${r.ph}|${r.tahun}|${r.week}`, r])),
        act: new Map((phRes.data.produksi || []).map((r) => [`${r.ph}|${r.tahun}|${r.week}`, Number(r.actual)]))
      };
    }
    const phsOf = (pg) => ph
      ? ph.list.filter((x) => x.pg === pg).map((x) => x.ph).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      : [];
    rcInjectStyle();

    rcIds.forEach((id) => { if (charts[id]) { try { charts[id].destroy(); } catch (e) { /* abaikan */ } delete charts[id]; } });
    rcIds = [];

    const head1 = RC_GROUPS.map((g) => `<th colspan="${g.cols.length}" class="${g.cls}">${g.name}</th>`).join("");
    const head2 = RC_GROUPS.map((g) => g.cols.map(([l, k]) =>
      `<th class="${RC_TOTAL_KEYS.has(k) ? "rc-d-total" : ""}">${esc(l)}</th>`).join("")).join("");
    const defectHead = `<thead><tr><th rowspan="2" class="rc-d-week">Week</th>${head1}</tr><tr>${head2}</tr></thead>`;

    // Tampilan ringkas seperti Calibration: baris 1 = per PG (pilih PG), baris 2 = per PH milik PG itu (pilih PH)
    const pgOpts = PG_LIST.map((pg) => `<option value="${pg}">${pg}</option>`).join("");
    grid.innerHTML = `<div class="rc-ph-head"><h3 id="dashRcPgTitle">Progress Potensi &amp; Actual Recovery A - PG1</h3>
        <label class="rc-ph-filter">📍 PG <select id="dashRcPgSel">${pgOpts}</select></label></div>
      <div class="rc-row">
        <div class="chart-card"><div class="chart-box" style="height:320px"><canvas id="dashRcPgChart"></canvas></div></div>
        <div class="chart-card"><h3>Persentase Mayor Defect - <span id="dashRcPgName"></span></h3>
          <div class="rc-defect-wrap"><table class="rc-defect-table">${defectHead}<tbody id="dashRcPgBody"></tbody></table></div></div>
      </div>
      <div id="dashRcPhBox" class="hidden">
        <div class="rc-ph-head" style="margin-top:22px"><h3 id="dashRcPhTitle">Potensi &amp; Actual Recovery A per PH</h3>
          <label class="rc-ph-filter">🏭 PH <select id="dashRcPhSel"></select></label></div>
        <div class="rc-row">
          <div class="chart-card"><div class="chart-box" style="height:320px"><canvas id="dashRcPhChart"></canvas></div></div>
          <div class="chart-card"><h3>Persentase Mayor Defect - <span id="dashRcPhName"></span></h3>
            <div class="rc-defect-wrap"><table class="rc-defect-table">${defectHead}<tbody id="dashRcPhBody"></tbody></table></div></div>
        </div>
      </div>
      <div id="dashRcLkBox">
        <div class="rc-ph-head" style="margin-top:22px"><h3 id="dashRcDfTitle">Progress Defect Plantation &amp; Production (Incoming) - PG1</h3>
          <label class="rc-ph-filter">📍 PG <select id="dashRcLkPg">${pgOpts}</select></label></div>
        <p class="rc-ph-note">Komposisi buah incoming (Good dan defect mayor) per minggu, dengan garis Rec. A dari Data Produksi.</p>
        <div id="dashRcLkMsg" class="empty-box hidden">Memuat...</div>
        <div id="dashRcLkBody">
          <div class="rc-row-eq">
            <div class="chart-card"><div class="chart-box" style="height:440px"><canvas id="dashRcDfPgChart"></canvas></div></div>
            <div class="chart-card"><div id="dashRcDfPgTable" class="rc-par-wrap"></div></div>
          </div>
          <div class="rc-ph-head" style="margin-top:22px"><h3 id="dashRcLkTitle">Progress Defect Plantation &amp; Production (Incoming) per Lokasi</h3>
            <label class="rc-ph-filter">📌 Lokasi <input id="dashRcLkSel" type="search" list="dashRcLkList" placeholder="Ketik lokasi, mis. 017G" autocomplete="off"><datalist id="dashRcLkList"></datalist></label></div>
          <div class="rc-row-eq">
            <div class="chart-card"><div class="chart-box" style="height:440px"><canvas id="dashRcLkChart"></canvas></div></div>
            <div class="chart-card"><div id="dashRcLkTable" class="rc-par-wrap"></div></div>
          </div>
        </div>
      </div>`;
    rcIds = ["dashRcPgChart", "dashRcPhChart", "dashRcDfPgChart", "dashRcLkChart"];
    const redraw = (id, labels, rows) => {
      if (charts[id]) { try { charts[id].destroy(); } catch (e) { /* abaikan */ } delete charts[id]; }
      drawChart(id, rcConfig(labels, rows));
    };

    const pgSel = $("dashRcPgSel"), phSel = $("dashRcPhSel");
    function drawPh() {
      const pg = pgSel.value, code = phSel.value;
      if (!code) return;
      const phRows = rcRows(weeks, (w) => ph.inc.get(`${code}|${w.tahun}|${w.week}`), (w) => ph.act.get(`${code}|${w.tahun}|${w.week}`));
      redraw("dashRcPhChart", labels, phRows);
      $("dashRcPhTitle").textContent = `Potensi & Actual Recovery A per PH - ${pg}`;
      $("dashRcPhName").textContent = "PH " + code;
      $("dashRcPhBody").innerHTML = rcDefectBody(weeks, (w) => ph.inc.get(`${code}|${w.tahun}|${w.week}`));
    }
    function drawPg() {
      const pg = pgSel.value;
      const rows = rcRows(weeks, (w) => inc.get(`${pg}|${w.tahun}|${w.week}`), (w) => act.get(`${pg}|${w.tahun}|${w.week}`));
      redraw("dashRcPgChart", labels, rows);
      $("dashRcPgTitle").textContent = `Progress Potensi & Actual Recovery A - ${pg}`;
      $("dashRcPgName").textContent = pg;
      $("dashRcPgBody").innerHTML = rcDefectBody(weeks, (w) => inc.get(`${pg}|${w.tahun}|${w.week}`));
      // daftar PH ikut PG yang dipilih
      const phs = phsOf(pg);
      $("dashRcPhBox").classList.toggle("hidden", !phs.length);
      if (phs.length) {
        phSel.innerHTML = phs.map((x) => `<option value="${esc(x)}">PH ${esc(x)}</option>`).join("");
        drawPh();
      }
    }
    pgSel.addEventListener("change", drawPg);
    phSel.addEventListener("change", drawPh);
    drawPg();
    initRcLokasi(sb);
  }

  /* ---------- PROGRESS DEFECT PLANTATION & PRODUCTION (INCOMING) (mengikuti sheet "Rekap" di Excel): baris 1 = PG, baris 2 = per Lokasi ----------
     Data dari fungsi get_recovery_lokasi (11-recovery-lokasi.sql). Persen dihitung di sini; "Semua Lokasi" = jumlah semua lokasi PG itu. */
  const RC_LK_DEFECTS = [   // [label, kolom di hasil fungsi, warna]  (urutan sama dengan Rekap)
    ["OB", "ob", "#c0392b"], ["CS", "cs", "#e67e22"], ["WS", "ws", "#f1c40f"], ["FRC", "frc", "#8e44ad"], ["SPC", "spc", "#2980b9"],
    ["SB", "sb", "#16a085"], ["AD", "ad", "#d35400"], ["O. LTX", "oltx", "#7f8c8d"], ["WM/SM", "wmsm", "#e84393"],
    ["NB", "nb", "#6c5ce7"], ["SR", "sr", "#00cec9"], ["KC", "kc", "#a0522d"], ["NI", "ni", "#636e72"], ["FPS", "fps", "#fd79a8"], ["SCRT", "scrt", "#b2bec3"],
    ["UC", "uc", "#0984e3"], ["OC", "oc", "#2d3436"], ["SF", "sf", "#fab1a0"], ["MS", "ms", "#55efc4"], ["OTH", "oth", "#dfe6f3"]
  ];
  const rcLk = { pg: "PG1", lokasi: "", data: null, seq: 0 };
  const rcLkMsg = (t) => { const m = $("dashRcLkMsg"); m.innerHTML = t; m.classList.remove("hidden"); $("dashRcLkBody").classList.add("hidden"); };

  /* satu baris per week: persen Good, tiap defect, OTH, dan Rec. */
  function rcLkSeries(lokasi) {
    const d = rcLk.data, ok = (r) => !lokasi || r.lokasi === lokasi;
    return d.weeks.map((w) => {
      const I = d.incoming.filter((r) => r.tahun === w.tahun && r.week === w.week && ok(r));
      const P = d.produksi.filter((r) => r.tahun === w.tahun && r.week === w.week && ok(r));
      const sum = (rows, k) => rows.reduce((a, r) => a + (+r[k] || 0), 0);
      const tot = sum(I, "total"), ton = sum(P, "ton");
      const out = { week: w, n: tot, v: {} };
      const pct = (k) => (tot > 0 ? (sum(I, k) / tot) * 100 : null);
      out.good = pct("good");
      out.bad = out.good == null ? null : 100 - out.good;
      let listed = 0;
      RC_LK_DEFECTS.forEach(([, k]) => { if (k === "oth") return; out.v[k] = pct(k); listed += out.v[k] || 0; });
      out.v.oth = out.bad == null ? null : Math.max(0, out.bad - listed);          // OTH = Bad - jumlah defect yang terdaftar (seperti Rekap)
      out.recTotal = ton > 0 ? sum(P, "n_total") / ton : null;
      out.recExp = ton > 0 ? sum(P, "n_exp") / ton : null;
      out.recA = ton > 0 ? sum(P, "n_a") / ton : null;
      return out;
    });
  }

  function rcLkDraw() {
    const d = rcLk.data;
    if (!d || !d.weeks.length) { rcLkMsg("Belum ada data Incoming untuk " + esc(rcLk.pg) + "."); return; }
    $("dashRcLkMsg").classList.add("hidden"); $("dashRcLkBody").classList.remove("hidden");
    const T = "Progress Defect Plantation & Production (Incoming)";
    $("dashRcDfTitle").textContent = `${T} - ${rcLk.pg}`;
    $("dashRcLkTitle").textContent = `${T} per Lokasi - ${rcLk.pg} · ${rcLk.lokasi || "Semua Lokasi"}`;
    rcLkRender("dashRcDfPg", "");                // baris 1: seluruh PG
    rcLkRender("dashRcLk", rcLk.lokasi);         // baris 2: per lokasi (filter Lokasi)
  }

  function rcLkRender(pre, lokasi) {
    const ser = rcLkSeries(lokasi), labels = ser.map((s) => rcWeekLabel(s.week));

    const bar = (label, data, color) => ({ type: "bar", label, data, backgroundColor: color, stack: "bars", order: 2, borderWidth: 0 });
    const line = (label, data, color) => ({ type: "line", label, data, borderColor: color, backgroundColor: color, borderWidth: 3, pointRadius: 2, tension: 0.3, spanGaps: false, stack: "garis-" + label, order: 1 });
    const datasets = [
      bar("Good (Inc.)", ser.map((s) => s.good), "#00b050"),
      ...RC_LK_DEFECTS.map(([l, k, c]) => bar(l, ser.map((s) => s.v[k]), c)),
      line("Rec. A (Exp + C3A + A Dom)", ser.map((s) => s.recA), "#e60000"),
      line("Rec. A (Exp + C3A)", ser.map((s) => s.recExp), "#1f4e79")
    ];
    drawChart(pre + "Chart", {
      type: "bar",
      data: { labels: labels.map((l, i) => [l, "n=" + ser[i].n.toLocaleString("id-ID")]), datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 10, font: { size: 10 } } },
          tooltip: {
            itemSort: (a, b) => b.dataset.order - a.dataset.order || a.datasetIndex - b.datasetIndex,
            filter: (c) => c.raw != null && (c.dataset.type === "line" || c.raw >= 0.05),
            callbacks: { title: (it) => "Week " + String(it[0].label).split(",")[0], label: (c) => `${c.dataset.label}: ${rcPct(c.raw)}` }
          }
        },
        scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, min: 0, max: 100, ticks: { callback: (v) => v + "%" } } }
      }
    });

    // tabel Parameters x week (seperti sheet Rekap, tanpa 10Mg)
    const cell = (v) => (v == null ? '<td class="rc-p-zero">–</td>' : `<td class="${v < 0.05 ? "rc-p-zero" : ""}">${rcPct(v)}</td>`);
    const grp = (txt, color, n) => `<th class="rc-p-grp" rowspan="${n}" style="background:${color}"><span>${txt}</span></th>`;
    const row = (first, label, vals, bold) => `<tr class="${bold ? "rc-p-bold" : ""}">${first}<td class="rc-p-name">${esc(label)}</td>${vals.map(cell).join("")}</tr>`;
    const rows = [
      row(grp("ACT", "#ffc000", 3), "Rec. Total", ser.map((s) => s.recTotal)),
      row("", "Rec. A (Exp + C3A)", ser.map((s) => s.recExp)),
      row("", "Rec. A (Exp + C3A + A Dom)", ser.map((s) => s.recA)),
      row(grp("POT", "#00b050", 2), "Good (Inc.)", ser.map((s) => s.good)),
      row("", "Bad (Inc.)", ser.map((s) => s.bad)),
      ...RC_LK_DEFECTS.map(([l, k], i) => row(i === 0 ? grp("MAYOR DEFECT", "#e60000", RC_LK_DEFECTS.length) : "", l, ser.map((s) => s.v[k])))
    ].join("");
    $(pre + "Table").innerHTML = `<table class="rc-par-table"><thead><tr><th colspan="2">Parameters</th>${labels.map((l) => `<th>${l}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  async function rcLkLoad(sb) {
    const my = ++rcLk.seq, pg = rcLk.pg;
    rcLkMsg("Memuat...");
    const { data, error } = await sb.rpc("get_recovery_lokasi", { p_pg: pg, jumlah_week: RC_WEEKS });
    if (my !== rcLk.seq) return;
    if (error) {
      console.error(error);
      rcLkMsg(/function|schema cache/i.test(error.message || "")
        ? "Fungsi <b>get_recovery_lokasi</b> belum ada di Supabase. Jalankan <b>11-recovery-lokasi.sql</b> di SQL Editor dulu."
        : "Data tidak bisa dimuat: " + esc(error.message));
      return;
    }
    rcLk.data = data;
    const list = [...new Set((data.incoming || []).map((r) => r.lokasi))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (rcLk.lokasi && !list.includes(rcLk.lokasi)) rcLk.lokasi = "";
    rcLk.list = list;
    $("dashRcLkList").innerHTML = list.map((l) => `<option value="${esc(l)}"></option>`).join("");
    $("dashRcLkSel").value = rcLk.lokasi;
    $("dashRcLkSel").placeholder = `Semua lokasi (${list.length}) - Ketik Lokasi`;
    rcLkDraw();
  }

  function initRcLokasi(sb) {
    if (!$("dashRcLkBox")) return;
    $("dashRcLkPg").addEventListener("change", (e) => { rcLk.pg = e.target.value; rcLk.lokasi = ""; $("dashRcLkSel").value = ""; rcLkLoad(sb); });
    /* Kotak ketik + daftar saran (seperti filter tabel): kosong = semua lokasi; terpakai bila teks cocok persis dengan satu lokasi */
    const lkBox = $("dashRcLkSel");
    const lkApply = (final) => {
      const v = lkBox.value.trim();
      const hit = v ? (rcLk.list || []).find((l) => l.toLowerCase() === v.toLowerCase()) : "";
      if (hit === undefined) {
        if (final) { lkBox.value = rcLk.lokasi; }          // teks tidak cocok: kembali ke pilihan terakhir
        return;
      }
      if (final) lkBox.value = hit;
      if (hit !== rcLk.lokasi) { rcLk.lokasi = hit; rcLkDraw(); }
    };
    lkBox.addEventListener("input", () => lkApply(false));
    lkBox.addEventListener("change", () => lkApply(true));
    rcLkLoad(sb);
  }

  /* ---------- CALIBRATION HAND ATAS ----------
     Grafik UC / Good Call / OC + tabel ukuran, 5 week terakhir YANG ADA DATANYA untuk PG / PH itu.
     Ukuran: s0 = <=35, s1..s15 = 36..50, s16 = >=51 | UC = s0..s7 | Good Call = s8..s11 (43-46) | OC = s12..s16
     Aturan PH sama dengan halaman Calibration: PH 40 dan PH 107 milik PG2 (memuat buah dari PG lain juga). */
  const CAL_TABLE = "calibration_data";
  const CAL_PH_BY_PG = { PG1: ["8", "12", "14"], PG2: ["40", "107"], PG3: ["520", "529", "533", "541", "549", "588"], PG4: ["03", "04", "05"] };
  const CAL_PH_OWNER = { "40": "PG2", "107": "PG2" };
  const calPhKey = (p) => {
    const t = String(p ?? "").toUpperCase().replace(/\s+/g, "").replace(/^PH/, "");
    return /^\d+$/.test(t) ? (t.startsWith("0") ? t : String(Number(t))) : t;
  };
  const calPhLabel = (p) => { const k = calPhKey(p); return /^0\d/.test(k) ? "PH" + k : /^\d/.test(k) ? "PH " + k : String(p); };
  const calPhVariants = (k) => [...new Set([k, "PH" + k, "PH " + k])];
  const calPct = (v) => `${v.toFixed(1).replace(".", ",")}%`;
  const calSumRange = (s, a, b) => s.slice(a, b + 1).reduce((x, y) => x + (Number(y) || 0), 0);
  function calCategories(s) {
    const uc = calSumRange(s, 0, 7), good = calSumRange(s, 8, 11), oc = calSumRange(s, 12, 16), t = uc + good + oc;
    return { total: t, uc: t ? (uc / t) * 100 : 0, good: t ? (good / t) * 100 : 0, oc: t ? (oc / t) * 100 : 0 };
  }

  const calValueLabels = (rotate, size) => ({
    id: "calValueLabels",
    afterDatasetsDraw(chart) {
      const ctx = chart.ctx;
      ctx.save();
      ctx.font = `600 ${size}px sans-serif`;
      chart.data.datasets.forEach((ds, i) => {
        if (!chart.isDatasetVisible(i)) return;
        chart.getDatasetMeta(i).data.forEach((bar, j) => {
          const v = ds.data[j];
          if (v == null || isNaN(v)) return;
          const { x, y } = bar.getProps(["x", "y"], true);
          ctx.fillStyle = "#2d3b33";
          if (rotate) { ctx.save(); ctx.translate(x, y - 5); ctx.rotate(-Math.PI / 2); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(calPct(v), 0, 0); ctx.restore(); }
          else { ctx.textAlign = "center"; ctx.textBaseline = "bottom"; ctx.fillText(calPct(v), x, y - 5); }
        });
      });
      ctx.restore();
    }
  });

  function calChartConfig(labels, cats) {
    const narrow = window.innerWidth < 600;
    const ds = (label, key, color) => ({ label, data: cats.map((c) => (c.total ? c[key] : null)), backgroundColor: color, borderRadius: 6, borderSkipped: false });
    return {
      type: "bar",
      data: { labels, datasets: [ds("UC", "uc", "#e9bf50"), ds("Good Call", "good", "#247447"), ds("OC", "oc", "#e53935")] },
      plugins: [calValueLabels(narrow, narrow ? 9 : 11)],
      options: {
        responsive: true, maintainAspectRatio: false,
        layout: { padding: { top: narrow ? 40 : 20 } },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: true, position: "top" },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.y == null ? "-" : c.parsed.y.toFixed(2).replace(".", ",") + "%"}` } }
        },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, min: 0, max: 100, title: { display: true, text: "Persentase (%)" }, ticks: { stepSize: 20, callback: (v) => v + "%" } }
        }
      }
    };
  }

  function calDraw(canvasId, emptyId, labels, cats) {
    const canvas = $(canvasId), empty = $(emptyId);
    if (!canvas || typeof Chart === "undefined") return;
    const old = Chart.getChart(canvas);
    if (old) old.destroy();
    const has = cats.some((c) => c.total > 0);
    canvas.style.display = has ? "" : "none";
    if (empty) empty.style.display = has ? "none" : "block";
    if (has) new Chart(canvas, calChartConfig(labels, cats));
  }

  const CAL_SIZE_ROWS = [{ label: "< 36", idx: 0 }, ...Array.from({ length: 15 }, (_, i) => ({ label: String(36 + i), idx: i + 1 })), { label: "50>", idx: 16 }];
  function calSizeTable(boxId, labels, arrays) {
    const box = $(boxId);
    if (!box) return;
    if (!arrays.some((s) => s && calSumRange(s, 0, 16) > 0)) { box.innerHTML = '<div class="empty-box">Belum ada data.</div>'; return; }
    const tot = arrays.map((s) => (s ? calSumRange(s, 0, 16) : 0));
    const pct = (i, v) => (tot[i] ? (v / tot[i]) * 100 : 0);
    const rows = CAL_SIZE_ROWS.map((r) => `<tr><th>${r.label}</th>${arrays.map((s, i) =>
      `<td>${s && Number(s[r.idx]) > 0 ? calPct(pct(i, Number(s[r.idx]))) : ""}</td>`).join("")}</tr>`).join("");
    const cat = (label, cls, fn) => `<tr class="cal-t-sum ${cls}"><th>${label}</th>${arrays.map((s, i) => `<td>${tot[i] ? fn(s, i) : ""}</td>`).join("")}</tr>`;
    box.innerHTML = `<table class="cal-table">
      <thead><tr><th>Cal/Week</th>${labels.map((l) => `<th>${esc(l)}</th>`).join("")}</tr></thead>
      <tbody>${rows}
        ${cat("Total", "cal-t-total", () => "100%")}
        ${cat("Good Cal", "cal-t-good", (s, i) => calPct(pct(i, calSumRange(s, 8, 11))))}
        ${cat("UC", "cal-t-uc", (s, i) => calPct(pct(i, calSumRange(s, 0, 7))))}
        ${cat("OC", "cal-t-oc", (s, i) => calPct(pct(i, calSumRange(s, 12, 16))))}
      </tbody></table>`;
  }

  const calWeekLabels = (weeks) => {
    if (!weeks.length) return [];
    const maxY = Math.max(...weeks.map((w) => w.tahun));
    return weeks.map((w) => (w.tahun === maxY ? `Week ${w.week}` : `${String(w.tahun).slice(-2)}' ${w.week}`));
  };

  /* 5 week terakhir yang ada datanya untuk satu seri; filter(q) menambah syarat pg / ph */
  async function calFetchLastWeeks(filter) {
    const sb = getClient(), out = new Map(), step = 1000;
    const cols = ["tahun", "week", ...Array.from({ length: 17 }, (_, i) => "s" + i)].join(",");
    let from = 0, done = false;
    while (!done) {
      let q = sb.from(CAL_TABLE).select(cols);
      q = filter(q).not("week", "is", null).not("tahun", "is", null);
      const { data, error } = await q.order("tahun", { ascending: false }).order("week", { ascending: false })
        .order("id", { ascending: true }).range(from, from + step - 1);
      if (error) throw error;
      for (const r of data) {
        const k = `${r.tahun}|${r.week}`;
        let e = out.get(k);
        if (!e) {
          if (out.size >= WEEKS) { done = true; break; }
          e = { tahun: r.tahun, week: r.week, s: Array(17).fill(0) };
          out.set(k, e);
        }
        for (let n = 0; n < 17; n++) e.s[n] += Number(r["s" + n]) || 0;
      }
      if (data.length < step) done = true; else from += step;
    }
    const list = [...out.values()].sort((a, b) => a.tahun - b.tahun || a.week - b.week);
    return { weeks: list.map((e) => ({ tahun: e.tahun, week: e.week })), arrays: list.map((e) => e.s) };
  }

  function calInjectStyle() {
    if ($("calStyle")) return;
    const st = document.createElement("style");
    st.id = "calStyle";
    st.textContent = `
      .cal-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px}
      @media (max-width:1000px){.cal-row{grid-template-columns:minmax(0,1fr)}}
      .cal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px}
      .cal-ph-filter{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:800;color:#52645a}
      .cal-ph-filter select{border:1px solid #ccd9d1;border-radius:99px;padding:8px 12px;background:#fff;color:#183026;font-size:13px;min-width:120px}
      .cal-note{font-size:11px;color:#718078}
      .cal-chart-box{height:340px;position:relative}
      .cal-empty-msg{display:none;padding:40px 10px;text-align:center;color:#718078}
      .cal-table-wrap{overflow:auto;height:340px;border-radius:10px}
      .cal-table{border-collapse:separate;border-spacing:0;width:100%;font-size:12px;text-align:center;white-space:nowrap}
      .cal-table th,.cal-table td{padding:0 8px;height:30px;box-sizing:border-box;border-bottom:1px solid #edf1ee}
      .cal-table thead th{background:#f4f7f5;color:#123f2a;font-weight:800;position:sticky;top:0;z-index:3}
      .cal-table thead th:first-child{left:0;z-index:5}
      .cal-table tbody th{text-align:left;font-weight:800;background:#f4f7f5;position:sticky;left:0;z-index:2}
      .cal-table tr.cal-t-sum th,.cal-table tr.cal-t-sum td{position:sticky;z-index:4;color:#fff;font-weight:800;border-bottom:0}
      .cal-table tr.cal-t-sum th{left:0;z-index:6;text-align:left}
      .cal-table tr.cal-t-total th,.cal-table tr.cal-t-total td{bottom:90px;background:#fff;color:#183026;border-top:2px solid #cfd9d3}
      .cal-table tr.cal-t-good th,.cal-table tr.cal-t-good td{bottom:60px;background:#247447}
      .cal-table tr.cal-t-uc th,.cal-table tr.cal-t-uc td{bottom:30px;background:#e9bf50;color:#3d3300}
      .cal-table tr.cal-t-oc th,.cal-table tr.cal-t-oc td{bottom:0;background:#e53935}
    `;
    document.head.appendChild(st);
  }

  function initCalibration() {
    const pgSel = $("dashCalPG"), phSel = $("dashCalPH");
    if (!pgSel || !phSel) return;
    calInjectStyle();
    if (!getClient()) {
      ["dashCalPgEmpty", "dashCalPhEmpty"].forEach((id) => { const e = $(id); if (e) { e.textContent = "Supabase belum terhubung."; e.style.display = "block"; } });
      return;
    }
    const st = { pg: pgSel.value || "PG1", ph: "" };
    let pgSeq = 0, phSeq = 0;

    async function renderPg() {
      const my = ++pgSeq, pg = st.pg;
      $("dashCalPgTitle").textContent = `Persentase Calibration ${pg}`;
      let r;
      try { r = await calFetchLastWeeks((q) => q.eq("pg", pg)); }
      catch (e) { console.error("Calibration PG:", e); r = { weeks: [], arrays: [] }; }
      if (my !== pgSeq || pg !== st.pg) return;
      const labels = calWeekLabels(r.weeks);
      calDraw("dashCalPgChart", "dashCalPgEmpty", labels, r.arrays.map(calCategories));
      calSizeTable("dashCalPgTable", labels, r.arrays);
    }

    async function renderPh() {
      const my = ++phSeq, key = st.ph, pg = st.pg;
      if (!key) return;
      const owner = CAL_PH_OWNER[key] === pg;
      $("dashCalPhTitle").textContent = `Persentase Calibration ${calPhLabel(key)}`;
      $("dashCalPhNote").textContent = owner ? `Termasuk buah dari PG lain yang diproses di ${calPhLabel(key)}.` : "";
      const v = calPhVariants(key);
      let r;
      try { r = await calFetchLastWeeks((q) => (owner ? q.in("ph", v) : q.eq("pg", pg).in("ph", v))); }
      catch (e) { console.error("Calibration PH:", e); r = { weeks: [], arrays: [] }; }
      if (my !== phSeq || key !== st.ph || pg !== st.pg) return;
      const labels = calWeekLabels(r.weeks);
      calDraw("dashCalPhChart", "dashCalPhEmpty", labels, r.arrays.map(calCategories));
      calSizeTable("dashCalPhTable", labels, r.arrays);
    }

    function fillPh() {
      const list = CAL_PH_BY_PG[st.pg] || [];
      phSel.innerHTML = list.map((p) => `<option value="${esc(p)}">${esc(calPhLabel(p))}</option>`).join("");
      st.ph = list.includes(st.ph) ? st.ph : (list[0] || "");
      phSel.value = st.ph;
    }

    pgSel.addEventListener("change", () => { st.pg = pgSel.value; fillPh(); renderPg(); renderPh(); });
    phSel.addEventListener("change", () => { st.ph = phSel.value; renderPh(); });
    fillPh();
    renderPg();
    renderPh();
  }

  /* ---------- BOX WEIGHT ----------
     Sama dengan grafik di halaman Box Weight: komposisi Under / Good / Over per minggu,
     per PG dan per PH. Data dari fungsi box_weight_weekly dan box_weight_weekly_ph (09-box-weight.sql).
     8 week terakhir yang ada datanya (semua tahun); produk dipilih lewat dropdown. */
  const BW_WEEKS = 8;
  const BW_CAT = { under: { label: "Under", color: "#c2610c" }, good: { label: "Good", color: "#2e8b57" }, over: { label: "Over", color: "#c0392b" } };
  const BW_PG_ROWS = ["all", ...PG_LIST];
  const bw = { produk: "", pg: "all", metric: "under", data: null, seq: 0, phPg: "all", ph: "all", phMetric: "under", phData: null, phSeq: 0 };

  const bwPct = (v) => `${v.toFixed(1).replace(".", ",")}%`;
  const bwWeekLabel = (w) => `${String(w.tahun).slice(-2)}' ${w.week}`;
  const bwPgName = (k) => (k === "all" ? "Semua PG" : k);
  const bwPhName = (k) => (k === "all" ? "Semua PH" : "PH " + k);
  const bwTotal = (c) => (c ? c.under + c.good + c.over + (c.lain || 0) : 0);   // lain = box di celah rumus Excel (tidak masuk Under/Good/Over)
  const bwSort = (a) => [...a].map(String).sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }));

  function bwShowMsg(id, bodyId, html) {
    $(bodyId)?.classList.add("hidden");
    const m = $(id);
    if (m) { m.innerHTML = html; m.classList.remove("hidden"); }
  }
  const bwMissing = (err) => /function|schema cache/i.test(err.message || "") || err.code === "PGRST202" || err.code === "42883";

  /* {pg|"all": {week-key: {under,good,over,lain}}} */
  function bwPgMap() {
    const m = { all: {} };
    PG_LIST.forEach((p) => { m[p] = {}; });
    (bw.data.rows || []).forEach((r) => {
      const k = `${r.tahun}|${r.week}`;
      [r.pg, "all"].forEach((g) => {
        if (!m[g]) return;
        const c = (m[g][k] ||= { under: 0, good: 0, over: 0, lain: 0 });
        c.under += +r.under; c.good += +r.good; c.over += +r.over; c.lain += +(r.lain || 0);
      });
    });
    return m;
  }

  /* {pg|"all": {ph|"all": {week-key: {under,good,over,lain}}}} */
  function bwPhMap() {
    const m = { all: {} };
    (bw.phData.rows || []).forEach((r) => {
      const k = `${r.tahun}|${r.week}`, ph = String(r.ph);
      [r.pg, "all"].forEach((g) => {
        const byPh = (m[g] ||= {});
        [ph, "all"].forEach((p) => {
          const c = ((byPh[p] ||= {})[k] ||= { under: 0, good: 0, over: 0, lain: 0 });
          c.under += +r.under; c.good += +r.good; c.over += +r.over; c.lain += +(r.lain || 0);
        });
      });
    });
    return m;
  }
  const bwPhCell = (map, pg, ph, key) => (((map[pg] || {})[ph] || {})[key]);
  const bwPhList = (map, pg) => bwSort(Object.keys(map[pg] || {}).filter((k) => k !== "all"));

  function bwChartConfig(weeks, cells) {
    const narrow = window.innerWidth < 600;
    const pct = (key) => cells.map((c) => (bwTotal(c) ? (c[key] / bwTotal(c)) * 100 : null));
    const labelPlugin = {
      id: "bwSegLabels",
      afterDatasetsDraw(chart) {
        if (narrow) return;                  // di HP angka dalam batang terlalu rapat: lihat tabel / tooltip
        const ctx = chart.ctx;
        ctx.save();
        ctx.font = "700 11px sans-serif";
        ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        chart.data.datasets.forEach((ds, i) => {
          chart.getDatasetMeta(i).data.forEach((bar, j) => {
            const v = ds.data[j];
            if (v == null || v < 4) return;
            const p = bar.getProps(["x", "y", "base"], true);
            ctx.fillText(bwPct(v), p.x, (p.y + p.base) / 2);
          });
        });
        ctx.restore();
      }
    };
    return {
      type: "bar",
      data: {
        labels: weeks.map((w, i) => [bwWeekLabel(w), `n=${bwTotal(cells[i]).toLocaleString("id-ID")}`]),
        datasets: ["under", "good", "over"].map((k) => ({
          label: BW_CAT[k].label, data: pct(k), backgroundColor: BW_CAT[k].color, borderWidth: 0, barPercentage: 0.85, categoryPercentage: 0.9
        }))
      },
      plugins: [labelPlugin],
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "top", labels: { boxWidth: 14 } },
          tooltip: { callbacks: {
            title: (it) => "Minggu " + String(it[0].label).split(",")[0],
            label: (c) => `${c.dataset.label}: ${c.raw == null ? "-" : bwPct(c.raw)}`
          } }
        },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { font: { size: narrow ? 9 : 11 } } },
          y: { stacked: true, min: 0, max: 100, ticks: { stepSize: 25, callback: (v) => v + "%" } }
        }
      }
    };
  }

  /* tabel persentase berwarna; rows = [{key, label, get(weekKey)}] */
  function bwTableHtml(weeks, rows, metric, selected, attr, firstHead) {
    const rgb = { under: "245,158,11", over: "220,53,40", good: "46,139,87" }[metric];
    const vals = [];
    rows.forEach((r) => weeks.forEach((w) => { const c = r.get(`${w.tahun}|${w.week}`); if (bwTotal(c)) vals.push((c[metric] / bwTotal(c)) * 100); }));
    const max = Math.max(1, ...vals);
    const body = rows.map((r) => {
      const tds = weeks.map((w) => {
        const c = r.get(`${w.tahun}|${w.week}`);
        if (!bwTotal(c)) return '<td class="none">–</td>';
        const v = (c[metric] / bwTotal(c)) * 100;
        return `<td style="background:rgba(${rgb},${(0.08 + 0.62 * (v / max)).toFixed(2)})">${bwPct(v)}</td>`;
      }).join("");
      return `<tr ${attr}="${esc(r.key)}" class="${selected === r.key ? "sel" : ""}"><th>${esc(r.label)}</th>${tds}</tr>`;
    }).join("");
    return `<table class="bw-table"><thead><tr><th>${firstHead}</th>${weeks.map((w) => `<th>${bwWeekLabel(w)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
  }

  function bwRenderPg() {
    if (!bw.data) return;
    const weeks = bw.data.weeks || [];
    if (!weeks.length) { bwShowMsg("dashBwMsg", "dashBwBody", "Belum ada data Box Weight untuk ditampilkan."); return; }
    $("dashBwMsg").classList.add("hidden"); $("dashBwBody").classList.remove("hidden");
    const map = bwPgMap();
    $("dashBwPgPills").querySelectorAll("[data-pg]").forEach((b) => b.classList.toggle("active", b.dataset.pg === bw.pg));
    $("dashBwMetricPills").querySelectorAll("[data-m]").forEach((b) => b.classList.toggle("active", b.dataset.m === bw.metric));
    $("dashBwChartTitle").textContent = `${bwPgName(bw.pg)} · ${bw.produk || "semua produk"}`;
    drawChart("dashBwChart", bwChartConfig(weeks, weeks.map((w) => map[bw.pg][`${w.tahun}|${w.week}`])));
    $("dashBwTable").innerHTML = bwTableHtml(weeks,
      BW_PG_ROWS.map((g) => ({ key: g, label: bwPgName(g), get: (k) => map[g][k] })), bw.metric, bw.pg, "data-pg", "PG");
  }

  function bwRenderPh() {
    if (!bw.phData) return;
    const weeks = bw.phData.weeks || [];
    const map = bwPhMap();
    const list = bwPhList(map, bw.phPg);
    if (bw.ph !== "all" && !list.includes(bw.ph)) bw.ph = "all";

    $("dashBwPhPgPills").querySelectorAll("[data-pg]").forEach((b) => b.classList.toggle("active", b.dataset.pg === bw.phPg));
    $("dashBwPhMetricPills").querySelectorAll("[data-m]").forEach((b) => b.classList.toggle("active", b.dataset.m === bw.phMetric));
    $("dashBwPhPills").innerHTML = ["all", ...list].map((p) =>
      `<button type="button" class="bw-pill${bw.ph === p ? " active" : ""}" data-ph="${esc(p)}">${esc(bwPhName(p))}</button>`).join("");
    $("dashBwPhChartTitle").textContent = `${bwPgName(bw.phPg)} · ${bwPhName(bw.ph)} · ${bw.produk || "semua produk"}`;

    if (!weeks.length || !list.length) {
      bwShowMsg("dashBwPhMsg", "dashBwPhBody", "Belum ada data PH untuk " + esc(bwPgName(bw.phPg)) + ".");
      return;
    }
    $("dashBwPhMsg").classList.add("hidden"); $("dashBwPhBody").classList.remove("hidden");
    drawChart("dashBwPhChart", bwChartConfig(weeks, weeks.map((w) => bwPhCell(map, bw.phPg, bw.ph, `${w.tahun}|${w.week}`))));
    $("dashBwPhTable").innerHTML = bwTableHtml(weeks,
      ["all", ...list].map((p) => ({ key: p, label: bwPhName(p), get: (k) => bwPhCell(map, bw.phPg, p, k) })), bw.phMetric, bw.ph, "data-ph", "PH");
  }

  async function bwLoadPh() {
    const sb = getClient(), my = ++bw.phSeq;
    const { data, error } = await sb.rpc("box_weight_weekly_ph", { p_year: null, p_produk: bw.produk || null, jumlah_week: BW_WEEKS });
    if (my !== bw.phSeq) return;
    if (error) {
      console.error(error);
      bwShowMsg("dashBwPhMsg", "dashBwPhBody", bwMissing(error)
        ? "Fungsi <b>box_weight_weekly_ph</b> belum ada di Supabase. Jalankan <b>09-box-weight.sql</b> di SQL Editor."
        : "Data PH tidak bisa dimuat: " + esc(error.message));
      return;
    }
    bw.phData = data;
    bwRenderPh();
  }

  async function bwLoad() {
    const sb = getClient(), my = ++bw.seq;
    const { data, error } = await sb.rpc("box_weight_weekly", { p_year: null, p_produk: bw.produk || null, jumlah_week: BW_WEEKS });
    if (my !== bw.seq) return;
    if (error) {
      console.error(error);
      bwShowMsg("dashBwMsg", "dashBwBody", bwMissing(error)
        ? "Fungsi <b>box_weight_weekly</b> belum ada di Supabase. Jalankan <b>09-box-weight.sql</b> di SQL Editor dulu."
        : "Data Box Weight tidak bisa dimuat: " + esc(error.message));
      return;
    }
    const produk = data.produk || [];
    const sel = $("dashBwProduk");
    if (produk.length && (!bw.produk || !produk.includes(bw.produk))) {
      bw.produk = produk.includes("C3A 5KG") ? "C3A 5KG" : produk[0];
      sel.innerHTML = produk.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
      sel.value = bw.produk;
      return bwLoad();                                  // produk baru dipilih: ambil ulang untuk produk itu
    }
    sel.innerHTML = produk.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
    sel.value = bw.produk;
    bw.data = data;
    bwRenderPg();
    bwLoadPh();
  }

  function initBoxWeight() {
    if (!$("dashBwBody")) return;
    if (!getClient()) { bwShowMsg("dashBwMsg", "dashBwBody", "Supabase belum terhubung."); return; }
    $("dashBwProduk").addEventListener("change", (e) => { bw.produk = e.target.value; bwLoad(); });
    $("dashBwPgPills").addEventListener("click", (e) => { const b = e.target.closest("[data-pg]"); if (b) { bw.pg = b.dataset.pg; bwRenderPg(); } });
    $("dashBwMetricPills").addEventListener("click", (e) => { const b = e.target.closest("[data-m]"); if (b) { bw.metric = b.dataset.m; bwRenderPg(); } });
    $("dashBwTable").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-pg]"); if (tr) { bw.pg = tr.dataset.pg; bwRenderPg(); } });
    $("dashBwPhPgPills").addEventListener("click", (e) => { const b = e.target.closest("[data-pg]"); if (b) { bw.phPg = b.dataset.pg; bw.ph = "all"; bwRenderPh(); } });
    $("dashBwPhPills").addEventListener("click", (e) => { const b = e.target.closest("[data-ph]"); if (b) { bw.ph = b.dataset.ph; bwRenderPh(); } });
    $("dashBwPhMetricPills").addEventListener("click", (e) => { const b = e.target.closest("[data-m]"); if (b) { bw.phMetric = b.dataset.m; bwRenderPh(); } });
    $("dashBwPhTable").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-ph]"); if (tr) { bw.ph = tr.dataset.ph; bwRenderPh(); } });
    bwLoad();
  }

  /* ---------- INIT ---------- */
  document.addEventListener("DOMContentLoaded", () => {
    // TODO: data girth (menunggu detail)
    $("heroLoginBtn")?.addEventListener("click", () => $("loginBtn")?.click());
    initHero();
    initSucker();
    initDocs();
    initPropping();
    initCalibration();
    initRecovery();
    initBoxWeight();
  });
})();