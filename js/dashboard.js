/* =====================================================
   dashboard.js
   Halaman Dashboard: Girth, Sucker, Propping.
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
          y: { min: 0, max: 120, ticks: { stepSize: 20, callback: (v) => v + "%" } },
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
        .select("pg,lokasi,status,umur,week,tahun,bulan,kebersihan_sucker_pruning,jumlah_sucker," + QUARTAL_COLS)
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
      const cell = (item.u[r.umur] ||= { k: [], j: [] });
      if (Number.isFinite(r.kebersihan_sucker_pruning)) cell.k.push(+r.kebersihan_sucker_pruning);
      if (Number.isFinite(r.jumlah_sucker)) cell.j.push(+r.jumlah_sucker);
    });

    const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const cells = (item) =>
      umurs.map((u) => mean(item.u[u]?.k || [])).map((v) => `<td style="${sucColor(v)}">${v == null ? "" : fmtP(v)}</td>`).join("") +
      umurs.map((u) => mean(item.u[u]?.j || [])).map((v) => `<td>${v == null ? "" : v.toFixed(1).replace(".", ",")}</td>`).join("");

    head.innerHTML =
      `<tr><th rowspan="2">Status</th><th rowspan="2">PG</th><th rowspan="2">Lokasi</th>
        <th colspan="${umurs.length}">Rata-rata % Kebersihan Sucker per Umur Tanaman</th>
        <th colspan="${umurs.length}">Rata-rata Jumlah Sucker per Umur Tanaman</th></tr>
       <tr>${umurs.map((u) => `<th>${u}</th>`).join("")}${umurs.map((u) => `<th>${u}</th>`).join("")}</tr>`;

    const list = [...locs.values()].sort((a, b) =>
      a.pg.localeCompare(b.pg) || String(a.lokasi).localeCompare(String(b.lokasi), undefined, { numeric: true }));
    body.innerHTML = list.length
      ? list.map((l) => `<tr><td>${esc(l.status || "-")}</td><td>${esc(l.pg)}</td><td>${esc(l.lokasi)}</td>${cells(l)}</tr>`).join("")
      : `<tr><td class="table-empty" colspan="${3 + umurs.length * 2}">Belum ada data sucker.</td></tr>`;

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
     Sucker   : bucket agronomi-docs, folder sucker
     Propping : bucket propping-docs, folder propping (sama dengan halaman Propping, jadi fotonya sama) */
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
    createDocs({ prefix: "dashSucker", bucket: "agronomi-docs", folder: "sucker", label: "Sucker" });
    createDocs({ prefix: "dashPropping", bucket: "propping-docs", folder: "propping", label: "Propping" });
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

  /* ---------- INIT ---------- */
  document.addEventListener("DOMContentLoaded", () => {
    // TODO: data girth (menunggu detail)
    $("heroLoginBtn")?.addEventListener("click", () => $("loginBtn")?.click());
    initHero();
    initSucker();
    initDocs();
    initPropping();
  });
})();