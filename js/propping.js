(() => {
  "use strict";

  /* ---------- KONFIGURASI ---------- */
  const PROPPING_TABLE = "propping_data";
  const DOC_BUCKET = "propping-docs";   // nama bucket Storage
  const DOC_FOLDER = "propping";        // folder di dalam bucket
  const HEADER_ROW_DEFAULT = 4;         // baris 5 Excel = index 4
  const INSERT_CHUNK = 500;

  /* Kolom: key = nama kolom di Supabase, aliases = nama header Excel
     (sudah dinormalisasi: huruf kecil, tanpa spasi/simbol). Tanda * = diawali. */
  const PROPPING_COLUMNS = [
    { key: "div",   label: "Div",     type: "text", aliases: ["div"] },
    { key: "pg",    label: "PG",      type: "pg",   aliases: ["pg"] },
    { key: "wilayah", label: "Wilayah", type: "text", aliases: ["wilayah"] },
    { key: "block", label: "Block",   type: "text", aliases: ["block", "blok"] },
    { key: "tanggal", label: "Tanggal", type: "date", aliases: ["tanggal"] },
    { key: "tahun", label: "Tahun",   type: "int",  aliases: ["tahun"] },
    { key: "bulan", label: "Bulan",   type: "text", aliases: ["bulan"] },
    { key: "wk",    label: "WK",      type: "text", aliases: ["wk"] },
    { key: "sample", label: "Sample", type: "int",  aliases: ["sample"] },
    { key: "terproping", label: "Terproping", type: "pct", aliases: ["terproping"] },
    { key: "guying", label: "Guying", type: "pct", aliases: ["guying"] },
    { key: "unproping", label: "Unproping", type: "pct", aliases: ["unproping"] },
    { key: "kedalaman", label: "Kedalaman", type: "pct", aliases: ["kedalaman"] },
    { key: "arah_pemasangan_tepat", label: "Arah Pemasangan Tepat", type: "pct", aliases: ["arahpemasangantepat", "arahpemasangan*"] },
    { key: "ikatan_kenoang", label: "Ikatan Kenoang", type: "pct", aliases: ["ikatankenoang", "ikatankenoa*"] },
    { key: "ikatan_kendor", label: "Ikatan Kendor", type: "pct", aliases: ["ikatankendor", "ikatankend*"] },
    { key: "ikatan_putus", label: "Ikatan Putus", type: "pct", aliases: ["ikatanputus", "ikatanputu*"] },
    { key: "for_bambu", label: "FOR Bambu", type: "pct", aliases: ["forbambu"] },
    { key: "for_daun", label: "FOR Daun", type: "pct", aliases: ["fordaun"] },
    { key: "status_95", label: ">95%", type: "status", aliases: ["95", "status95"] },
    { key: "balance_shoting", label: "Balance Shoting (n-2)", type: "num", aliases: ["balance*"] },
    { key: "nama_mandor", label: "Nama Mandor", type: "text", aliases: ["namamandor", "mandor"] }
  ];

  const REQUIRED_KEYS = ["block", "tanggal"];
  const PG_LIST = ["PG1", "PG2", "PG3", "PG4"];
  const proppingState = { rows: [], year: "all", mode: "all", pg: "all", wilayah: "all", lokasi: "all", week: "all", standar: "all", page: 1, pageSize: 20 };
  let sb = null;
  let staffMode = false;
  let charts = {};

  /* ---------- UTIL ---------- */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const round2 = (n) => Math.round(n * 100) / 100;
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

  /* Client Supabase dibuat di app.js (qcSupabase) */
  function getClient() {
    return typeof qcSupabase !== "undefined" && qcSupabase ? qcSupabase : null;
  }

  function toNumber(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const s = String(v).replace("%", "").replace(/\s/g, "").replace(",", ".");
    if (s === "" || s === "-") return null;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }

  /* Persen: sel Excel berformat % terbaca 0..1 (1 = 100%); teks "92,3%" -> 92.3 */
  function toPct(v) {
    const n = toNumber(v);
    if (n === null) return null;
    if (typeof v === "number" && n >= 0 && n <= 1) return round2(n * 100);
    return round2(n);
  }

  const pad2 = (n) => String(n).padStart(2, "0");

  function toDateText(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") {
      const d = XLSX.SSF.parse_date_code(v);
      return d ? `${pad2(d.d)}/${pad2(d.m)}/${d.y}` : String(v);
    }
    if (v instanceof Date) return `${pad2(v.getDate())}/${pad2(v.getMonth() + 1)}/${v.getFullYear()}`;
    return String(v).trim();
  }

  function convert(col, v) {
    switch (col.type) {
      case "int": { const n = toNumber(v); return n === null ? null : Math.round(n); }
      case "num": return toNumber(v);
      case "pct": return toPct(v);
      case "date": return toDateText(v);
      case "status": case "pg": case "text":
      default: {
        if (v === null || v === undefined) return null;
        const s = String(v).trim();
        return s === "" ? null : s;
      }
    }
  }

  function finishRecord(rec) {
    if (!rec.pg && rec.div && /^PG\d/i.test(rec.div)) rec.pg = rec.div.slice(0, 3).toUpperCase();
    if (rec.pg) rec.pg = String(rec.pg).toUpperCase();
    if (rec.tahun == null && rec.tanggal) {
      const m = String(rec.tanggal).match(/(\d{4})/);
      if (m) rec.tahun = parseInt(m[1], 10);
    }
    return rec;
  }

  const isMeets = (s) => {
    if (!s) return null;
    const t = String(s).toLowerCase();
    if (t.startsWith("tidak")) return false;
    return t.includes("memenuhi");
  };

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
  /* ---------- LOAD DATA ---------- */
  async function loadPropping() {
    const all = [];
    const step = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await sb.from(PROPPING_TABLE).select("*")
        .order("id", { ascending: true }).range(from, from + step - 1);
      if (error) throw error;
      all.push(...data);
      if (data.length < step) break;
      from += step;
    }
    proppingState.rows = all;
  }

  const trim = (v) => String(v ?? "").trim();

  /* Filter tabel yang saling terhubung: PG -> Wilayah -> Lokasi -> Week -> Standar.
     Pilihan tiap filter hanya berisi data yang cocok dengan Tahun dan filter sebelumnya. */
  const TABLE_FILTERS = [
    { id: "pgFilter", key: "pg", all: "Semua PG", field: (r) => r.pg },
    { id: "wilayahFilter", key: "wilayah", all: "Semua Wilayah", field: (r) => r.wilayah },
    { id: "lokasiFilter", key: "lokasi", all: "Semua Lokasi", field: (r) => r.block, text: true, list: "lokasiList" },
    { id: "weekFilter", key: "week", all: "Semua Week", field: (r) => r.wk,
      sort: (a, b) => (parseWeek(a)?.key ?? 0) - (parseWeek(b)?.key ?? 0) },
    { id: "standardFilter", key: "standar", all: "Semua", field: (r) => r.status_95 }
  ];

  const byYear = (r) => proppingState.year === "all" || String(r.tahun) === String(proppingState.year);

  /* cocokkan satu baris dengan satu filter; filter "text" (Lokasi) = mengandung teks yang diketik */
  const matchFilter = (f, r) => {
    const want = proppingState[f.key];
    if (want === "all") return true;
    const v = trim(f.field(r));
    return f.text ? v.toLowerCase().includes(want.toLowerCase()) : v === want;
  };

  function updateTableFilters() {
    const st = proppingState;
    let rows = st.rows.filter(byYear);
    TABLE_FILTERS.forEach((f) => {
      const values = [...new Set(rows.map((r) => trim(f.field(r))).filter(Boolean))]
        .sort(f.sort || ((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })));
      const sel = $(f.id);
      
      if (f.text) {                                          // kotak ketik + daftar saran
        $(f.list).innerHTML = values.map((v) => `<option value="${esc(v)}"></option>`).join("");
        const shown = st[f.key] === "all" ? "" : st[f.key];
        if (trim(sel.value) !== shown) sel.value = shown;      // jangan mengganggu teks yang sedang diketik
      } else {
        sel.innerHTML = `<option value="all">${f.all}</option>` +
          values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
        if (!values.includes(st[f.key])) st[f.key] = "all";   // pilihan lama tidak cocok lagi -> kembali ke "Semua"
        sel.value = st[f.key];
      }
      if (st[f.key] !== "all") rows = rows.filter((r) => matchFilter(f, r));
    });
  }

  function filteredRows() {
    return proppingState.rows.filter((r) => byYear(r) && TABLE_FILTERS.every((f) => matchFilter(f, r)));
  }

  function fillYearFilter() {
    const sel = $("yearFilter");
    const years = [...new Set(proppingState.rows.map((r) => r.tahun).filter((v) => v != null))].sort((a, b) => b - a);
    sel.innerHTML = '<option value="all">Semua Tahun</option>' +
      years.map((y) => `<option value="${y}">${y}</option>`).join("");
    if (years.map(String).includes(String(proppingState.year))) sel.value = proppingState.year;
    else { proppingState.year = "all"; sel.value = "all"; }
  }

  /* ---------- GRAFIK ---------- */
  const STD = 95;
  const MONTH_NAMES = ["", "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  /* Palet sama dengan grafik Excel (urut Wil 1 s/d Wil 11) */
  const SERIES_COLORS = [
    "#156082", "#E97132", "#196B24", "#0F9ED5", "#A02B93", "#4EA72E",
    "#0B3A53", "#9C4A12", "#0E3B15", "#0A6C8C", "#5E1B56"
  ];

  const avg = (list) => {
    const v = list.filter(Number.isFinite);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };

  /* Kolom WK di Excel mis. "126" = minggu 1 tahun '26 ("5225" = minggu 52 tahun '25).
     Bentuk "1'26" juga dikenali. Kalau format WK-mu beda, cukup ubah fungsi ini. */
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

  /* Kolom Bulan mis. "Jan'26" -> urut berdasarkan tahun + bulan */
  function parseMonth(r) {
    const m = MONTHS[String(r.bulan || "").slice(0, 3).toLowerCase()];
    if (!m) return null;
    const y = String(r.bulan).match(/['’]\s*(\d{2})\b/);
    const year = y ? 2000 + +y[1] : r.tahun;
    if (!year) return null;
    return { key: year * 100 + m, label: `${MONTH_NAMES[m]}'${String(year).slice(-2)}` };
  }

  function lastPeriods(rows, field, n = 5) {
    const map = new Map();
    rows.forEach((r) => { const p = r[field]; if (p) map.set(p.key, p.label); });
    return [...map.entries()].sort((a, b) => a[0] - b[0]).slice(-n).map(([key, label]) => ({ key, label }));
  }

  function destroyChart(id) {
    if (charts[id]) { try { charts[id].destroy(); } catch (e) { /* abaikan */ } delete charts[id]; }
  }

  function drawChart(id, config) {
    destroyChart(id);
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
    id: "proppingMinAvgLabels",
    afterDatasetsDraw(chart) {
      const ctx = chart.ctx, area = chart.chartArea;
      ctx.save();
      ctx.font = "600 11px sans-serif";
      ctx.textAlign = "center";
      chart.data.datasets.forEach((ds, i) => {
        if (!chart.isDatasetVisible(i)) return;
        const meta = chart.getDatasetMeta(i);
        meta.data.forEach((pt, idx) => {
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

  /* Grafik 1: batang menyatu per periode (gaya Excel) + garis Std 95% */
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

  /* Grafik 2: Minimum & Average per PG, 5 week terakhir */
  function renderMinAvg(rows) {
    const periods = lastPeriods(rows, "_w", 5);
    $("proppingMinAvgEmpty").classList.toggle("hidden", periods.length > 0);
    $("proppingMinAvgGrid").classList.toggle("hidden", !periods.length);

    PG_LIST.forEach((pg) => {
      const id = `proppingMinAvg${pg}`;
      if (!periods.length) return destroyChart(id);

      const sub = rows.filter((r) => r.pg === pg);
      const at = (p) => sub.filter((r) => r._w?.key === p.key).map((r) => r.terproping).filter(Number.isFinite);

      drawChart(id, {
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

  /* Grafik 3: maks. 10 Block dengan rata-rata Terproping < 95% pada week terbaru, per PG */
  function renderLocationReject(rows) {
    const latest = lastPeriods(rows, "_w", 1)[0];
    $("proppingLocationEmpty").classList.toggle("hidden", !!latest);
    $("proppingLocationGrid").classList.toggle("hidden", !latest);
    $("proppingLocationInfo").textContent = latest ? `Week terbaru: ${latest.label}` : "Week terbaru: -";

    PG_LIST.forEach((pg) => {
      const id = `proppingLocationRejectPG${pg.slice(2)}`;
      const note = $(`proppingLocationNote${pg}`);
      destroyChart(id);
      note.classList.add("hidden");
      if (!latest) return;

      const byBlock = new Map();
      rows.filter((r) => r.pg === pg && r._w?.key === latest.key && r.block && Number.isFinite(r.terproping))
        .forEach((r) => {
          if (!byBlock.has(r.block)) byBlock.set(r.block, []);
          byBlock.get(r.block).push(r.terproping);
        });

      const rejected = [...byBlock.entries()]
        .map(([block, v]) => ({ block, value: avg(v) }))
        .filter((x) => x.value < STD)
        .sort((a, b) => a.value - b.value)
        .slice(0, 10);

      if (!rejected.length) {
        note.textContent = byBlock.size
          ? "✅ Semua block memenuhi standar pada week ini."
          : "Tidak ada data pada week ini.";
        note.classList.remove("hidden");
        return;
      }

      drawChart(id, {
        type: "bar",
        data: {
          labels: rejected.map((x) => x.block),
          datasets: [{ label: "Terproping", data: rejected.map((x) => x.value),
            backgroundColor: "#c84646", borderColor: "#a43a43", borderWidth: 1,
            barPercentage: 0.55, categoryPercentage: 0.65, maxBarThickness: 35 }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          scales: {
            y: { min: 0, max: 100, ticks: pctTicks, title: { display: true, text: "Terproping (%)" } },
            x: { title: { display: true, text: "Block" } }
          },
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (c) => `Terproping: ${c.parsed.y.toFixed(2)}%` } }
          }
        }
      });
    });
  }

  /* Grafik hanya mengikuti filter Tahun (dan Tampilan Grafik untuk kartu Terproping) */
  function renderChart() {
    const { year, mode } = proppingState;
    const rows = proppingState.rows
      .filter((r) => year === "all" || String(r.tahun) === String(year))
      .map((r) => ({ ...r, _m: parseMonth(r), _w: parseWeek(r.wk) }));

    const modeText = mode === "pg" ? "PG" : mode === "wilayah" ? "Wilayah" : "Semua";
    $("proppingChartInfo").textContent = `Filter: ${year === "all" ? "Semua Tahun" : year} • ${modeText}`;

    const cards = [
      { card: "chartCardPGMonthly", canvas: "proppingPGMonthlyChart", group: "pg", field: "_m", mode: "pg" },
      { card: "chartCardPGWeekly", canvas: "proppingPGWeeklyChart", group: "pg", field: "_w", mode: "pg" },
      { card: "chartCardWilayahMonthly", canvas: "proppingWilayahMonthlyChart", group: "wilayah", field: "_m", mode: "wilayah" },
      { card: "chartCardWilayahWeekly", canvas: "proppingWilayahWeeklyChart", group: "wilayah", field: "_w", mode: "wilayah" }
    ];

    const hasRows = rows.length > 0;
    $("proppingChartEmpty").classList.toggle("hidden", hasRows);
    $("proppingChartGrid").classList.toggle("hidden", !hasRows);

    cards.forEach((c) => {
      const visible = hasRows && (mode === "all" || mode === c.mode);
      $(c.card).classList.toggle("hidden", !visible);
      if (!visible) return destroyChart(c.canvas);
      const periods = lastPeriods(rows, c.field, 5);
      drawTerproping(c.canvas, rows, c.field, c.group, periods);
    });

    if (!hasRows) {
      PG_LIST.forEach((pg) => { destroyChart(`proppingMinAvg${pg}`); destroyChart(`proppingLocationRejectPG${pg.slice(2)}`); });
    }
    renderMinAvg(rows);
    renderLocationReject(rows);
  }

  /* ---------- TABEL ---------- */
  const fmtPct = (v) => v == null ? "-" : (Math.round(v * 10) / 10).toString().replace(".", ",") + "%";

  function cellHtml(col, r) {
    const v = r[col.key];
    if (col.type === "pct") return fmtPct(v);
    if (v === null || v === undefined || v === "") return "-";
    if (col.type === "status") {
      const ok = isMeets(v);
      const style = ok ? "background:#eaf6ef;color:#185a39" : "background:#fff0f0;color:#a43a43";
      return `<span style="${style};padding:3px 9px;border-radius:99px;font-weight:700">${esc(v)}</span>`;
    }
    return esc(v);
  }

  function renderTable() {
    const rows = filteredRows();
    const st = proppingState;
    $("proppingRecordCount").textContent = rows.length.toLocaleString("id-ID");

    $("proppingTableHead").innerHTML =
      PROPPING_COLUMNS.map((c) => `<th>${esc(c.label)}</th>`).join("") +
      (staffMode ? "<th>Aksi</th>" : "");

    const colSpan = PROPPING_COLUMNS.length + (staffMode ? 1 : 0);
    const body = $("proppingTableBody");

    if (!rows.length) {
      body.innerHTML = `<tr><td class="table-empty" colspan="${colSpan}">Belum ada data.</td></tr>`;
      $("proppingPagination").innerHTML = "";
      return;
    }

    const totalPages = Math.max(1, Math.ceil(rows.length / st.pageSize));
    if (st.page > totalPages) st.page = totalPages;
    const start = (st.page - 1) * st.pageSize;

    body.innerHTML = rows.slice(start, start + st.pageSize).map((r) =>
      "<tr>" + PROPPING_COLUMNS.map((c) => `<td>${cellHtml(c, r)}</td>`).join("") +
      (staffMode ? `<td><button class="icon-btn delete-btn" data-del="${r.id}">🗑 Hapus</button></td>` : "") +
      "</tr>").join("");

    renderPagination(totalPages);
  }

  function renderPagination(total) {
    const cur = proppingState.page;
    const box = $("proppingPagination");
    if (total <= 1) { box.innerHTML = ""; return; }
    let from = Math.max(1, cur - 2), to = Math.min(total, cur + 2);
    let html = `<button data-page="${cur - 1}" ${cur === 1 ? "disabled" : ""}>‹</button>`;
    if (from > 1) html += `<button data-page="1">1</button>${from > 2 ? "<span>…</span>" : ""}`;
    for (let p = from; p <= to; p++) html += `<button data-page="${p}" class="${p === cur ? "active" : ""}">${p}</button>`;
    if (to < total) html += `${to < total - 1 ? "<span>…</span>" : ""}<button data-page="${total}">${total}</button>`;
    html += `<button data-page="${cur + 1}" ${cur === total ? "disabled" : ""}>›</button>`;
    box.innerHTML = html;
  }

  function refreshView() { updateTableFilters(); renderChart(); renderTable(); }

  /* ---------- UPLOAD EXCEL ---------- */
  function pickSheet(wb) {
    const names = wb.SheetNames;
    return names.find((n) => ["proping", "propping"].includes(norm(n))) ||
      names.find((n) => /prop{1,2}ing/i.test(n)) || names[0];
  }

  function matchIndex(col, headers) {
    for (const a of col.aliases) {
      const idx = a.endsWith("*")
        ? headers.findIndex((h) => h.startsWith(a.slice(0, -1)))
        : headers.indexOf(a);
      if (idx !== -1) return idx;
    }
    return -1;
  }

  function parseWorkbook(wb) {
    const sheetName = pickSheet(wb);
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null, raw: true });

    // Cari baris header (default baris 5); auto-deteksi bila bergeser
    let hr = HEADER_ROW_DEFAULT;
    const looksLikeHeader = (row) => {
      const h = (row || []).map(norm);
      return h.includes("block") && h.includes("tanggal");
    };
    if (!looksLikeHeader(aoa[hr])) {
      const found = aoa.slice(0, 20).findIndex(looksLikeHeader);
      if (found === -1) throw new Error("Header (kolom Block & Tanggal) tidak ditemukan di 20 baris pertama.");
      hr = found;
    }

    const rawHeaders = (aoa[hr] || []).map((h) => (h == null ? "" : String(h).replace(/\s+/g, " ").trim()));
    const normHeaders = rawHeaders.map(norm);
    const idxMap = PROPPING_COLUMNS.map((c) => matchIndex(c, normHeaders));

    const missing = PROPPING_COLUMNS.filter((c, i) => idxMap[i] === -1 && REQUIRED_KEYS.includes(c.key));
    if (missing.length) throw new Error("Kolom wajib tidak ditemukan: " + missing.map((c) => c.label).join(", "));

    const usedHeaders = rawHeaders.filter(Boolean);
    const records = [];
    for (let r = hr + 1; r < aoa.length; r++) {
      const row = aoa[r];
      if (!row) continue;
      const rec = {};
      PROPPING_COLUMNS.forEach((c, i) => {
        rec[c.key] = idxMap[i] === -1 ? null : convert(c, row[idxMap[i]]);
      });
      if (!rec.block && !rec.div && !rec.pg) continue;   // baris kosong / total
      finishRecord(rec);

      const raw = {};
      rawHeaders.forEach((h, i) => { if (h) raw[h] = row[i] ?? null; });
      rec.row_data = raw;
      rec.headers = usedHeaders;
      records.push(rec);
    }
    return { sheetName, records };
  }

  async function insertChunks(records, onProgress) {
    for (let i = 0; i < records.length; i += INSERT_CHUNK) {
      const { error } = await sb.from(PROPPING_TABLE).insert(records.slice(i, i + INSERT_CHUNK));
      if (error) throw error;
      onProgress?.(Math.min(i + INSERT_CHUNK, records.length), records.length);
    }
  }

  async function handleExcel(file) {
    const btn = $("proppingUploadBtn");
    const label = btn.textContent;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const { sheetName, records } = parseWorkbook(wb);
      if (!records.length) { alert("Tidak ada baris data yang bisa dibaca."); return; }

      if (!confirm(`Ditemukan ${records.length} baris di sheet "${sheetName}".\nLanjut upload?`)) return;

      let replace = false;
      if (proppingState.rows.length) {
        replace = confirm(`Di database sudah ada ${proppingState.rows.length} baris.\n\nOK = HAPUS data lama lalu ganti dengan file ini\nCancel = TAMBAHKAN di bawah data lama`);
      }

      btn.disabled = true;
      if (replace) {
        btn.textContent = "Menghapus data lama...";
        const { error } = await sb.from(PROPPING_TABLE).delete().gte("id", 0);
        if (error) throw error;
      }
      await insertChunks(records, (n, t) => { btn.textContent = `Upload ${n}/${t}...`; });

      await loadPropping();
      fillYearFilter();
      proppingState.page = 1;
      refreshView();
      alert(`Berhasil upload ${records.length} baris.`);
    } catch (err) {
      console.error(err);
      alert("Upload gagal: " + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = label;
      $("proppingExcelInput").value = "";
    }
  }

  /* ---------- INPUT MANUAL ---------- */
  function buildManualForm() {
    $("proppingManualFields").innerHTML = PROPPING_COLUMNS.map((c) => {
      const id = "pm_" + c.key;
      const req = REQUIRED_KEYS.includes(c.key) || c.key === "pg" ? "required" : "";
      let input;
      if (c.type === "pg") {
        input = `<select id="${id}" ${req}><option value="">Pilih PG</option>${PG_LIST.map((p) => `<option>${p}</option>`).join("")}</select>`;
      } else if (c.type === "status") {
        input = `<select id="${id}"><option value="">-</option><option>Memenuhi Standar</option><option>Tidak Memenuhi Standar</option></select>`;
      } else if (c.type === "date") {
        input = `<input id="${id}" type="date" ${req}>`;
      } else if (c.type === "pct") {
        input = `<input id="${id}" type="number" step="any" min="0" max="100">`;
      } else if (c.type === "int" || c.type === "num") {
        input = `<input id="${id}" type="number" step="any">`;
      } else {
        input = `<input id="${id}" type="text" ${req}>`;
      }
      const suffix = c.type === "pct" ? " (%)" : "";
      return `<label for="${id}">${esc(c.label)}${suffix}${req ? " *" : ""}</label>${input}`;
    }).join("");
  }

  function openManual() { $("proppingManualModal").classList.remove("hidden"); }
  function closeManual() { $("proppingManualModal").classList.add("hidden"); }

  async function saveManual(e) {
    e.preventDefault();
    const rec = {};
    PROPPING_COLUMNS.forEach((c) => {
      let v = $("pm_" + c.key).value;
      if (c.type === "date" && v) { const [y, m, d] = v.split("-"); v = `${d}/${m}/${y}`; }
      rec[c.key] = v === "" ? null : convert(c, v);
    });
    finishRecord(rec);
    rec.row_data = { ...rec };
    rec.headers = PROPPING_COLUMNS.map((c) => c.label);

    const { error } = await sb.from(PROPPING_TABLE).insert(rec);
    if (error) { alert("Gagal menyimpan: " + error.message); return; }
    $("proppingManualForm").reset();
    closeManual();
    await loadPropping();
    fillYearFilter();
    refreshView();
  }

  async function deleteRow(id) {
    if (!confirm("Hapus data ini?")) return;
    const { error } = await sb.from(PROPPING_TABLE).delete().eq("id", id);
    if (error) { alert("Gagal menghapus: " + error.message); return; }
    proppingState.rows = proppingState.rows.filter((r) => String(r.id) !== String(id));
    fillYearFilter();
    refreshView();
  }

  /* ---------- STAFF / LOGIN (dikelola app.js) ---------- */
  // app.js yang menampilkan tombol .staff-only dan mengirim event "auth-changed"
  let ready = false;
  document.addEventListener("auth-changed", (e) => {
    staffMode = !!e.detail?.isStaff;
    if (!ready) return;
    renderTable();
  });

  /* ---------- INIT ---------- */
  document.addEventListener("DOMContentLoaded", async () => {
    sb = getClient();
    if (!sb) {
      $("proppingTableBody").innerHTML =
        '<tr><td class="table-empty">Client Supabase (qcSupabase) tidak ditemukan. Pastikan app.js dimuat sebelum propping.js.</td></tr>';
      console.error("propping.js: client Supabase tidak ditemukan");
      return;
    }

    buildManualForm();

    // Filter
    const st = proppingState;

    // Filter atas: Tahun -> grafik + tabel | Propping (Semua/PG/Wilayah) -> hanya grafik
    $("yearFilter").addEventListener("change", (e) => { st.year = e.target.value; st.page = 1; refreshView(); });
    $("modeFilter").addEventListener("change", (e) => { st.mode = e.target.value; renderChart(); });
    $("resetFilters").addEventListener("click", () => {
      st.year = "all"; st.mode = "all"; st.page = 1;
      $("yearFilter").value = "all"; $("modeFilter").value = "all";
      refreshView();
    });

    // Filter tabel (saling terhubung) -> hanya tabel
    TABLE_FILTERS.forEach((f) => {
      const apply = (value) => { st[f.key] = value; st.page = 1; updateTableFilters(); renderTable(); };
      let timer;
      if (f.text) {                                            // Lokasi: bisa diketik
        $(f.id).addEventListener("input", (e) => {
          clearTimeout(timer);
          timer = setTimeout(() => apply(e.target.value.trim() || "all"), 250);
        });
      } else {
        $(f.id).addEventListener("change", (e) => apply(e.target.value));
      }
    });
    $("tableReset").addEventListener("click", () => {
      TABLE_FILTERS.forEach((f) => { st[f.key] = "all"; });
      st.page = 1;
      updateTableFilters();
      renderTable();
    });

    // Tabel: paginasi & hapus
    $("proppingPagination").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-page]");
      if (!b || b.disabled) return;
      proppingState.page = parseInt(b.dataset.page, 10);
      renderTable();
      document.querySelector(".table-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("proppingTableBody").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-del]");
      if (b) deleteRow(b.dataset.del);
    });

    // Upload Excel & input manual
    $("proppingUploadBtn").addEventListener("click", () => $("proppingExcelInput").click());
    $("proppingExcelInput").addEventListener("change", (e) => { if (e.target.files[0]) handleExcel(e.target.files[0]); });
    $("proppingAddBtn").addEventListener("click", openManual);
    document.querySelectorAll("[data-close-manual]").forEach((el) => el.addEventListener("click", closeManual));
    $("proppingManualForm").addEventListener("submit", saveManual);

    // Dokumentasi (dengan keterangan foto)
    createDocGallery({ gridId: "proppingDocGrid", btnId: "proppingDocUploadBtn", inputId: "proppingDocInput",
      bucket: DOC_BUCKET, folder: DOC_FOLDER, label: "Propping" });

    staffMode = typeof isStaff !== "undefined" ? isStaff : false;   // isStaff dari app.js

    try {
      await loadPropping();
      fillYearFilter();
      refreshView();
    } catch (err) {
      console.error(err);
      $("proppingTableBody").innerHTML =
        `<tr><td class="table-empty">Gagal memuat data: ${esc(err.message || err)}</td></tr>`;
    }
    ready = true;
  });
})();