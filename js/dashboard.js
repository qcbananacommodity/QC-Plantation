/* =====================================================
   dashboard.js
   Halaman Dashboard: Girth, Sucker, Propping.
   - Propping: grafik Terproping (weekly PG) + Minimum & Average (5 week terakhir)
   - Girth & Sucker: masih kerangka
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

  /* ---------- INIT ---------- */
  document.addEventListener("DOMContentLoaded", () => {
    // TODO: ambil data girth & sucker dari Supabase lalu gambar grafik (Chart.js)
    initPropping();
  });
})();