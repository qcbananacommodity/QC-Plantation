/* =====================================================
   BOX WEIGHT (Local Loading)
   Excel: sheet "Box Weight Lokal", kolom C-J:
   Tanggal | Week (26' 41) | PH | PG | Sample Box | Produk | Gross | Netto
   Filter: Tahun + PG (atas) -> PH -> Produk -> Week (tabel)
===================================================== */
(() => {
  "use strict";

  const TABLE = "box_weight_data";
  const PAGE_SIZE = 20;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad2 = (n) => String(n).padStart(2, "0");
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const client = () => (typeof qcSupabase !== "undefined" && qcSupabase ? qcSupabase : null);

  const COLS = [
    { key: "tanggal", label: "Tanggal", type: "date" },
    { key: "week", label: "Week" },
    { key: "ph", label: "PH" },
    { key: "pg", label: "PG" },
    { key: "sample_box", label: "Sample Box", num: true },
    { key: "produk", label: "Produk" },
    { key: "gross", label: "Gross", dec: true },
    { key: "netto", label: "Netto", dec: true }
  ];

  const state = { year: "all", pg: "all", ph: "all", produk: "all", week: "all", page: 1, total: 0 };

  /* ---------- TABEL ---------- */
  const fmtDate = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso ?? "-"); };
  const fmtVal = (c, v) => {
    if (v === null || v === undefined || v === "") return "-";
    if (c.type === "date") return fmtDate(v);
    if (c.dec) return Number(v).toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
    if (c.num) return Number(v).toLocaleString("id-ID");
    return esc(v);
  };

  function renderHead() {
    $("dataTableHead").innerHTML = "<tr>" + COLS.map((c) => `<th>${esc(c.label)}</th>`).join("") + "</tr>";
  }
  function renderBody(rows, message) {
    const body = $("dataTableBody");
    if (message || !rows.length) { body.innerHTML = `<tr><td class="table-empty" colspan="${COLS.length}">${message || "Belum ada data."}</td></tr>`; return; }
    body.innerHTML = rows.map((r) => "<tr>" + COLS.map((c) => `<td>${fmtVal(c, r[c.key])}</td>`).join("") + "</tr>").join("");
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
    if (state.pg !== "all") q = q.eq("pg", state.pg);
    if (state.ph !== "all") q = q.eq("ph", state.ph);
    if (state.produk !== "all") q = q.eq("produk", state.produk);
    if (state.week !== "all") q = q.eq("week", +state.week);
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
      renderBody([], missing ? `Tabel <b>${TABLE}</b> belum ada di Supabase. Jalankan <b>09-box-weight.sql</b> dulu.` : "Data tidak bisa dimuat: " + esc(error.message));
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

  const sortVals = (a) => [...a].map(String).sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }));
  let optSeq = 0;
  async function loadOptions() {
    const sb = client(), my = ++optSeq;
    let opt = null;
    for (let i = 0; i < 3; i++) {                       // ulangi bila pilihan lama sudah tidak cocok
      const { data, error } = await sb.rpc("box_weight_options", {
        p_year: state.year === "all" ? null : +state.year, p_pg: state.pg === "all" ? null : state.pg,
        p_ph: state.ph === "all" ? null : state.ph, p_produk: state.produk === "all" ? null : state.produk
      });
      if (my !== optSeq) return;
      if (error || !data) { console.warn("Pilihan filter tidak bisa dimuat:", error && error.message); return; }
      opt = data;
      let changed = false;
      if (state.ph !== "all" && !opt.ph.map(String).includes(state.ph)) { state.ph = "all"; changed = true; }
      if (state.produk !== "all" && !opt.produk.includes(state.produk)) { state.produk = "all"; changed = true; }
      if (!changed) break;
    }
    $("phFilter").innerHTML = '<option value="all">Semua PH</option>' + sortVals(opt.ph).map((v) => `<option value="${esc(v)}">PH ${esc(v)}</option>`).join("");
    $("phFilter").value = state.ph;
    $("produkFilter").innerHTML = '<option value="all">Semua Produk</option>' + sortVals(opt.produk).map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
    $("produkFilter").value = state.produk;
    const weeks = opt.week.map(Number).sort((a, b) => a - b);
    if (state.week !== "all" && !weeks.includes(+state.week)) state.week = "all";
    $("weekFilter").innerHTML = '<option value="all">Semua Week</option>' + weeks.map((w) => `<option value="${w}">Week ${w}</option>`).join("");
    $("weekFilter").value = state.week;
  }

  /* ---------- UPLOAD EXCEL ---------- */
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const str = (v) => { if (v === null || v === undefined) return null; const s = String(v).replace(/\s+/g, " ").trim(); return s === "" ? null : s; };
  function toNum(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(String(v).replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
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
  function normPG(v) { const m = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").match(/^(?:PG)?([1-4])/); return m ? "PG" + m[1] : null; }
  function isoYear(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d)); const dow = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - dow); return t.getUTCFullYear();
  }
  const phText = (v) => { const s = str(v); return s ? s.toUpperCase().replace(/^PH\s*/, "") : null; };


  /* Kategori berat: ambil dari kolom Under/Good/Over Weight di Excel (angka 1).
     Bila ketiganya kosong (celah rumus Excel, mis. 14,81-14,85) -> "none": tetap dihitung di
     jumlah sampel (penyebut) tapi tidak masuk Under/Good/Over, persis seperti Excel.
     Batas per produk (LIMITS) hanya dipakai bila file tidak punya kolom Under/Good/Over sama sekali. */
  const LIMITS = { "C3A 13KG": [14.5, 14.8], "C3A 5KG": [5.9, 6.2] };     // [batas bawah Good, batas atas Good]
  function kategoriOf(row, idx, rec) {
    if (idx.under !== undefined && toNum(row[idx.under]) === 1) return "under";
    if (idx.good !== undefined && toNum(row[idx.good]) === 1) return "good";
    if (idx.over !== undefined && toNum(row[idx.over]) === 1) return "over";
    if (idx.under !== undefined || idx.good !== undefined || idx.over !== undefined) return "none";
    const lim = LIMITS[rec.produk];
    if (!lim) return null;
    return rec.gross < lim[0] ? "under" : rec.gross <= lim[1] ? "good" : "over";
  }

  function parseWorkbook(wb) {
    const name = wb.SheetNames.find((n) => /box\s*weight\s*lokal/i.test(n) && wb.Sheets[n]) || wb.SheetNames.find((n) => /box\s*weight/i.test(n) && wb.Sheets[n]);
    if (!name) throw new Error('Sheet "Box Weight Lokal" tidak ditemukan. Sheet yang ada: ' + wb.SheetNames.join(", "));
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true });
    const hr = aoa.slice(0, 15).findIndex((r) => { const n = (r || []).map(norm); return n.includes("tanggal") && n.includes("week") && n.includes("pg"); });
    if (hr < 0) throw new Error("Baris header (Tanggal, Week, PH, PG, ...) tidak ditemukan di 15 baris pertama.");
    const idx = {};
    const map = { tanggal: "tanggal", week: "week", ph: "ph", pg: "pg", samplebox: "sample_box", produk: "produk", gross: "gross", netto: "netto", underweight: "under", goodweight: "good", overweight: "over" };
    aoa[hr].forEach((h, i) => { const k = map[norm(h)]; if (k && idx[k] === undefined) idx[k] = i; });      // hanya kolom pertama yang cocok (tabel utama)
    ["tanggal", "pg", "gross"].forEach((k) => { if (idx[k] === undefined) throw new Error("Kolom wajib tidak ditemukan: " + k); });

    const records = [], bad = [];
    for (let r = hr + 1; r < aoa.length; r++) {
      const row = aoa[r];
      if (!row) continue;
      const tanggal = toIsoDate(row[idx.tanggal]), pg = normPG(row[idx.pg]), gross = toNum(row[idx.gross]);
      if (!tanggal && !pg && gross === null) continue;                 // baris kosong sisa format
      const why = [];
      if (!tanggal) why.push("Tanggal kosong/tidak valid");
      if (!pg) why.push("PG kosong/tidak valid");
      if (gross === null) why.push("Gross kosong/bukan angka");
      if (why.length) { bad.push(`Baris Excel ${r + 1}: ${why.join("; ")}`); continue; }
      const wk = String(row[idx.week] ?? "").match(/(\d+)\D+(\d+)/);     // 26' 41
      const rec = {
        tanggal, pg, gross: Math.round(gross * 100) / 100,
        tahun: wk ? 2000 + +wk[1] : isoYear(tanggal),
        week: wk ? +wk[2] : toNum(row[idx.week]),
        netto: toNum(row[idx.netto]) === null ? null : Math.round(toNum(row[idx.netto]) * 100) / 100, ph: phText(row[idx.ph]), sample_box: toNum(row[idx.sample_box]), produk: str(row[idx.produk])
      };
      rec.kategori = kategoriOf(row, idx, rec);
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
    const step = 7 * 86400000, end = isoToUTC(b), start = isoToUTC(a);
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
      const names = XLSX.read(buf, { type: "array", bookSheets: true }).SheetNames;      // file besar: baca nama sheet dulu
      const pick = names.find((n) => /box\s*weight\s*lokal/i.test(n)) || names.find((n) => /box\s*weight/i.test(n)) || names[0];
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


  /* ---------- PROGRESS PER MINGGU (grafik + tabel) ---------- */
  const prog = { produk: "", pg: "all", metric: "under", data: null, seq: 0 };
  const CAT = { under: { label: "Under", color: "#c2610c" }, good: { label: "Good", color: "#2e8b57" }, over: { label: "Over", color: "#c0392b" } };
  const PG_ROWS = ["all", "PG1", "PG2", "PG3", "PG4"];
  const pgName = (k) => (k === "all" ? "Semua PG" : k);
  const pctText = (v) => `${v.toFixed(1).replace(".", ",")}%`;
  const weekLabel = (w) => `${String(w.tahun).slice(-2)}' ${w.week}`;

  function injectStyle() {
    if ($("bwStyle")) return;
    const st = document.createElement("style");
    st.id = "bwStyle";
    st.textContent = `
      .cal-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:20px}
      @media (max-width:1100px){.cal-row{grid-template-columns:minmax(0,1fr)}}
      .cal-ph-filter{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:800;color:#52645a}
      .cal-ph-filter select{border:1px solid #ccd9d1;border-radius:99px;padding:8px 12px;background:#fff;color:#183026;font-size:13px;min-width:130px}
      .bw-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px}
      .bw-head h3{margin:0}
      .bw-pills{display:flex;gap:6px;flex-wrap:wrap}
      .bw-filters{display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:100%}
      .bw-filters .bw-pills{justify-content:flex-end}
      @media (max-width:700px){.bw-filters{align-items:flex-start;width:100%}.bw-filters .bw-pills{justify-content:flex-start}}
      .bw-pill{border:1px solid #ccd9d1;background:#fff;color:#183026;border-radius:99px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer}
      .bw-pill.active{background:#1f4e79;border-color:#1f4e79;color:#fff}
      .bw-chart-box{position:relative;height:380px}
      .bw-table-wrap{overflow:auto;border-radius:10px;border:1px solid #edf1ee}
      .bw-table{border-collapse:separate;border-spacing:0;width:100%;font-size:11.5px;text-align:center;white-space:nowrap}
      .bw-table th,.bw-table td{padding:0 5px;height:40px;border-bottom:1px solid #edf1ee;box-sizing:border-box}
      .bw-table thead th{background:#f4f7f5;color:#123f2a;font-weight:800;position:sticky;top:0;z-index:2}
      .bw-table th:first-child{position:sticky;left:0;z-index:3;text-align:left;background:#f4f7f5;font-weight:800;padding:0 12px}
      .bw-table tbody tr{cursor:pointer}
      .bw-table tbody tr.sel th:first-child{box-shadow:inset 3px 0 0 #1f4e79;background:#e6eef7}
      .bw-table td.none{color:#9aa8a0}
    `;
    document.head.appendChild(st);
  }

  /* jumlah under/good/over per PG per week -> {key: {week-key: {under,good,over}}}; "all" = jumlah semua PG */
  function weeklyMap() {
    const m = { all: {}, PG1: {}, PG2: {}, PG3: {}, PG4: {} };
    (prog.data.rows || []).forEach((r) => {
      const k = `${r.tahun}|${r.week}`;
      [r.pg, "all"].forEach((g) => {
        if (!m[g]) return;
        const c = (m[g][k] ||= { under: 0, good: 0, over: 0, lain: 0 });
        c.under += +r.under; c.good += +r.good; c.over += +r.over; c.lain += +(r.lain || 0);
      });
    });
    return m;
  }
  const totalOf = (c) => (c ? c.under + c.good + c.over + (c.lain || 0) : 0);   // lain = box di celah rumus Excel

  function drawChart(weeks, cells, canvasId = "bwChart") {
    const canvas = $(canvasId);
    if (!canvas || typeof Chart === "undefined") return;
    const old = Chart.getChart(canvas);
    if (old) old.destroy();
    const narrow = window.innerWidth < 600;
    const pct = (key) => cells.map((c) => (totalOf(c) ? (c[key] / totalOf(c)) * 100 : null));
    const labelPlugin = {
      id: "bwSegLabels",
      afterDatasetsDraw(chart) {
        if (narrow) return;                  // di HP angka dalam batang terlalu rapat: lihat tabel / tooltip
        const ctx = chart.ctx;
        ctx.save();
        ctx.font = `700 ${narrow ? 9 : 11}px sans-serif`;
        ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        chart.data.datasets.forEach((ds, i) => {
          chart.getDatasetMeta(i).data.forEach((bar, j) => {
            const v = ds.data[j];
            if (v == null || v < 4) return;
            const p = bar.getProps(["x", "y", "base"], true);
            ctx.fillText(pctText(v), p.x, (p.y + p.base) / 2);
          });
        });
        ctx.restore();
      }
    };
    new Chart(canvas, {
      type: "bar",
      data: {
        labels: weeks.map((w, i) => [weekLabel(w), `n=${totalOf(cells[i]).toLocaleString("id-ID")}`]),
        datasets: ["under", "good", "over"].map((k) => ({
          label: CAT[k].label, data: pct(k), backgroundColor: CAT[k].color, borderWidth: 0, barPercentage: 0.85, categoryPercentage: 0.9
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
            label: (c) => `${c.dataset.label}: ${c.raw == null ? "-" : pctText(c.raw)}`
          } }
        },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { font: { size: narrow ? 9 : 11 } } },
          y: { stacked: true, min: 0, max: 100, ticks: { stepSize: 25, callback: (v) => v + "%" } }
        }
      }
    });
  }

  function drawTable(weeks, map) {
    const m = prog.metric;
    const vals = [];
    PG_ROWS.forEach((g) => weeks.forEach((w) => { const c = map[g][`${w.tahun}|${w.week}`]; if (totalOf(c)) vals.push((c[m] / totalOf(c)) * 100); }));
    const max = Math.max(1, ...vals);
    const rgb = { under: "245,158,11", over: "220,53,40", good: "46,139,87" }[m];
    const rows = PG_ROWS.map((g) => {
      const tds = weeks.map((w) => {
        const c = map[g][`${w.tahun}|${w.week}`];
        if (!totalOf(c)) return '<td class="none">–</td>';
        const v = (c[m] / totalOf(c)) * 100;
        return `<td style="background:rgba(${rgb},${(0.08 + 0.62 * (v / max)).toFixed(2)})">${pctText(v)}</td>`;
      }).join("");
      return `<tr data-pg="${g}" class="${prog.pg === g ? "sel" : ""}"><th>${pgName(g)}</th>${tds}</tr>`;
    }).join("");
    $("bwTable").innerHTML = `<table class="bw-table"><thead><tr><th>PG</th>${weeks.map((w) => `<th>${weekLabel(w)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  function renderProgress() {
    if (!prog.data) return;
    const weeks = prog.data.weeks || [];
    const map = weeklyMap();
    $("bwPgPills").querySelectorAll("[data-pg]").forEach((b) => b.classList.toggle("active", b.dataset.pg === prog.pg));
    $("bwMetricPills").querySelectorAll("[data-m]").forEach((b) => b.classList.toggle("active", b.dataset.m === prog.metric));
    $("bwChartTitle").textContent = `${pgName(prog.pg)} · ${prog.produk || "semua produk"}`;
    if (!weeks.length) { $("bwBody").classList.add("hidden"); showMsg("Belum ada data untuk ditampilkan."); return; }
    $("bwMsg").classList.add("hidden"); $("bwBody").classList.remove("hidden");
    const cells = weeks.map((w) => map[prog.pg][`${w.tahun}|${w.week}`]);
    drawChart(weeks, cells);
    drawTable(weeks, map);
  }
  function showMsg(html) { const m = $("bwMsg"); m.innerHTML = html; m.classList.remove("hidden"); }

  async function loadProgress() {
    const sb = client(), my = ++prog.seq;
    const { data, error } = await sb.rpc("box_weight_weekly", {
      p_year: state.year === "all" ? null : +state.year, p_produk: prog.produk || null, jumlah_week: 8
    });
    if (my !== prog.seq) return;
    if (error) {
      console.error(error);
      $("bwBody").classList.add("hidden");
      showMsg(/function|schema cache/i.test(error.message || "")
        ? "Fungsi <b>box_weight_weekly</b> belum ada. Jalankan <b>09-box-weight.sql</b> di SQL Editor."
        : "Data tidak bisa dimuat: " + esc(error.message));
      return;
    }
    const produk = data.produk || [];
    if (!prog.produk || !produk.includes(prog.produk)) {
      prog.produk = produk.includes("C3A 5KG") ? "C3A 5KG" : (produk[0] || "");
      if (produk.length) {                              // produk berubah: ambil ulang untuk produk itu
        $("bwProduk").innerHTML = produk.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
        $("bwProduk").value = prog.produk;
        return loadProgress();
      }
    }
    $("bwProduk").innerHTML = produk.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
    $("bwProduk").value = prog.produk;
    prog.data = data;
    renderProgress();
    loadPh();
  }


  /* ---------- PROGRESS PER PH (grafik + tabel) ---------- */
  const phProg = { pg: "all", ph: "all", metric: "under", data: null, seq: 0 };
  const phName = (k) => (k === "all" ? "Semua PH" : "PH " + k);

  /* {pg|"all": {ph|"all": {week-key: {under,good,over}}}} */
  function phWeeklyMap() {
    const m = { all: {} };
    (phProg.data.rows || []).forEach((r) => {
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
  const phCell = (map, pg, ph, key) => (((map[pg] || {})[ph] || {})[key]);
  const phListOf = (map, pg) => sortVals(Object.keys(map[pg] || {}).filter((k) => k !== "all"));

  function drawPhTable(weeks, map, list) {
    const m = phProg.metric, pg = phProg.pg, rowsKeys = ["all", ...list];
    const vals = [];
    rowsKeys.forEach((p) => weeks.forEach((w) => { const c = phCell(map, pg, p, `${w.tahun}|${w.week}`); if (totalOf(c)) vals.push((c[m] / totalOf(c)) * 100); }));
    const max = Math.max(1, ...vals);
    const rgb = { under: "245,158,11", over: "220,53,40", good: "46,139,87" }[m];
    const rows = rowsKeys.map((p) => {
      const tds = weeks.map((w) => {
        const c = phCell(map, pg, p, `${w.tahun}|${w.week}`);
        if (!totalOf(c)) return '<td class="none">–</td>';
        const v = (c[m] / totalOf(c)) * 100;
        return `<td style="background:rgba(${rgb},${(0.08 + 0.62 * (v / max)).toFixed(2)})">${pctText(v)}</td>`;
      }).join("");
      return `<tr data-ph="${esc(p)}" class="${phProg.ph === p ? "sel" : ""}"><th>${esc(phName(p))}</th>${tds}</tr>`;
    }).join("");
    $("bwPhTable").innerHTML = `<table class="bw-table"><thead><tr><th>PH</th>${weeks.map((w) => `<th>${weekLabel(w)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  function showPhMsg(html) { const m = $("bwPhMsg"); m.innerHTML = html; m.classList.remove("hidden"); }

  function renderPh() {
    if (!phProg.data) return;
    const weeks = phProg.data.weeks || [];
    const map = phWeeklyMap();
    const list = phListOf(map, phProg.pg);
    if (phProg.ph !== "all" && !list.includes(phProg.ph)) phProg.ph = "all";

    $("bwPhPgPills").querySelectorAll("[data-pg]").forEach((b) => b.classList.toggle("active", b.dataset.pg === phProg.pg));
    $("bwPhMetricPills").querySelectorAll("[data-m]").forEach((b) => b.classList.toggle("active", b.dataset.m === phProg.metric));
    $("bwPhPills").innerHTML = ["all", ...list].map((p) =>
      `<button type="button" class="bw-pill${phProg.ph === p ? " active" : ""}" data-ph="${esc(p)}">${esc(phName(p))}</button>`).join("");
    $("bwPhChartTitle").textContent = `${pgName(phProg.pg)} · ${phName(phProg.ph)} · ${prog.produk || "semua produk"}`;

    if (!weeks.length || !list.length) {
      $("bwPhBody").classList.add("hidden");
      showPhMsg("Belum ada data PH untuk " + esc(pgName(phProg.pg)) + ".");
      return;
    }
    $("bwPhMsg").classList.add("hidden"); $("bwPhBody").classList.remove("hidden");
    const cells = weeks.map((w) => phCell(map, phProg.pg, phProg.ph, `${w.tahun}|${w.week}`));
    drawChart(weeks, cells, "bwPhChart");
    drawPhTable(weeks, map, list);
  }

  async function loadPh() {
    const sb = client(), my = ++phProg.seq;
    const { data, error } = await sb.rpc("box_weight_weekly_ph", {
      p_year: state.year === "all" ? null : +state.year, p_produk: prog.produk || null, jumlah_week: 8
    });
    if (my !== phProg.seq) return;
    if (error) {
      console.error(error);
      $("bwPhBody").classList.add("hidden");
      showPhMsg(/function|schema cache/i.test(error.message || "")
        ? "Fungsi <b>box_weight_weekly_ph</b> belum ada. Jalankan <b>09-box-weight.sql</b> di SQL Editor."
        : "Data tidak bisa dimuat: " + esc(error.message));
      return;
    }
    phProg.data = data;
    renderPh();
  }

  /* ---------- PASANG ---------- */
  async function refreshAll(reloadYears) {
    if (reloadYears) await loadYears();
    await loadOptions();
    await Promise.all([loadTable(), loadProgress()]);
  }

  function bind() {
    const reload = () => { state.page = 1; return refreshAll(false); };
    $("yearFilter").addEventListener("change", (e) => { state.year = e.target.value; reload(); });
    $("bwProduk").addEventListener("change", (e) => { prog.produk = e.target.value; loadProgress(); });
    $("bwPgPills").addEventListener("click", (e) => { const b = e.target.closest("[data-pg]"); if (b) { prog.pg = b.dataset.pg; renderProgress(); } });
    $("bwMetricPills").addEventListener("click", (e) => { const b = e.target.closest("[data-m]"); if (b) { prog.metric = b.dataset.m; renderProgress(); } });
    $("bwTable").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-pg]"); if (tr) { prog.pg = tr.dataset.pg; renderProgress(); } });
    $("bwPhPgPills").addEventListener("click", (e) => { const b = e.target.closest("[data-pg]"); if (b) { phProg.pg = b.dataset.pg; phProg.ph = "all"; renderPh(); } });
    $("bwPhPills").addEventListener("click", (e) => { const b = e.target.closest("[data-ph]"); if (b) { phProg.ph = b.dataset.ph; renderPh(); } });
    $("bwPhMetricPills").addEventListener("click", (e) => { const b = e.target.closest("[data-m]"); if (b) { phProg.metric = b.dataset.m; renderPh(); } });
    $("bwPhTable").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-ph]"); if (tr) { phProg.ph = tr.dataset.ph; renderPh(); } });
    $("pgFilter").addEventListener("change", (e) => { state.pg = e.target.value; state.page = 1; loadOptions().then(loadTable); });   // PG kini filter tabel saja
    $("phFilter").addEventListener("change", (e) => { state.ph = e.target.value; reload(); });
    $("produkFilter").addEventListener("change", (e) => { state.produk = e.target.value; reload(); });
    $("weekFilter").addEventListener("change", (e) => { state.week = e.target.value; state.page = 1; loadTable(); });
    $("resetFilters").addEventListener("click", () => {
      state.year = state.pg = state.ph = state.produk = state.week = "all";
      $("yearFilter").value = $("pgFilter").value = "all";
      reload();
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
    if (typeof createDocGallery === "function") createDocGallery({ gridId: "boxWeightDocGrid", btnId: "boxWeightDocUploadBtn", inputId: "boxWeightDocInput",
      bucket: "box-weight-docs", folder: "box-weight", label: "Box Weight" });
    if (!client()) { renderBody([], "Supabase belum terhubung (cek js/app.js)."); return; }
    await refreshAll(true);
  });
})();