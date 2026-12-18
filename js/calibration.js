/* =====================================================
   CALIBRATION HAND ATAS (semua PG dalam satu halaman)
   - Filter Tahun + PG di atas -> grafik UC / Good Call / OC + tabel ukuran di sampingnya
   - Blok per PH (dropdown PH milik PG itu) dengan grafik & tabel yang sama
   - Tabel data (filter PH, Lokasi, Week) + upload Excel (petugas)
   Excel: sheet "ALL PG". Ukuran: s0 = <=35, s1..s15 = 36..50, s16 = >=51
   UC = s0..s7 | Good Call = s8..s11 (43-46) | OC = s12..s16
===================================================== */
(() => {
  "use strict";

  const TABLE = "calibration_data";
  const WEEKS = 5;
  const PAGE_SIZE = 20;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad2 = (n) => String(n).padStart(2, "0");
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const client = () => (typeof qcSupabase !== "undefined" && qcSupabase ? qcSupabase : null);
  const fmtPct = (v) => `${v.toFixed(1).replace(".", ",")}%`;
  /* ---------- ATURAN PH (disamakan dengan calibration_1.js) ----------
     - Daftar PH per PG tetap. PH 40 dan PH 107 sekarang hanya milik PG2 (sudah pindah dari PG1).
     - PH_OWNER: grafik PH milik satu PG memuat SEMUA buah yang diproses di PH itu,
       termasuk buah dari lokasi panen PG lain (PH 40 dan PH 107 milik PG2). Grafik PG tetap per lokasi panen. */
  const PH_BY_PG = {
    PG1: ["8", "12", "14"],
    PG2: ["40", "107"],
    PG3: ["520", "529", "533", "541", "549", "588"],
    PG4: ["03", "04", "05"]
  };
  const PH_OWNER = { "40": "PG2", "107": "PG2" };
  // kunci PH: buang spasi & awalan "PH"; angka tanpa nol di depan dirapikan ("PH 107" / "107" -> "107", "PH03" -> "03")
  const phKey = (p) => {
    const t = String(p ?? "").toUpperCase().replace(/\s+/g, "").replace(/^PH/, "");
    return /^\d+$/.test(t) ? (t.startsWith("0") ? t : String(Number(t))) : t;
  };
  const phLabel = (ph) => { const k = phKey(ph); return /^0\d/.test(k) ? "PH" + k : /^\d/.test(k) ? "PH " + k : String(ph); };

  /* ---------- KOLOM TABEL DATA ---------- */
  const SIZE_LABELS = ["≤35", ...Array.from({ length: 15 }, (_, i) => String(36 + i)), "≥51"];
  const COLS = [
    { key: "tanggal", label: "Tanggal", type: "date" },
    { key: "week", label: "Week" },
    { key: "wilayah", label: "Wilayah" },
    { key: "pg", label: "PG" },
    { key: "lokasi", label: "Lokasi" },
    { key: "ph", label: "PH" },
    { key: "status", label: "Status" },
    { key: "umur", label: "Umur" },
    { key: "clone", label: "Clone" },
    { key: "mandor", label: "Mandor Panen" },
    ...SIZE_LABELS.map((l, i) => ({ key: "s" + i, label: l, num: true })),
    { key: "total", label: "Total", num: true }
  ];
  const TEXT_LEFT = 10;   // 10 kolom pertama rata kiri

  const state = { year: "all", pg: "PG1", ph: "", tPh: "all", tWeek: "all", q: "", page: 1, total: 0, seq: 0, sum: null };

  /* ---------- HITUNG KATEGORI ---------- */
  const sumRange = (s, a, b) => s.slice(a, b + 1).reduce((x, y) => x + (Number(y) || 0), 0);
  function categories(s) {
    const uc = sumRange(s, 0, 7), good = sumRange(s, 8, 11), oc = sumRange(s, 12, 16);
    const t = uc + good + oc;
    return { total: t, uc: t ? (uc / t) * 100 : 0, good: t ? (good / t) * 100 : 0, oc: t ? (oc / t) * 100 : 0 };
  }

  /* ---------- GRAFIK ---------- */
  const valueLabels = (rotate, size) => ({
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
          if (rotate) { ctx.save(); ctx.translate(x, y - 5); ctx.rotate(-Math.PI / 2); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(fmtPct(v), 0, 0); ctx.restore(); }
          else { ctx.textAlign = "center"; ctx.textBaseline = "bottom"; ctx.fillText(fmtPct(v), x, y - 5); }
        });
      });
      ctx.restore();
    }
  });

  function chartConfig(labels, cats) {
    const narrow = window.innerWidth < 600;
    const ds = (label, key, color) => ({ label, data: cats.map((c) => (c.total ? c[key] : null)), backgroundColor: color, borderRadius: 6, borderSkipped: false });
    return {
      type: "bar",
      data: { labels, datasets: [ds("UC", "uc", "#e9bf50"), ds("Good Call", "good", "#247447"), ds("OC", "oc", "#e53935")] },
      plugins: [valueLabels(narrow, narrow ? 9 : 11)],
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

  function draw(canvasId, emptyId, labels, cats) {
    const canvas = $(canvasId), empty = $(emptyId);
    if (!canvas || typeof Chart === "undefined") return;
    const old = Chart.getChart(canvas);
    if (old) old.destroy();
    const has = cats.some((c) => c.total > 0);
    canvas.style.display = has ? "" : "none";
    if (empty) empty.style.display = has ? "none" : "block";
    if (has) new Chart(canvas, chartConfig(labels, cats));
  }

  /* ---------- TABEL UKURAN (di samping grafik) ---------- */
  const SIZE_ROWS = [{ label: "< 36", idx: 0 }, ...Array.from({ length: 15 }, (_, i) => ({ label: String(36 + i), idx: i + 1 })), { label: "50>", idx: 16 }];

  function sizeTable(boxId, labels, sArrays) {
    const box = $(boxId);
    if (!box) return;
    const ok = sArrays.some((s) => s && sumRange(s, 0, 16) > 0);
    if (!ok) { box.innerHTML = '<div class="empty-box">Belum ada data.</div>'; return; }
    const tot = sArrays.map((s) => (s ? sumRange(s, 0, 16) : 0));
    const pct = (i, v) => (tot[i] ? (v / tot[i]) * 100 : 0);
    const rows = SIZE_ROWS.map((r) => `<tr><th>${r.label}</th>${sArrays.map((s, i) =>
      `<td>${s && Number(s[r.idx]) > 0 ? fmtPct(pct(i, Number(s[r.idx]))) : ""}</td>`).join("")}</tr>`).join("");
    const cat = (label, cls, fn) => `<tr class="cal-t-sum ${cls}"><th>${label}</th>${sArrays.map((s, i) => `<td>${tot[i] ? fn(s, i) : ""}</td>`).join("")}</tr>`;
    box.innerHTML = `<table class="cal-table">
      <thead><tr><th>Cal/Week</th>${labels.map((l) => `<th>${esc(l)}</th>`).join("")}</tr></thead>
      <tbody>${rows}
        ${cat("Total", "cal-t-total", () => "100%")}
        ${cat("Good Cal", "cal-t-good", (s, i) => fmtPct(pct(i, sumRange(s, 8, 11))))}
        ${cat("UC", "cal-t-uc", (s, i) => fmtPct(pct(i, sumRange(s, 0, 7))))}
        ${cat("OC", "cal-t-oc", (s, i) => fmtPct(pct(i, sumRange(s, 12, 16))))}
      </tbody></table>`;
  }

  /* ---------- RINGKASAN (grafik PG + PH) ---------- */
  function injectStyle() {
    if ($("calStyle")) return;
    const st = document.createElement("style");
    st.id = "calStyle";
    st.textContent = `
      .cal-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px}
      @media (max-width:1000px){.cal-row{grid-template-columns:minmax(0,1fr)}}
      .cal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:6px}
      .cal-head h3{margin:0}
      .cal-ph-filter{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:800;color:#52645a}
      .cal-ph-filter select{border:1px solid #ccd9d1;border-radius:99px;padding:8px 12px;background:#fff;color:#183026;font-size:13px;min-width:120px}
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
      .cal-chart-box{height:340px;position:relative}
      .cal-empty-msg{display:none;padding:40px 10px;text-align:center;color:#718078}
      .cal-note{font-size:11px;color:#718078;margin:0 0 8px}
    `;
    document.head.appendChild(st);
  }

  const weekLabels = (weeks) => {
    const maxY = Math.max(...weeks.map((w) => w.tahun));
    return weeks.map((w) => (w.tahun === maxY ? `Week ${w.week}` : `${String(w.tahun).slice(-2)}' ${w.week}`));
  };

  function showSummaryMessage(html) {
    ["calPgBox", "calPhBox"].forEach((id) => { const b = $(id); if (b) b.classList.add("hidden"); });
    const m = $("calSummaryMsg");
    m.innerHTML = html;
    m.classList.remove("hidden");
  }

  async function loadSummary() {
    const sb = client();
    const my = ++state.seq;
    const { data, error } = await sb.rpc("get_calibration", {
      p_pg: state.pg, p_year: state.year === "all" ? null : +state.year, jumlah_week: WEEKS
    });
    if (my !== state.seq) return;
    if (error) {
      console.error(error);
      const missing = error.code === "PGRST202" || error.code === "42883" || /function|schema cache/i.test(error.message || "");
      showSummaryMessage(missing
        ? "Fungsi <b>get_calibration</b> belum ada di Supabase. Jalankan <b>08-calibration.sql</b> di SQL Editor dulu."
        : "Data Calibration tidak bisa dimuat: " + esc(error.message));
      return;
    }
    $("calSummaryMsg").classList.add("hidden");
    $("calPgBox").classList.remove("hidden");
    state.sum = data;
    renderPg();
    renderPhSelect();
  }

  /* 5 week TERAKHIR YANG ADA DATANYA untuk satu seri (PG atau PH), bukan 5 week terakhir global.
     filter(q) menambahkan syarat pg / ph pada query. Hasil: week urut naik + array ukuran s0..s16 per week. */
  const SCOLS = Array.from({ length: 17 }, (_, i) => "s" + i);
  async function fetchLastWeeks(filter) {
    const sb = client(), out = new Map(), step = 1000;
    let from = 0, done = false;
    while (!done) {
      let q = sb.from(TABLE).select(["tahun", "week", ...SCOLS].join(","));
      q = filter(q).not("week", "is", null).not("tahun", "is", null);
      if (state.year !== "all") q = q.eq("tahun", +state.year);
      const { data, error } = await q.order("tahun", { ascending: false }).order("week", { ascending: false })
        .order("id", { ascending: true }).range(from, from + step - 1);
      if (error) throw error;
      for (const r of data) {
        const k = `${r.tahun}|${r.week}`;
        let e = out.get(k);
        if (!e) {
          if (out.size >= WEEKS) { done = true; break; }       // week ke-6 sudah muncul: 5 week terakhir lengkap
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

  const phVariants = (key) => [...new Set([key, "PH" + key, "PH " + key])];

  let pgSeq = 0;
  async function renderPg() {
    const my = ++pgSeq, pg = state.pg, year = state.year;
    $("calPgTitle").textContent = `Persentase Calibration ${pg}`;
    const note = $("calPgBox").querySelector(".panel-header p");
    if (note) note.textContent = "5 week terakhir yang ada datanya (semua PH dalam PG yang dipilih). UC ≤ 42, Good Call 43–46, OC ≥ 47.";
    let r;
    try { r = await fetchLastWeeks((q) => q.eq("pg", pg)); }
    catch (e) { console.error(e); r = { weeks: [], arrays: [] }; }
    if (my !== pgSeq || pg !== state.pg || year !== state.year) return;
    const labels = weekLabels(r.weeks);
    draw("calPgChart", "calPgEmpty", labels, r.arrays.map((s) => categories(s)));
    sizeTable("calPgTable", labels, r.arrays);
  }

  // PH yang tampil di dropdown: daftar tetap milik PG itu; PG tanpa aturan memakai PH yang ada di data
  function phChoices() {
    const cfg = PH_BY_PG[state.pg];
    if (cfg) return cfg.slice();
    return [...new Set(state.sum.phs.map(phKey))];
  }

  function renderPhSelect() {
    const sel = $("calPhSelect"), box = $("calPhBox");
    const list = phChoices();
    if (!list.length) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    if (!list.includes(state.ph)) state.ph = list[0];
    sel.innerHTML = list.map((p) => `<option value="${esc(p)}">${esc(phLabel(p))}</option>`).join("");
    sel.value = state.ph;
    renderPh();
  }

  let phSeq = 0;
  async function renderPh() {
    const my = ++phSeq, key = state.ph, pg = state.pg, year = state.year;
    $("calPhTitle").textContent = `Persentase Calibration ${phLabel(key)}`;
    const owner = PH_OWNER[key] === pg;
    const note = $("calPhBox").querySelector(".panel-header p");
    if (note) note.textContent = "5 week terakhir yang ada datanya. " + (owner
      ? `Termasuk buah dari PG lain yang diproses di ${phLabel(key)}.`
      : "Pilih PH untuk melihat grafik dan tabel ukurannya.");
    const v = phVariants(key);
    let r;
    try {
      // PH milik PG ini: semua buah yang diproses di PH itu (termasuk PG lain); selain itu hanya buah PG ini
      r = await fetchLastWeeks((q) => (owner ? q.in("ph", v) : q.eq("pg", pg).in("ph", v)));
    } catch (e) { console.error(e); r = { weeks: [], arrays: [] }; }
    if (my !== phSeq || key !== state.ph || pg !== state.pg || year !== state.year) return;
    const labels = weekLabels(r.weeks);
    draw("calPhChart", "calPhEmpty", labels, r.arrays.map((s) => categories(s)));
    sizeTable("calPhTable", labels, r.arrays);
  }

  /* ---------- TABEL DATA ---------- */
  const fmtDate = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso ?? "-"); };

  function renderHead() {
    $("dataTableHead").innerHTML = "<tr>" + COLS.map((c) => `<th>${esc(c.label)}</th>`).join("") + "</tr>";
  }
  function renderBody(rows, message) {
    const body = $("dataTableBody");
    if (message || !rows.length) { body.innerHTML = `<tr><td class="table-empty" colspan="${COLS.length}">${message || "Belum ada data."}</td></tr>`; return; }
    body.innerHTML = rows.map((r) => "<tr>" + COLS.map((c, i) => {
      const v = r[c.key];
      let t = v === null || v === undefined || v === "" ? "-" : c.type === "date" ? fmtDate(v) : c.num ? Number(v).toLocaleString("id-ID") : esc(v);
      return `<td style="text-align:${i < TEXT_LEFT ? "left" : "center"}">${t}</td>`;
    }).join("") + "</tr>").join("");
  }
  function renderPagination() {
    const total = Math.max(1, Math.ceil(state.total / PAGE_SIZE)), cur = state.page, box = $("dataPagination");
    if (total <= 1) { box.innerHTML = ""; return; }
    const from = Math.max(1, cur - 2), to = Math.min(total, cur + 2);
    let h = `<button data-page="${cur - 1}" ${cur === 1 ? "disabled" : ""}>‹</button>`;
    if (from > 1) h += `<button data-page="1">1</button>${from > 2 ? "<span>…</span>" : ""}`;
    for (let p = from; p <= to; p++) h += `<button data-page="${p}" class="${p === cur ? "active" : ""}">${p}</button>`;
    if (to < total) h += `${to < total - 1 ? "<span>…</span>" : ""}<button data-page="${total}">${total.toLocaleString("id-ID")}</button>`;
    h += `<button data-page="${cur + 1}" ${cur === total ? "disabled" : ""}>›</button>`;
    box.innerHTML = h;
  }

  function applyFilters(q) {
    if (state.year !== "all") q = q.eq("tahun", +state.year);
    q = q.eq("pg", state.pg);
    if (state.tPh !== "all") q = q.eq("ph", state.tPh);
    if (state.tWeek !== "all") q = q.eq("week", +state.tWeek);
    if (state.q) q = q.ilike("lokasi", `%${state.q.replace(/[%,()]/g, "")}%`);
    return q;
  }

  let tableSeq = 0;
  async function loadTable() {
    const sb = client(), my = ++tableSeq, from = (state.page - 1) * PAGE_SIZE;
    $("dataRecordCount").textContent = "…";
    let q = sb.from(TABLE).select("id," + COLS.map((c) => c.key).join(","), { count: "exact" });
    q = applyFilters(q).order("tanggal", { ascending: false }).order("id", { ascending: true }).range(from, from + PAGE_SIZE - 1);
    const { data, count, error } = await q;
    if (my !== tableSeq) return;
    if (error) {
      console.error(error);
      state.total = 0; $("dataRecordCount").textContent = "0"; $("dataPagination").innerHTML = "";
      const missing = error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message || "");
      renderBody([], missing ? `Tabel <b>${TABLE}</b> belum ada di Supabase. Jalankan <b>08-calibration.sql</b> dulu.` : "Data tidak bisa dimuat: " + esc(error.message));
      return;
    }
    state.total = count || 0;
    $("dataRecordCount").textContent = state.total.toLocaleString("id-ID");
    if (state.page > 1 && !data.length) { state.page = 1; return loadTable(); }
    renderBody(data);
    renderPagination();
  }

  async function loadYears() {
    const sb = client(), sel = $("yearFilter");
    const one = async (asc) => {
      const { data } = await sb.from(TABLE).select("tahun").not("tahun", "is", null).order("tahun", { ascending: asc }).limit(1);
      return data && data[0] ? data[0].tahun : null;
    };
    const [min, max] = await Promise.all([one(true), one(false)]);
    const years = [];
    if (min != null && max != null) for (let y = max; y >= min; y--) years.push(y);
    sel.innerHTML = '<option value="all">Semua Tahun</option>' + years.map((y) => `<option value="${y}">${y}</option>`).join("");
    if (years.map(String).includes(String(state.year))) sel.value = state.year; else { state.year = "all"; sel.value = "all"; }
  }

  async function loadTableOptions() {
    const sb = client();
    const { data, error } = await sb.rpc("calibration_options", {
      p_year: state.year === "all" ? null : +state.year, p_pg: state.pg,
      p_ph: state.tPh === "all" ? null : state.tPh, p_q: state.q || null
    });
    if (error || !data) return;
    const phSel = $("phFilter"), wkSel = $("weekFilter");
    phSel.innerHTML = '<option value="all">Semua PH</option>' + data.ph.map((p) => `<option value="${esc(p)}">${esc(phLabel(p))}</option>`).join("");
    if (state.tPh !== "all" && !data.ph.includes(state.tPh)) state.tPh = "all";
    phSel.value = state.tPh;
    wkSel.innerHTML = '<option value="all">Semua Week</option>' + data.week.map((w) => `<option value="${w}">Week ${w}</option>`).join("");
    if (state.tWeek !== "all" && !data.week.map(String).includes(String(state.tWeek))) state.tWeek = "all";
    wkSel.value = state.tWeek;
    $("lokasiList").innerHTML = data.lokasi.map((l) => `<option value="${esc(l)}">`).join("");
  }

  /* ---------- UPLOAD EXCEL ---------- */
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9≤≥<>]/g, "");
  function str(v) { if (v === null || v === undefined) return null; const s = String(v).replace(/\s+/g, " ").trim(); return s === "" ? null : s; }
  function toInt(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(String(v).replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  function toIsoDate(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") { const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${pad2(d.m)}-${pad2(d.d)}` : null; }
    if (v instanceof Date) return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) { let a = +m[1], b = +m[2]; if (b > 12 && a <= 12) [a, b] = [b, a]; return `${m[3]}-${pad2(b)}-${pad2(a)}`; }
    return null;
  }
  function normPG(v) {
    const m = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").match(/^(?:PG)?([1-4])/);
    return m ? "PG" + m[1] : null;
  }
  /* tahun ISO: 29 Des 2025 yang berada di week 1 -> 2026 */
  function isoYear(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    const dow = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - dow);
    return t.getUTCFullYear();
  }
  const sizeIndex = (h) => {                       // judul kolom ukuran -> 0..16
    const n = norm(h);
    if (n === "≤35" || n === "<=35" || n === "<36" || n === "35") return 0;
    if (n === "≥51" || n === ">=51" || n === ">50" || n === "50>" || n === "51") return 16;
    const x = Number(n);
    return Number.isInteger(x) && x >= 36 && x <= 50 ? x - 35 : -1;
  };

  function parseWorkbook(wb) {
    const name = wb.SheetNames.find((n) => /all\s*pg/i.test(n) && wb.Sheets[n]) || wb.SheetNames.find((n) => wb.Sheets[n]);
    if (!name) throw new Error("Sheet data tidak ditemukan.");
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true });
    const hr = aoa.slice(0, 15).findIndex((r) => { const n = (r || []).map(norm); return n.includes("tanggal") && n.includes("lokasi"); });
    if (hr < 0) throw new Error("Baris header (kolom Tanggal dan Lokasi) tidak ditemukan di 15 baris pertama.");
    const header = aoa[hr], idx = {}, sizeCol = {};
    header.forEach((h, i) => {
      const n = norm(h), si = sizeIndex(h);
      if (si >= 0) { if (sizeCol[si] === undefined) sizeCol[si] = i; return; }
      const map = { wilayah: "wilayah", pg: "pg", clone: "clone", mandorpanen: "mandor", lokasi: "lokasi", status: "status", tanggal: "tanggal", week: "week", bulan: "bulan", ph: "ph", umur: "umur", total: "total" };
      if (map[n] && idx[map[n]] === undefined) idx[map[n]] = i;
    });
    ["tanggal", "pg", "lokasi"].forEach((k) => { if (idx[k] === undefined) throw new Error("Kolom wajib tidak ditemukan: " + k); });
    if (Object.keys(sizeCol).length < 17) throw new Error("Kolom ukuran (≤35, 36–50, ≥51) tidak lengkap di header.");

    const records = [], bad = [];
    for (let r = hr + 1; r < aoa.length; r++) {
      const row = aoa[r];
      if (!row) continue;
      const tanggal = toIsoDate(row[idx.tanggal]), pg = normPG(row[idx.pg]), lokasi = str(row[idx.lokasi]);
      if (!tanggal && !pg && !lokasi) continue;                       // baris kosong sisa format
      const why = [];
      if (!tanggal) why.push("Tanggal kosong/tidak valid");
      if (!pg) why.push("PG kosong/tidak valid");
      if (!lokasi) why.push("Lokasi kosong");
      if (why.length) { bad.push(`Baris Excel ${r + 1}: ${why.join("; ")}`); continue; }
      const rec = {
        tanggal, tahun: isoYear(tanggal), week: toInt(row[idx.week]), bulan: toInt(row[idx.bulan]),
        wilayah: str(row[idx.wilayah]), pg, clone: str(row[idx.clone]), mandor: str(row[idx.mandor]), lokasi,
        status: str(row[idx.status]), umur: str(row[idx.umur]), total: toInt(row[idx.total])
      };
      const ph = str(row[idx.ph]);
      rec.ph = ph ? ph.toUpperCase() : null;
      for (let i = 0; i <= 16; i++) rec["s" + i] = toInt(row[sizeCol[i]]);
      for (const k in rec) if (rec[k] === null) delete rec[k];
      records.push(rec);
    }
    return { sheetName: name, records, bad };
  }

  const isoToUTC = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const utcToIso = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };

  async function dbBounds(sb) {
    const one = async (asc) => { const { data } = await sb.from(TABLE).select("tanggal").order("tanggal", { ascending: asc }).limit(1); return data && data[0] ? data[0].tanggal : null; };
    const [a, b] = await Promise.all([one(true), one(false)]);
    const { count } = await sb.from(TABLE).select("id", { count: "exact", head: true });
    return { min: a, max: b, count: count || 0 };
  }
  async function deleteRange(sb, a, b, onProgress) {
    const step = 3 * 86400000, end = isoToUTC(b), start = isoToUTC(a);
    for (let t = start; t <= end; t += step) {
      const to = Math.min(t + step - 86400000, end);
      const { error } = await sb.from(TABLE).delete().gte("tanggal", utcToIso(t)).lte("tanggal", utcToIso(to));
      if (error) throw error;
      onProgress?.(Math.min(100, Math.round(((to - start) / Math.max(1, end - start)) * 100)));
    }
  }
  async function insertAll(sb, records, onProgress) {
    const size = 1000;
    for (let i = 0; i < records.length; i += size) {
      const { error } = await sb.from(TABLE).insert(records.slice(i, i + size));
      if (error) throw error;
      onProgress?.(Math.min(records.length, i + size), records.length);
    }
  }

  async function handleExcel(file) {
    const sb = client(), btn = $("uploadBtn"), label = btn.textContent;
    try {
      btn.disabled = true; btn.textContent = "Membaca Excel..."; await tick();
      const buf = await file.arrayBuffer();
      const names = XLSX.read(buf, { type: "array", bookSheets: true }).SheetNames;      // File besar: baca nama sheet dulu
      const pick = names.find((n) => /all\s*pg/i.test(n)) || names[0];
      const wb = XLSX.read(buf, { type: "array", sheets: pick, dense: true });
      await tick();
      const { sheetName, records, bad } = parseWorkbook(wb);

      if (bad.length) {
        const lihat = bad.slice(0, 15).join("\n") + (bad.length > 15 ? `\n... dan ${bad.length - 15} baris lain` : "");
        if (!confirm(`${bad.length.toLocaleString("id-ID")} baris bermasalah dan akan DILEWATI:\n\n${lihat}\n\nLanjut dengan ${records.length.toLocaleString("id-ID")} baris yang valid?`)) return;
      }
      if (!records.length) { alert("Tidak ada baris data yang bisa dibaca."); return; }

      let fMin = records[0].tanggal, fMax = records[0].tanggal;
      records.forEach((r) => { if (r.tanggal < fMin) fMin = r.tanggal; if (r.tanggal > fMax) fMax = r.tanggal; });
      if (!confirm(`Ditemukan ${records.length.toLocaleString("id-ID")} baris di sheet "${sheetName}".\nTanggal: ${fmtDate(fMin)} s/d ${fmtDate(fMax)}.\n\nLanjut upload?`)) return;

      btn.textContent = "Memeriksa database...";
      const db = await dbBounds(sb);
      let delFrom = fMin, delTo = fMax;
      if (db.count > 0) {
        const all = confirm(
          `Di database sudah ada ${db.count.toLocaleString("id-ID")} baris (tanggal ${fmtDate(db.min)} s/d ${fmtDate(db.max)}).\n\n` +
          `OK = HAPUS SEMUA data lama, lalu ganti dengan isi file ini\n` +
          `Cancel = ganti data HANYA pada rentang tanggal file (${fmtDate(fMin)} s/d ${fmtDate(fMax)}); tanggal lain tetap`);
        if (all) { delFrom = db.min < fMin ? db.min : fMin; delTo = db.max > fMax ? db.max : fMax; }
        if (db.min && db.max) {
          btn.textContent = "Menghapus data lama...";
          await deleteRange(sb, delFrom, delTo, (p) => { btn.textContent = `Menghapus data lama ${p}%...`; });
        }
      }
      await insertAll(sb, records, (n, t) => { btn.textContent = `Upload ${Math.round((n / t) * 100)}% (${n.toLocaleString("id-ID")}/${t.toLocaleString("id-ID")})`; });

      state.page = 1;
      await refreshAll(true);
      alert(`Berhasil upload ${records.length.toLocaleString("id-ID")} baris.`);
    } catch (err) {
      console.error(err);
      alert("Upload gagal: " + (err.message || err) +
        "\n\nBila sebagian data sudah masuk, upload ulang file yang sama dan pilih Cancel (ganti rentang tanggal) supaya tidak dobel.");
      try { await refreshAll(true); } catch (_) { /* abaikan */ }
    } finally {
      btn.disabled = false; btn.textContent = label; $("excelInput").value = "";
    }
  }

  /* ---------- PASANG ---------- */
  async function refreshAll(reloadYears) {
    if (reloadYears) await loadYears();
    await Promise.all([loadSummary(), loadTableOptions().then(loadTable)]);
  }

  function bind() {
    $("yearFilter").addEventListener("change", (e) => { state.year = e.target.value; state.page = 1; state.tPh = state.tWeek = "all"; refreshAll(false); });
    $("pgFilter").addEventListener("change", (e) => { state.pg = e.target.value; state.page = 1; state.tPh = state.tWeek = "all"; $("lokasiSearch").value = ""; state.q = ""; refreshAll(false); });
    $("calPhSelect").addEventListener("change", (e) => { state.ph = e.target.value; renderPh(); });
    $("phFilter").addEventListener("change", (e) => { state.tPh = e.target.value; state.tWeek = "all"; state.page = 1; loadTableOptions().then(loadTable); });
    $("weekFilter").addEventListener("change", (e) => { state.tWeek = e.target.value; state.page = 1; loadTable(); });
    let timer = null;
    $("lokasiSearch").addEventListener("input", (e) => {
      clearTimeout(timer);
      timer = setTimeout(() => { state.q = e.target.value.trim(); state.page = 1; loadTable(); }, 400);
    });
    $("tableReset").addEventListener("click", () => {
      state.tPh = state.tWeek = "all"; state.q = ""; state.page = 1; $("lokasiSearch").value = "";
      loadTableOptions().then(loadTable);
    });
    $("resetFilters").addEventListener("click", () => {
      state.year = "all"; state.pg = "PG1"; state.tPh = state.tWeek = "all"; state.q = ""; state.page = 1;
      $("yearFilter").value = "all"; $("pgFilter").value = "PG1"; $("lokasiSearch").value = "";
      refreshAll(false);
    });
    $("dataPagination").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-page]");
      if (!b || b.disabled) return;
      state.page = +b.dataset.page; loadTable();
      $("dataTableBody").closest(".table-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("uploadBtn").addEventListener("click", () => $("excelInput").click());
    $("excelInput").addEventListener("change", (e) => { if (e.target.files[0]) handleExcel(e.target.files[0]); });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    injectStyle();
    renderHead();
    bind();
    // Dokumentasi: bucket + folder SAMA dengan galeri di dashboard
    if (typeof createDocGallery === "function") createDocGallery({ gridId: "calibrationDocGrid", btnId: "calibrationDocUploadBtn", inputId: "calibrationDocInput",
      bucket: "calibration-docs", folder: "calibration", label: "Calibration" });
    if (!client()) { showSummaryMessage("Supabase belum terhubung (cek js/app.js)."); renderBody([], "Supabase belum terhubung."); return; }
    await refreshAll(true);
  });
})();