(() => {
  "use strict";

  /* ---------- KONFIGURASI ---------- */
  const AGRONOMI_TABLE = "agronomi_data";
  const DOC_BUCKET = "agronomi-docs";   // nama bucket Storage
  const DOC_FOLDER = "agronomi";        // folder di dalam bucket
  const INSERT_CHUNK = 400;
  const SHEET_NAME = "data rekap agronomi";   // nama sheet (huruf kecil)
  const HEADER_MARKER = "statusdanumur";      // kolom penanda baris header

  /* Kolom: key = nama kolom di Supabase, aliases = nama header Excel
     (dinormalisasi: huruf kecil, tanpa spasi/simbol). Tanda * = diawali.
     type: text | pg | int | num | pct | date
       pct = pecahan Excel (1 = 100%) disimpan sebagai 0-100; angka TIDAK dibatasi 0..1 (mis. 101,4%) */
  const C = (key, label, type, ...aliases) => ({ key, label, type, aliases });
  const SIZE_GROUPS = [["2psfc", "2PSFC"], ["4psfc", "4PSFC"], ["4pssc", "4PSSC"], ["3pssc", "3PSSC"]];

  const AGRONOMI_COLUMNS = [
    C("status_umur", "Status & Umur", "text", "statusdanumur"),
    C("total_sampel", "Total Sampel", "int", "totalsampel"),
    C("tanggal", "Tanggal", "date", "tanggal"),
    C("week", "Week", "text", "week"),
    C("bulan", "Bulan", "text", "bulan"),
    C("tahun", "Tahun", "int", "tahun"),
    C("mandor_lokasi", "Mandor Lokasi", "text", "mandorlokasi"),
    C("wilayah", "Wilayah", "text", "wilayah"),
    C("div", "Div", "text", "div"),
    C("pg", "PG", "pg", "pg"),
    C("lokasi", "Lokasi", "text", "lokasi"),
    C("status", "Status", "text", "status"),
    C("umur", "Umur", "int", "umur"),
    C("clone", "Clone", "text", "clone"),
    C("has", "Has", "num", "has"),
    C("standard_tinggi", "Standard Tinggi", "num", "standardtinggi"),
    C("tinggi_rerata", "Tinggi Rerata", "num", "tinggirerata"),
    C("tinggi_on_standard", "Tinggi On Standard", "pct", "tinggionstandard"),
    C("standard_girth", "Standard Girth", "num", "standardgirth"),
    C("girth_rerata", "Girth Rerata", "num", "girthrerata"),
    C("girth_on_standard", "Girth On Standard", "pct", "girthonstandard"),
    C("le", "LE", "num", "le"),
    C("le_per_wk", "LE per Week", "num", "leperwk", "leperweek"),
    C("standard_daun", "Standard Daun", "num", "standarddaun"),
    C("daun_rerata", "Daun Rerata", "num", "daunrerata"),
    C("daun_on_standard", "Daun On Standard", "pct", "daunonstandard"),
    C("bedder_floating", "Bedder Floating", "pct", "bedderfloating"),
    C("weed", "Weed", "pct", "weed"),
    C("kebersihan_sucker_pruning", "Kebersihan Sucker Pruning", "pct", "kebersihansuckerpruning"),
    C("kualitas_sucker_pruning", "Kualitas Sucker Pruning", "pct", "kualitassuckerpruning"),
    C("genangan", "Genangan", "pct", "genangan"),
    C("mealybug", "Mealybug", "pct", "meallybug", "mealybug"),
    C("semut", "Semut", "pct", "semut"),
    C("calon_anakan", "Calon Anakan", "num", "calonanakan"),
    C("jumlah_sucker", "Jumlah Sucker", "num", "jumlahsucker"),
    C("status_girth", "Status Girth", "text", "statusgirth"),
    C("annual", "Annual / Ratoon", "text", "annual")
  ];
  SIZE_GROUPS.forEach(([g, label]) => {
    AGRONOMI_COLUMNS.push(
      C(`c${g}_down`, `${label} Down Grade`, "pct", `${g}down*`),
      C(`c${g}_under`, `${label} Under Standar`, "pct", `${g}under*`),
      C(`c${g}_standar`, `${label} Standar`, "pct", `${g}standar*`),
      C(`c${g}_satisfactory`, `${label} Satisfactory`, "pct", `${g}satis*`),
      C(`c${g}_total`, `${label} Total %`, "pct", `total:${g}`)   // header "Total %" ikut kelompok di kirinya
    );
  });

  const REQUIRED_KEYS = ["pg", "lokasi", "tanggal", "status_umur"];
  const PG_LIST = ["PG1", "PG2", "PG3", "PG4"];
  const agronomiState = { rows: [], year: "all", pg: "all", statusUmur: "all", wilayah: "all", lokasi: "all", week: "all", page: 1, pageSize: 20 };
  let sb = null;
  let staffMode = false;

  /* ---------- UTIL ---------- */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const round2 = (n) => Math.round(n * 100) / 100;
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const pad2 = (n) => String(n).padStart(2, "0");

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

  /* Persen: angka Excel = pecahan (1 = 100%, 1.014 = 101,4%) -> x100; teks "92,3%" -> 92.3 */
  function toPct(v) {
    const n = toNumber(v);
    if (n === null) return null;
    if (typeof v === "number") return round2(n * 100);
    return round2(n);
  }

  /* Tanggal -> teks dd/mm/yyyy. Mengenali: serial Excel, Date, "2026-11-13", "13/11/2026", "11/13/2026" */
  function toDateText(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") {
      const d = XLSX.SSF.parse_date_code(v);
      return d ? `${pad2(d.d)}/${pad2(d.m)}/${d.y}` : String(v);
    }
    if (v instanceof Date) return `${pad2(v.getDate())}/${pad2(v.getMonth() + 1)}/${v.getFullYear()}`;
    const s = String(v).trim();
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) return `${pad2(iso[3])}/${pad2(iso[2])}/${iso[1]}`;
    const m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) {
      let a = +m[1], b = +m[2];
      if (b > 12 && a <= 12) [a, b] = [b, a];            // mm/dd -> dd/mm
      return `${pad2(a)}/${pad2(b)}/${m[3]}`;
    }
    return s;
  }

  function normPG(v) {
    const m = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").match(/^(?:PG)?([1-4])/);
    return m ? "PG" + m[1] : null;
  }

  function convert(col, v) {
    switch (col.type) {
      case "int": { const n = toNumber(v); return n === null ? null : Math.round(n); }
      case "num": return toNumber(v);
      case "pct": return toPct(v);
      case "date": return toDateText(v);
      case "pg": return normPG(v);
      default: {
        if (v === null || v === undefined) return null;
        const s = String(v).trim();
        return s === "" ? null : s;
      }
    }
  }

  const yearOf = (tanggal) => { const m = String(tanggal || "").match(/(\d{4})/); return m ? +m[1] : null; };
  const rowKey = (r) => [r.tanggal, r.lokasi, r.status_umur].join("|");

  /* ---------- LOAD DATA ---------- */
  async function loadAgronomi() {
    const all = [];
    const step = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await sb.from(AGRONOMI_TABLE).select("*")
        .order("id", { ascending: true }).range(from, from + step - 1);
      if (error) throw error;
      all.push(...data);
      if (data.length < step) break;
      from += step;
    }
    agronomiState.rows = all;
  }

  function filteredRows() {
    const { rows, year } = agronomiState;
    return rows.filter((r) => year === "all" || String(r.tahun) === String(year));
  }

  const trim = (v) => String(v ?? "").trim();

  /* Filter tabel yang saling terhubung: Status & Umur -> Wilayah -> Lokasi -> Week.
     Pilihannya hanya berisi data yang cocok dengan Tahun + PG (filter atas) dan filter sebelumnya.
     Filter ini hanya memengaruhi tabel "Data Agronomi". */
  const TABLE_FILTERS = [
    { id: "pgFilter", key: "pg", all: "Semua PG", field: (r) => r.pg },
    { id: "statusUmurFilter", key: "statusUmur", all: "Semua Status & Umur", field: (r) => r.status_umur },
    { id: "wilayahFilter", key: "wilayah", all: "Semua Wilayah", field: (r) => r.wilayah },
    { id: "lokasiFilter", key: "lokasi", all: "Semua Lokasi", field: (r) => r.lokasi, text: true, list: "lokasiList" },
    { id: "weekFilter", key: "week", all: "Semua Week", field: (r) => r.week,
      sort: (a, b) => weekKey(a) - weekKey(b) }
  ];

  /* cocokkan satu baris dengan satu filter; filter "text" (Lokasi) = mengandung teks yang diketik */
  const matchFilter = (f, r) => {
    const want = agronomiState[f.key];
    if (want === "all") return true;
    const v = trim(f.field(r));
    return f.text ? v.toLowerCase().includes(want.toLowerCase()) : v === want;
  };

  function updateTableFilters() {
    const st = agronomiState;
    let rows = filteredRows();
    TABLE_FILTERS.forEach((f) => {
      const values = [...new Set(rows.map((r) => trim(f.field(r))).filter(Boolean))]
        .sort(f.sort || ((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })));
      const sel = $(f.id);
      if (!sel) return;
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

  function tableRows() {
    return filteredRows().filter((r) => TABLE_FILTERS.every((f) => matchFilter(f, r)));
  }

  function fillYearFilter() {
    const sel = $("yearFilter");
    const years = [...new Set(agronomiState.rows.map((r) => r.tahun).filter((v) => v != null))].sort((a, b) => b - a);
    sel.innerHTML = '<option value="all">Semua Tahun</option>' +
      years.map((y) => `<option value="${y}">${y}</option>`).join("");
    if (years.map(String).includes(String(agronomiState.year))) sel.value = agronomiState.year;
    else { agronomiState.year = "all"; sel.value = "all"; }
  }

  /* ---------- TABEL ---------- */
  const fmtPct = (v) => v == null ? "-" : (Math.round(v * 10) / 10).toString().replace(".", ",") + "%";
  const fmtNum = (v) => v == null ? "-" : Number(v).toLocaleString("id-ID", { maximumFractionDigits: 2 });

  function cellHtml(col, r) {
    const v = r[col.key];
    if (col.type === "pct") return fmtPct(v);
    if (col.type === "num") return fmtNum(v);
    if (v === null || v === undefined || v === "") return "-";
    if (col.key === "status_girth") {
      const t = String(v).toLowerCase();
      const style = t === "aman" ? "background:#eaf6ef;color:#185a39"
        : t === "critical" ? "background:#fff6e0;color:#8a6200" : "background:#fff0f0;color:#a43a43";
      return `<span style="${style};padding:3px 9px;border-radius:99px;font-weight:700">${esc(v)}</span>`;
    }
    return esc(v);
  }

  function renderTable() {
    const rows = tableRows();
    const st = agronomiState;
    $("agronomiRecordCount").textContent = rows.length.toLocaleString("id-ID");

    $("agronomiTableHead").innerHTML =
      AGRONOMI_COLUMNS.map((c) => `<th>${esc(c.label)}</th>`).join("") +
      (staffMode ? "<th>Aksi</th>" : "");

    const colSpan = AGRONOMI_COLUMNS.length + (staffMode ? 1 : 0);
    const body = $("agronomiTableBody");

    if (!rows.length) {
      body.innerHTML = `<tr><td class="table-empty" colspan="${colSpan}">Belum ada data.</td></tr>`;
      $("agronomiPagination").innerHTML = "";
      return;
    }

    const totalPages = Math.max(1, Math.ceil(rows.length / st.pageSize));
    if (st.page > totalPages) st.page = totalPages;
    const start = (st.page - 1) * st.pageSize;

    body.innerHTML = rows.slice(start, start + st.pageSize).map((r) =>
      "<tr>" + AGRONOMI_COLUMNS.map((c) => `<td>${cellHtml(c, r)}</td>`).join("") +
      (staffMode ? `<td><button class="icon-btn delete-btn" data-del="${r.id}">🗑 Hapus</button></td>` : "") +
      "</tr>").join("");

    renderPagination(totalPages);
  }

  function renderPagination(total) {
    const cur = agronomiState.page;
    const box = $("agronomiPagination");
    if (total <= 1) { box.innerHTML = ""; return; }
    let from = Math.max(1, cur - 2), to = Math.min(total, cur + 2);
    let html = `<button data-page="${cur - 1}" ${cur === 1 ? "disabled" : ""}>‹</button>`;
    if (from > 1) html += `<button data-page="1">1</button>${from > 2 ? "<span>…</span>" : ""}`;
    for (let p = from; p <= to; p++) html += `<button data-page="${p}" class="${p === cur ? "active" : ""}">${p}</button>`;
    if (to < total) html += `${to < total - 1 ? "<span>…</span>" : ""}<button data-page="${total}">${total}</button>`;
    html += `<button data-page="${cur + 1}" ${cur === total ? "disabled" : ""}>›</button>`;
    box.innerHTML = html;
  }

  function refreshView() { updateTableFilters(); renderTable(); renderSuckerLoc(); renderQuartalCharts(); }

  /* ---------- UPLOAD EXCEL ---------- */
  function sheetRows(wb, name) {
    return XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true });
  }
  const headerRowOf = (aoa) => aoa.slice(0, 20).findIndex((row) => (row || []).some((c) => norm(c) === HEADER_MARKER));

  function pickSheet(wb) {
    return wb.SheetNames.find((n) => n.trim().toLowerCase() === SHEET_NAME) ||
      wb.SheetNames.find((n) => headerRowOf(sheetRows(wb, n)) >= 0);
  }

  function findColumn(n, lastGroup) {
    if (n === "total") return AGRONOMI_COLUMNS.find((c) => c.aliases.includes("total:" + lastGroup));
    return AGRONOMI_COLUMNS.find((c) => c.aliases.some((a) => a.endsWith("*") ? n.startsWith(a.slice(0, -1)) : a === n));
  }

  function parseWorkbook(wb) {
    const sheetName = pickSheet(wb);
    if (!sheetName) throw new Error('Sheet "Data Rekap Agronomi" tidak ditemukan. Sheet yang ada: ' + wb.SheetNames.join(", "));
    const aoa = sheetRows(wb, sheetName);
    const hr = headerRowOf(aoa);
    if (hr < 0) throw new Error('Baris header (kolom "Status dan Umur") tidak ditemukan di 20 baris pertama.');

    const rawHeaders = (aoa[hr] || []).map((h) => (h == null ? "" : String(h).replace(/\s+/g, " ").trim()));
    const idx = {};
    let lastGroup = "";
    rawHeaders.forEach((h, i) => {
      const n = norm(h);
      if (!n) return;
      const g = n.match(/^(\d?(?:psfc|pssc))/);
      if (g) lastGroup = g[1];
      const col = findColumn(n, lastGroup);
      if (col && idx[col.key] === undefined) idx[col.key] = i;
    });

    const missing = AGRONOMI_COLUMNS.filter((c) => REQUIRED_KEYS.includes(c.key) && idx[c.key] === undefined);
    if (missing.length) throw new Error("Kolom wajib tidak ditemukan: " + missing.map((c) => c.label).join(", "));

    const usedHeaders = rawHeaders.filter(Boolean);
    const records = [], bad = [];
    for (let r = hr + 1; r < aoa.length; r++) {
      const row = aoa[r];
      if (!row || row.every((v) => v === null || v === "")) continue;
      const rec = {};
      AGRONOMI_COLUMNS.forEach((c) => { rec[c.key] = idx[c.key] === undefined ? null : convert(c, row[idx[c.key]]); });
      if (!rec.lokasi && !rec.tanggal && !rec.status_umur) continue;

      // "Status dan Umur" di Excel adalah kolom rumus bantu; kalau kosong, susun dari Umur + Status (mis. 6PSFC)
      if (!rec.status_umur && rec.umur != null && rec.status) rec.status_umur = rec.umur + String(rec.status).trim().toUpperCase();

      const why = [];
      if (!rec.pg) why.push("PG tidak valid (" + row[idx.pg] + ")");
      if (!rec.tanggal) why.push("Tanggal kosong");
      if (!rec.lokasi) why.push("Lokasi kosong");
      if (!rec.status_umur) why.push("Status dan Umur kosong");
      if (why.length) { bad.push(`Baris Excel ${r + 1}: ${why.join("; ")}`); continue; }

      if (rec.tahun == null) rec.tahun = yearOf(rec.tanggal);

      const raw = {};                                  // data mentah; header kembar diberi nomor
      rawHeaders.forEach((h, i) => {
        if (!h) return;
        let k = h, n = 2;
        while (k in raw) k = `${h} (${n++})`;
        raw[k] = row[i] ?? null;
      });
      rec.row_data = raw;
      rec.headers = usedHeaders;
      records.push(rec);
    }
    return { sheetName, records, bad };
  }

  async function insertChunks(records, onProgress) {
    for (let i = 0; i < records.length; i += INSERT_CHUNK) {
      const { error } = await sb.from(AGRONOMI_TABLE).insert(records.slice(i, i + INSERT_CHUNK));
      if (error) throw error;
      onProgress?.(Math.min(i + INSERT_CHUNK, records.length), records.length);
    }
  }

  async function handleExcel(file) {
    const btn = $("agronomiUploadBtn");
    const label = btn.textContent;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      let { sheetName, records, bad } = parseWorkbook(wb);

      if (bad.length) {
        const lihat = bad.slice(0, 15).join("\n") + (bad.length > 15 ? `\n... dan ${bad.length - 15} baris lain` : "");
        if (!confirm(`${bad.length} baris bermasalah dan akan DILEWATI:\n\n${lihat}\n\nLanjut dengan ${records.length} baris yang valid?`)) return;
      }
      if (!records.length) { alert("Tidak ada baris data yang bisa dibaca."); return; }

      // buang baris kembar di dalam file (tanggal + lokasi + status/umur)
      const seen = new Map();
      records.forEach((r) => seen.set(rowKey(r), r));
      records = [...seen.values()];

      if (!confirm(`Ditemukan ${records.length} baris di sheet "${sheetName}".\nLanjut upload?`)) return;

      let replace = false;
      if (agronomiState.rows.length) {
        replace = confirm(`Di database sudah ada ${agronomiState.rows.length} baris.\n\nOK = HAPUS data lama lalu ganti dengan file ini\nCancel = TAMBAHKAN saja (baris yang sudah ada dilewati)`);
      }

      let skipped = 0;
      if (!replace && agronomiState.rows.length) {
        const exist = new Set(agronomiState.rows.map(rowKey));
        const before = records.length;
        records = records.filter((r) => !exist.has(rowKey(r)));
        skipped = before - records.length;
      }
      if (!records.length) { alert(`Semua ${skipped} baris sudah ada di database, tidak ada yang ditambahkan.`); return; }

      btn.disabled = true;
      if (replace) {
        btn.textContent = "Menghapus data lama...";
        const { error } = await sb.from(AGRONOMI_TABLE).delete().gte("id", 0);
        if (error) throw error;
      }
      await insertChunks(records, (n, t) => { btn.textContent = `Upload ${n}/${t}...`; });

      await loadAgronomi();
      fillYearFilter();
      agronomiState.page = 1;
      refreshView();
      alert(`Berhasil upload ${records.length} baris.` + (skipped ? `\n${skipped} baris dilewati karena sudah ada.` : ""));
    } catch (err) {
      console.error(err);
      alert("Upload gagal: " + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = label;
      $("agronomiExcelInput").value = "";
    }
  }

  /* ---------- INPUT MANUAL ---------- */
  function buildManualForm() {
    const box = $("agronomiManualFields");
    box.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:0 12px;max-height:55vh;overflow:auto;padding-right:6px";
    box.innerHTML = AGRONOMI_COLUMNS.map((c) => {
      const id = "am_" + c.key;
      const req = REQUIRED_KEYS.includes(c.key) ? "required" : "";
      let input;
      if (c.type === "pg") {
        input = `<select id="${id}" ${req}><option value="">Pilih PG</option>${PG_LIST.map((p) => `<option>${p}</option>`).join("")}</select>`;
      } else if (c.type === "date") {
        input = `<input id="${id}" type="date" ${req}>`;
      } else if (c.type === "pct" || c.type === "int" || c.type === "num") {
        input = `<input id="${id}" type="number" step="any">`;
      } else {
        input = `<input id="${id}" type="text" ${req}>`;
      }
      const suffix = c.type === "pct" ? " (%)" : "";
      return `<div><label for="${id}">${esc(c.label)}${suffix}${req ? " *" : ""}</label>${input}</div>`;
    }).join("");
  }

  const openManual = () => $("agronomiManualModal").classList.remove("hidden");
  const closeManual = () => $("agronomiManualModal").classList.add("hidden");

  async function saveManual(e) {
    e.preventDefault();
    const rec = {};
    AGRONOMI_COLUMNS.forEach((c) => {
      let v = $("am_" + c.key).value;
      if (c.type === "pct") rec[c.key] = v === "" ? null : round2(parseFloat(v));   // sudah dalam %
      else rec[c.key] = v === "" ? null : convert(c, v);
    });
    if (rec.tahun == null) rec.tahun = yearOf(rec.tanggal);
    rec.row_data = { ...rec };
    rec.headers = AGRONOMI_COLUMNS.map((c) => c.label);

    const { error } = await sb.from(AGRONOMI_TABLE).insert(rec);
    if (error) { alert("Gagal menyimpan: " + error.message); return; }
    $("agronomiManualForm").reset();
    closeManual();
    await loadAgronomi();
    fillYearFilter();
    refreshView();
  }

  async function deleteRow(id) {
    if (!confirm("Hapus data ini?")) return;
    const { error } = await sb.from(AGRONOMI_TABLE).delete().eq("id", id);
    if (error) { alert("Gagal menghapus: " + error.message); return; }
    agronomiState.rows = agronomiState.rows.filter((r) => String(r.id) !== String(id));
    fillYearFilter();
    refreshView();
  }

  /* ---------- STAFF / LOGIN (dikelola app.js) ---------- */
  let ready = false;
  document.addEventListener("auth-changed", (e) => {
    staffMode = !!e.detail?.isStaff;
    if (!ready) return;
    renderTable();
  });

  /* ---------- GRAFIK QUARTAL (Down Grade / Under Standard / Standard / Satisfactory per umur analisis) ---------- */
  // Kelompok umur analisis: status + umur tanaman yang dipakai, dan kolom ukuran di Supabase
  const QUARTAL_AGES = [
    { key: "2PSFC", label: "2PSFC", status: "PSFC", umur: 2, col: "c2psfc",
      range: ["≤ 13 cm", "13–18,9 cm", "19–20,9 cm", "≥ 21 cm"] },
    { key: "4PSFC", label: "4PSFC", status: "PSFC", umur: 4, col: "c4psfc",
      range: ["< 36 cm", "36–42,9 cm", "43–45,9 cm", "> 46 cm"] },
    { key: "4PSSC", label: "4PSSC", status: "PSSC", umur: 4, col: "c4pssc",
      range: ["< 28 cm", "28–33 cm", "34–36 cm", "> 36 cm"] },
    { key: "3PSSC", label: "3PSSC", status: "PSSC", umur: 3, col: "c3pssc",
      range: ["< 21 cm", "21–24 cm", "25–27 cm", "> 27 cm"] }
  ];
  const QUARTAL_METRICS = [
    { key: "down", title: "Down Grade" },
    { key: "under", title: "Under Standard" },
    { key: "standar", title: "Standard" },
    { key: "satisfactory", title: "Satisfactory" }
  ];
  const QUARTALS = ["Q1", "Q2", "Q3", "Q4"];
  // Bulan terakhir tiap quartal: Q1 Jan-Mar, Q2 Apr-Jun, Q3 Jul-Sep, Q4 Okt-Des
  // (web lama memakai { Q1: 3, Q2: 5, Q3: 9, Q4: 12 }, yaitu Q2 = Apr-Mei dan Q3 = Jun-Sep)
  const QUARTAL_LAST_MONTH = { Q1: 3, Q2: 6, Q3: 9, Q4: 12 };
  const MONTH_NUM = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
  const QUARTAL_COLORS = ["rgba(23,107,135,0.65)", "rgba(237,113,53,0.65)", "rgba(23,107,44,0.65)", "rgba(21,155,211,0.65)"];
  const quartalCharts = {};
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

  function quartalOf(bulan) {
    const m = MONTH_NUM[String(bulan || "").toLowerCase().match(/^[a-z]+/)?.[0]];
    if (!m) return null;
    return QUARTALS.find((q) => m <= QUARTAL_LAST_MONTH[q]);
  }

  const quartalLabels = {
    id: "quartalLabels",
    afterDatasetsDraw(chart) {
      const ctx = chart.ctx, narrow = chart.width < 520;
      ctx.save();
      ctx.font = `700 ${narrow ? 9 : 10}px Inter, sans-serif`; ctx.fillStyle = "#222";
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

  function renderQuartalCharts() {
    const grid = $("agronomiChartGrid");
    if (!grid) return;
    const ageSel = $("agronomiAgeFilter");
    const ageVal = ageSel ? ageSel.value : QUARTAL_AGES[0].key;

    Object.values(quartalCharts).forEach((c) => { try { c.destroy(); } catch (e) { /* abaikan */ } });
    Object.keys(quartalCharts).forEach((k) => delete quartalCharts[k]);
    grid.innerHTML = "";

    // tahun: sesuai filter; kalau "Semua Tahun" dipakai tahun terbaru di data (supaya tidak tercampur)
    const years = [...new Set(agronomiState.rows.map((r) => r.tahun).filter(Boolean))].sort((a, b) => b - a);
    const year = agronomiState.year === "all" ? years[0] : +agronomiState.year;
    const info = $("agronomiChartInfo");
    if (info) info.textContent = `Tahun ${year ?? "-"} • ${ageVal} • PG1–PG4`;

    if (!year) { grid.innerHTML = '<div class="empty-box" style="grid-column:1/-1">Belum ada data Agronomi.</div>'; return; }
    const yearRows = agronomiState.rows.filter((r) => r.tahun === year);
    const ages = ageVal === "all" ? QUARTAL_AGES : QUARTAL_AGES.filter((a) => a.key === ageVal);
    const narrow = window.innerWidth < 600;
    let count = 0;

    ages.forEach((age) => {
      const rows = yearRows.filter((r) => r.status && r.status.toUpperCase() === age.status && r.umur === age.umur);
      QUARTAL_METRICS.forEach((metric, mi) => {
        const col = `${age.col}_${metric.key}`;
        const datasets = PG_LIST.map((pg, i) => ({
          label: pg,
          backgroundColor: QUARTAL_COLORS[i],
          data: QUARTALS.map((q) => {
            const v = rows.filter((r) => r.pg === pg && quartalOf(r.bulan) === q && r[col] != null).map((r) => +r[col]);
            return v.length ? Math.round(avg(v) * 100) / 100 : null;     // 0 tetap dihitung, kosong diabaikan
          }),
        }));
        if (!datasets.some((d) => d.data.some((v) => v != null))) return;   // tidak ada data -> kartu tidak dibuat

        const card = document.createElement("div");
        card.className = "chart-card";
        const id = `quartal_${age.key}_${metric.key}`;
        card.innerHTML = `<h3>${metric.title} — ${age.label} <small style="font-weight:600;color:var(--muted)">(${age.range[mi]})</small></h3>
          <div class="chart-box"><canvas id="${id}"></canvas></div>`;
        grid.appendChild(card);

        if (typeof Chart === "undefined") return;
        quartalCharts[id] = new Chart($(id), {
          type: "bar",
          data: { labels: QUARTALS, datasets },
          plugins: [quartalLabels],
          options: {
            responsive: true, maintainAspectRatio: false,
            layout: { padding: { top: narrow ? 44 : 20 } },
            interaction: { mode: "index", intersect: false },
            plugins: {
              legend: { position: "bottom" },
              tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? "-" : String(c.raw).replace(".", ",") + "%"}` } },
            },
            scales: { y: { beginAtZero: true, min: 0, max: 100, ticks: { stepSize: 20, callback: (v) => v + "%" } } },
          },
        });
        count++;
      });
    });

    if (!grid.children.length) {
      grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1">Belum ada data grafik untuk tahun ${year} dan umur yang dipilih.</div>`;
    }
  }

  /* ---------- REKAP SUCKER PER LOKASI PER UMUR (pilih Week) ---------- */
  // Warna sel kebersihan (%): merah < 60, kuning 60-90, hijau > 90 — ubah angkanya di bawah kalau standar berbeda
  const SUC_RED_BELOW = 60, SUC_YELLOW_MAX = 90;   // merah < 60, kuning 60-90, hijau > 90
  const weekKey = (w) => { const m = String(w || "").match(/^(\d+)\D+(\d{2})$/); return m ? +m[2] * 100 + +m[1] : 0; };
  const sucState = { week: null };

  function sucColor(v) {
    if (v == null) return "";
    v = Math.round(v * 100) / 100;                                   // 59,996 dianggap 60
    if (v < SUC_RED_BELOW) return "background:#e53935;color:#fff";        // 0 - 59,99  : merah
    if (v <= SUC_YELLOW_MAX) return "background:#ffe14d;color:#3d3300";   // 60 - 90    : kuning
    return "background:#2e9e5b;color:#fff";                               // di atas 90 : hijau
  }

  function renderSuckerLoc() {
    const head = $("sucHead"), body = $("sucBody"), sel = $("sucWeek");
    if (!head || !body || !sel) return;                       // blok HTML belum ditempel

    // Seperti rumus Excel (AVERAGEIFS per Block + Umur): riwayat dikumpulkan per LOKASI, tidak dipecah per PG.
    // Filter Tahun berlaku untuk semua baris; filter PG hanya menentukan lokasi mana yang tampil.
    const { year: fYear, pg: fPg } = agronomiState;
    const lk = (r) => trim(r.lokasi).toUpperCase();
    const base = agronomiState.rows.filter((r) => r.umur != null && r.lokasi &&
      (fYear === "all" || String(r.tahun) === String(fYear)));
    // PG tiap lokasi = PG pada baris PERTAMA lokasi itu (seperti XLOOKUP di Excel), supaya PG yang tidak konsisten antar-week tidak memecah riwayat
    const pgOf = new Map();
    [...base].sort((a, b) => weekKey(a.week) - weekKey(b.week)).forEach((r) => { if (r.pg && !pgOf.has(lk(r))) pgOf.set(lk(r), r.pg); });
    // daftar week (terbaru di atas)
    const weeks = [...new Set(base.map((r) => r.week).filter(Boolean))].sort((a, b) => weekKey(b) - weekKey(a));
    if (sucState.week !== "all" && !weeks.includes(sucState.week)) sucState.week = weeks[0] || null;
    sel.innerHTML = '<option value="all">Semua Week (rata-rata)</option>' +
      weeks.map((w) => `<option value="${esc(w)}">Week ${esc(w)}</option>`).join("");
    sel.value = sucState.week ?? "all";

    // Daftar lokasi = yang diamati pada week terpilih; nilai per umur = riwayat lokasi itu sampai week terpilih (seperti Excel)
    const selKey = sucState.week === "all" ? Infinity : weekKey(sucState.week);
    const listed = new Set(base
      .filter((r) => (sucState.week === "all" || r.week === sucState.week) && (fPg === "all" || pgOf.get(lk(r)) === fPg))
      .map(lk));
    const rows = base.filter((r) => listed.has(lk(r)));   // sama seperti Excel: semua week ikut dirata-rata (tanpa batas week)
    const maxUmur = Math.max(9, ...rows.map((r) => r.umur));
    const umurs = Array.from({ length: maxUmur }, (_, i) => i + 1);

    // kumpulkan: kunci "PG|lokasi" -> umur -> {k:[kebersihan], j:[jumlah sucker]}
    const locs = new Map();
    const put = (map, key, r, meta) => {
      if (!map.has(key)) map.set(key, { ...meta, u: {} });
      const cell = (map.get(key).u[r.umur] ||= { k: [], j: [], c: [] });
      map.get(key).status = r.status;                       // status terbaru
      if (Number.isFinite(r.kebersihan_sucker_pruning)) cell.k.push(+r.kebersihan_sucker_pruning);
      if (Number.isFinite(r.jumlah_sucker)) cell.j.push(+r.jumlah_sucker);
      if (Number.isFinite(r.calon_anakan)) cell.c.push(+r.calon_anakan);
    };
    rows.sort((x, y) => weekKey(x.week) - weekKey(y.week));
    rows.forEach((r) => {
      put(locs, lk(r), r, { pg: pgOf.get(lk(r)) || r.pg, lokasi: trim(r.lokasi) });
    });
    const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

    const cells = (item) => {
      const k = umurs.map((u) => mean(item.u[u]?.k || []));
      const j = umurs.map((u) => mean(item.u[u]?.j || []));
      const c = umurs.map((u) => mean(item.u[u]?.c || []));
      return k.map((v) => `<td style="${sucColor(v)}">${v == null ? "" : fmtPct(v).replace(",0%", "%")}</td>`).join("") +
             j.map((v) => `<td>${v == null ? "" : v.toFixed(1).replace(".", ",")}</td>`).join("") +
             c.map((v) => `<td>${v == null ? "" : v.toFixed(1).replace(".", ",")}</td>`).join("");
    };

    head.innerHTML =
      `<tr><th rowspan="2">Status</th><th rowspan="2">PG</th><th rowspan="2">Lokasi</th>
        <th colspan="${umurs.length}">Rata-rata % Kebersihan Sucker per Umur Tanaman</th>
        <th colspan="${umurs.length}">Rata-rata Jumlah Sucker per Umur Tanaman</th>
        <th colspan="${umurs.length}">Rata-rata Calon Anakan Sucker per Umur Tanaman</th></tr>
       <tr>${[0, 1, 2].map(() => umurs.map((u) => `<th>${u}</th>`).join("")).join("")}</tr>`;

    const locRows = [...locs.values()]
      .sort((a, b) => a.pg.localeCompare(b.pg) || String(a.lokasi).localeCompare(String(b.lokasi), undefined, { numeric: true }))
      .map((l) => `<tr><td>${esc(l.status || "-")}</td><td>${esc(l.pg)}</td><td>${esc(l.lokasi)}</td>${cells(l)}</tr>`);

    // tinggi baris header pertama diukur, supaya baris umur menempel tanpa celah putih
    const h1 = head.rows[0].getBoundingClientRect().height;
    [...head.rows[1].cells].forEach((th) => { th.style.top = Math.max(0, h1 - 1) + "px"; });

    const total = locRows.length;
    body.innerHTML = total ? locRows.join("")
      : `<tr><td class="table-empty" colspan="${3 + umurs.length * 3}">Belum ada data.</td></tr>`;
    const cnt = $("sucCount");
    if (cnt) cnt.textContent = locs.size.toLocaleString("id-ID");
  }

  /* ---------- INIT ---------- */
  document.addEventListener("DOMContentLoaded", async () => {
    sb = getClient();
    if (!sb) {
      $("agronomiTableBody").innerHTML =
        '<tr><td class="table-empty">Client Supabase (qcSupabase) tidak ditemukan. Pastikan app.js dimuat sebelum agronomi.js.</td></tr>';
      console.error("agronomi.js: client Supabase tidak ditemukan");
      return;
    }

    buildManualForm();

    $("yearFilter").addEventListener("change", (e) => { agronomiState.year = e.target.value; agronomiState.page = 1; refreshView(); });
    $("resetFilters").addEventListener("click", () => {
      agronomiState.year = "all"; agronomiState.pg = "all"; agronomiState.page = 1;
      $("yearFilter").value = "all";
      if ($("agronomiAgeFilter")) $("agronomiAgeFilter").selectedIndex = 0;
      refreshView();
    });

    // Filter tabel (saling terhubung) -> hanya tabel Data Agronomi
    TABLE_FILTERS.forEach((f) => {
      const apply = (value) => {
        agronomiState[f.key] = value; agronomiState.page = 1; updateTableFilters(); renderTable();
        if (f.key === "pg") renderSuckerLoc();                 // rekap Sucker mengikuti PG yang dipilih
      };
      let timer;
      if (f.text) {                                            // Lokasi: bisa diketik
        $(f.id)?.addEventListener("input", (e) => {
          clearTimeout(timer);
          timer = setTimeout(() => apply(e.target.value.trim() || "all"), 250);
        });
      } else {
        $(f.id)?.addEventListener("change", (e) => apply(e.target.value));
      }
    });
    $("agronomiTableReset")?.addEventListener("click", () => {
      TABLE_FILTERS.forEach((f) => { agronomiState[f.key] = "all"; });
      agronomiState.page = 1;
      updateTableFilters();
      renderTable();
      renderSuckerLoc();
    });

    $("agronomiAgeFilter")?.addEventListener("change", renderQuartalCharts);
    $("sucWeek")?.addEventListener("change", (e) => { sucState.week = e.target.value; renderSuckerLoc(); });

    $("agronomiPagination").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-page]");
      if (!b || b.disabled) return;
      agronomiState.page = parseInt(b.dataset.page, 10);
      renderTable();
      $("agronomiTableBody").closest(".table-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("agronomiTableBody").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-del]");
      if (b) deleteRow(b.dataset.del);
    });

    $("agronomiUploadBtn").addEventListener("click", () => $("agronomiExcelInput").click());
    $("agronomiExcelInput").addEventListener("change", (e) => { if (e.target.files[0]) handleExcel(e.target.files[0]); });
    $("agronomiAddBtn").addEventListener("click", openManual);
    document.querySelectorAll("[data-close-manual]").forEach((el) => el.addEventListener("click", closeManual));
    $("agronomiManualForm").addEventListener("submit", saveManual);

    // Dokumentasi: bucket + folder SAMA dengan Dokumentasi Sucker di dashboard
    createDocGallery({ gridId: "agronomiDocGrid", btnId: "agronomiDocUploadBtn", inputId: "agronomiDocInput",
      bucket: "agronomi-docs", folder: "agronomi", legacyFolders: ["sucker"], label: "Agronomi" });

    staffMode = typeof isStaff !== "undefined" ? isStaff : false;

    try {
      await loadAgronomi();
      fillYearFilter();
      refreshView();
    } catch (err) {
      console.error(err);
      $("agronomiTableBody").innerHTML =
        `<tr><td class="table-empty">Gagal memuat data: ${esc(err.message || err)}</td></tr>`;
    }
    ready = true;
  });
})();