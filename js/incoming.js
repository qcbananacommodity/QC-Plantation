/* =====================================================
   INCOMING BY HAND
   Excel: sheet "DataBase". Header 2 tingkat:
     baris atas  = TANGGAL, WEEK, PH, PG, LOKASI, PRODUCT, TOTAL HAND, BAD, GOOD, dan nama kelompok defect
     baris bawah = singkatan defect (NB, SR, ...), data mulai baris sesudahnya
   Kolom defect dikenali dari NAMA kelompok + singkatannya, bukan dari urutan kolom.
===================================================== */
(() => {
  "use strict";

  /* ================= BAGIAN 1: MESIN HALAMAN (upload, filter, tabel, paginasi) ================= */

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const pad2 = (n) => String(n).padStart(2, "0");
  const round2 = (n) => Math.round(n * 100) / 100;
  const tick = () => new Promise((r) => setTimeout(r, 30));

  /* ---------- KONVERSI NILAI EXCEL ---------- */
  function toNumber(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const s = String(v).replace("%", "").replace(/\s/g, "").replace(",", ".");
    if (s === "" || s === "-") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  /* Persen: angka Excel = pecahan (1 = 100%) -> x100. Teks "92,3%" -> 92.3 */
  function toPct(v) {
    const n = toNumber(v);
    if (n === null) return null;
    return typeof v === "number" ? round2(n * 100) : round2(n);
  }

  /* Tanggal -> "yyyy-mm-dd" (untuk kolom date di Supabase) */
  function toIsoDate(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") {
      const d = XLSX.SSF.parse_date_code(v);
      return d ? `${d.y}-${pad2(d.m)}-${pad2(d.d)}` : null;
    }
    if (v instanceof Date) return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) {
      let a = +m[1], b = +m[2];
      if (b > 12 && a <= 12) [a, b] = [b, a];            // mm/dd -> dd/mm
      return `${m[3]}-${pad2(b)}-${pad2(a)}`;
    }
    return null;
  }

  function normPG(v) {
    const m = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").match(/^(?:PG)?([1-4])/);
    return m ? "PG" + m[1] : null;
  }

  function str(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).replace(/\s+/g, " ").trim();
    return s === "" ? null : s;
  }

  const DataPageUtil = { esc, norm, toNumber, toPct, toIsoDate, normPG, str, round2 };

  const fmtDate = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso ?? "-"); };
  const fmtPct = (v) => v == null ? "-" : (Math.round(v * 10) / 10).toString().replace(".", ",") + "%";
  const fmtNum = (v) => v == null ? "-" : Number(v).toLocaleString("id-ID", { maximumFractionDigits: 2 });

  /* ---------- HALAMAN ---------- */
  const createDataPage = function (cfg) {
    const { table, columns } = cfg;
    const shown = columns.filter((c) => c.show !== false);
    const st = { year: "all", pg: "all", ph: "all", week: "all", q: "", page: 1, pageSize: cfg.pageSize || 20, total: 0, seq: 0 };
    let sb = null;

    const client = () => (typeof qcSupabase !== "undefined" && qcSupabase ? qcSupabase : null);
    const tableMissing = (e) => e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message || ""));

    /* ---------- TABEL ---------- */
    function cellHtml(c, v) {
      if (c.type === "date") return v ? fmtDate(v) : "-";
      if (c.type === "pct") return fmtPct(v);
      if (c.type === "num") return fmtNum(v);
      if (v === null || v === undefined || v === "") return "-";
      return esc(v);
    }

    function renderHead() {
      const head = $("dataTableHead");
      const hasGroups = shown.some((c) => c.group);
      if (!hasGroups) {
        head.innerHTML = "<tr>" + shown.map((c) => `<th>${esc(c.label)}</th>`).join("") + "</tr>";
        return;
      }
      let row1 = "", row2 = "";
      for (let i = 0; i < shown.length; i++) {
        const c = shown[i];
        if (!c.group) { row1 += `<th rowspan="2">${esc(c.label)}</th>`; continue; }
        let n = 1;
        while (i + n < shown.length && shown[i + n].group === c.group) n++;
        row1 += `<th colspan="${n}" class="th-group">${esc(c.group)}</th>`;
        for (let k = 0; k < n; k++) row2 += `<th class="th-sub">${esc(shown[i + k].label)}</th>`;
        i += n - 1;
      }
      head.innerHTML = `<tr>${row1}</tr><tr>${row2}</tr>`;
      const h1 = head.rows[0].offsetHeight;                     // baris 2 menempel tepat di bawah baris 1
      head.querySelectorAll(".th-sub").forEach((th) => { th.style.top = h1 + "px"; });
    }

    function renderBody(rows, message) {
      const body = $("dataTableBody");
      if (message) { body.innerHTML = `<tr><td class="table-empty" colspan="${shown.length}">${message}</td></tr>`; return; }
      if (!rows.length) { body.innerHTML = `<tr><td class="table-empty" colspan="${shown.length}">Belum ada data.</td></tr>`; return; }
      body.innerHTML = rows.map((r) =>
        "<tr>" + shown.map((c) => `<td>${cellHtml(c, r[c.key])}</td>`).join("") + "</tr>").join("");
    }

    function renderPagination() {
      const total = Math.max(1, Math.ceil(st.total / st.pageSize));
      const cur = st.page, box = $("dataPagination");
      if (total <= 1) { box.innerHTML = ""; return; }
      const from = Math.max(1, cur - 2), to = Math.min(total, cur + 2);
      let html = `<button data-page="${cur - 1}" ${cur === 1 ? "disabled" : ""}>‹</button>`;
      if (from > 1) html += `<button data-page="1">1</button>${from > 2 ? "<span>…</span>" : ""}`;
      for (let p = from; p <= to; p++) html += `<button data-page="${p}" class="${p === cur ? "active" : ""}">${p}</button>`;
      if (to < total) html += `${to < total - 1 ? "<span>…</span>" : ""}<button data-page="${total}">${total.toLocaleString("id-ID")}</button>`;
      html += `<button data-page="${cur + 1}" ${cur === total ? "disabled" : ""}>›</button>`;
      box.innerHTML = html;
    }

    /* ---------- BACA DATA (per halaman) ---------- */
    function applyFilters(q) {
      if (st.year !== "all") q = q.eq("tahun", +st.year);
      if (st.pg !== "all") q = q.eq("pg", st.pg);
      if (st.ph !== "all") q = q.eq(cfg.phColumn || "ph", st.ph);
      if (st.week !== "all") q = q.eq("week", +st.week);
      if (st.q) q = q.ilike("lokasi", `%${st.q.replace(/[%,()]/g, "")}%`);
      return q;
    }

    async function loadPage() {
      const my = ++st.seq;
      const from = (st.page - 1) * st.pageSize;
      $("dataRecordCount").textContent = "…";
      let q = sb.from(table).select("id," + shown.map((c) => c.key).join(","), { count: "exact" });
      q = applyFilters(q).order("tanggal", { ascending: true }).order("id", { ascending: true })
        .range(from, from + st.pageSize - 1);
      const { data, count, error } = await q;
      if (my !== st.seq) return;                                  // ada permintaan yang lebih baru
      if (error) {
        console.error(error);
        st.total = 0;
        $("dataRecordCount").textContent = "0";
        $("dataPagination").innerHTML = "";
        renderBody([], tableMissing(error)
          ? `Tabel <b>${esc(table)}</b> belum ada di Supabase. Jalankan file SQL halaman ini di SQL Editor dulu.`
          : "Data tidak bisa dimuat: " + esc(error.message));
        return;
      }
      st.total = count || 0;
      $("dataRecordCount").textContent = st.total.toLocaleString("id-ID");
      if (st.page > 1 && !data.length) { st.page = 1; return loadPage(); }
      renderBody(data);
      renderPagination();
    }

    async function loadYears() {
      const sel = $("yearFilter");
      const one = async (asc) => {
        const { data } = await sb.from(table).select("tahun").not("tahun", "is", null)
          .order("tahun", { ascending: asc }).limit(1);
        return data && data[0] ? data[0].tahun : null;
      };
      const [min, max] = await Promise.all([one(true), one(false)]);
      const years = [];
      if (min != null && max != null) for (let y = max; y >= min; y--) years.push(y);
      sel.innerHTML = '<option value="all">Semua Tahun</option>' + years.map((y) => `<option value="${y}">${y}</option>`).join("");
      if (years.map(String).includes(String(st.year))) sel.value = st.year; else { st.year = "all"; sel.value = "all"; }
    }

    function fillWeeks() {
      let html = '<option value="all">Semua Week</option>';
      for (let w = 1; w <= 53; w++) html += `<option value="${w}">Week ${w}</option>`;
      $("weekFilter").innerHTML = html;
    }

    /* ---------- PILIHAN FILTER YANG SALING TERHUBUNG: Tahun + PG -> PH -> Lokasi -> Week ----------
       Daftar pilihan diambil dari fungsi database (cfg.optionsRpc) karena datanya ratusan ribu baris. */
    const hasOptions = () => !!(cfg.optionsRpc && $("phFilter"));
    const phLabel = cfg.phLabel || "PH";
    let optSeq = 0;
    const sortVals = (a) => [...a].map(String).sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }));

    function setHint(text) {
      const el = $("dataFilterHint");
      if (!el) return;
      el.textContent = text || "";
      el.classList.toggle("hidden", !text);
    }

    async function refreshOptions() {
      if (!hasOptions()) return;
      const my = ++optSeq;
      let opt = null;
      for (let i = 0; i < 2; i++) {                         // ulangi sekali bila PH yang dipilih sudah tidak cocok
        const { data, error } = await sb.rpc(cfg.optionsRpc, {
          p_year: st.year === "all" ? null : +st.year,
          p_pg: st.pg === "all" ? null : st.pg,
          p_ph: st.ph === "all" ? null : st.ph,
          p_q: st.q || null
        });
        if (my !== optSeq) return;                          // ada permintaan yang lebih baru
        if (error) {
          console.warn("Pilihan filter tidak bisa dimuat:", error.message);
          setHint(tableMissing(error) || /function/i.test(error.message || "")
            ? `Pilihan ${phLabel} belum tersedia: jalankan file ${cfg.optionsSqlFile || "SQL filter"} di Supabase (SQL Editor).`
            : "Pilihan filter tidak bisa dimuat: " + error.message);
          return;
        }
        opt = data || {};
        if (st.ph === "all" || (opt.ph || []).map(String).includes(st.ph)) break;
        st.ph = "all";
      }
      setHint("");

      // PH
      const phSel = $("phFilter");
      phSel.innerHTML = `<option value="all">Semua ${phLabel}</option>` +
        sortVals(opt.ph || []).map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
      phSel.value = st.ph;

      // Lokasi: saran ketik (datalist); pencarian tetap "mengandung" teks yang diketik
      const dl = $("lokasiList");
      if (dl) dl.innerHTML = sortVals(opt.lokasi || []).map((v) => `<option value="${esc(v)}"></option>`).join("");

      // Week
      const weeks = [...(opt.week || [])].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
      if (st.week !== "all" && !weeks.includes(+st.week)) st.week = "all";
      $("weekFilter").innerHTML = '<option value="all">Semua Week</option>' +
        weeks.map((w) => `<option value="${w}">Week ${w}</option>`).join("");
      $("weekFilter").value = st.week;
    }

    /* ---------- UPLOAD EXCEL ---------- */
    function parseWorkbook(wb) {
      const sheetName = cfg.pickSheet(wb);
      if (!sheetName) throw new Error(`Sheet ${cfg.sheetHint} tidak ditemukan. Sheet yang ada: ${wb.SheetNames.join(", ")}`);
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null, raw: true });
      const loc = cfg.locate(aoa);
      if (!loc) throw new Error(cfg.headerHint);

      const missing = columns.filter((c) => c.required && loc.idx[c.key] === undefined);
      if (missing.length) throw new Error("Kolom wajib tidak ditemukan: " + missing.map((c) => c.label).join(", "));

      const records = [], bad = [], invalid = {};
      const excelCols = columns.filter((c) => !c.derived);
      for (let r = loc.dataStart; r < aoa.length; r++) {
        const row = aoa[r];
        if (!row || row.every((v) => v === null || v === "" || (typeof v === "string" && !v.trim()))) continue;
        const rec = {};
        excelCols.forEach((c) => {
          const i = loc.idx[c.key];
          if (i === undefined) return;
          const raw = row[i];
          let out;
          switch (c.type) {
            case "int": { const n = toNumber(raw); out = n === null ? null : Math.round(n); break; }
            case "num": out = toNumber(raw); break;
            case "pct": out = toPct(raw); break;
            case "date": out = toIsoDate(raw); break;
            case "pg": out = normPG(raw); break;
            default: out = c.clean ? c.clean(raw) : str(raw);
          }
          if (out === null && raw !== null && raw !== "" && !/^\s*-?\s*$/.test(String(raw)) && c.type !== "text" && c.type !== "pg") {
            invalid[c.label] = (invalid[c.label] || 0) + 1;       // ada isi, tapi bukan angka/tanggal
          }
          rec[c.key] = out;
        });
        cfg.finalize?.(rec);
        const why = columns.filter((c) => c.required && (rec[c.key] === null || rec[c.key] === undefined)).map((c) => c.label + " kosong/tidak valid");
        if (why.length) { bad.push(`Baris Excel ${r + 1}: ${why.join("; ")}`); continue; }
        for (const k in rec) if (rec[k] === null) delete rec[k];   // kolom kosong tidak dikirim (hemat ukuran)
        records.push(rec);
      }
      const warnings = Object.entries(invalid).map(([k, n]) => `${k}: ${n} sel bukan angka (dikosongkan)`);
      return { sheetName, records, bad, warnings };
    }

    const isoToUTC = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
    const utcToIso = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };

    async function dbBounds() {
      const one = async (asc) => {
        const { data } = await sb.from(table).select("tanggal").order("tanggal", { ascending: asc }).limit(1);
        return data && data[0] ? data[0].tanggal : null;
      };
      const [a, b] = await Promise.all([one(true), one(false)]);
      const { count } = await sb.from(table).select("id", { count: "exact", head: true });
      return { min: a, max: b, count: count || 0 };
    }

    /* hapus bertahap per jendela tanggal (hindari timeout) */
    async function deleteRange(a, b, onProgress) {
      const step = (cfg.deleteStepDays || 7) * 86400000;
      const end = isoToUTC(b);
      const start = isoToUTC(a);
      for (let t = start; t <= end; t += step) {
        const to = Math.min(t + step - 86400000, end);
        const { error } = await sb.from(table).delete().gte("tanggal", utcToIso(t)).lte("tanggal", utcToIso(to));
        if (error) throw error;
        onProgress?.(Math.min(100, Math.round(((to - start) / Math.max(1, end - start)) * 100)));
      }
    }

    async function insertAll(records, onProgress) {
      const size = cfg.insertChunk || 1000, par = cfg.insertParallel || 1;
      const chunks = [];
      for (let i = 0; i < records.length; i += size) chunks.push(records.slice(i, i + size));
      let done = 0;
      for (let i = 0; i < chunks.length; i += par) {
        await Promise.all(chunks.slice(i, i + par).map(async (ch) => {
          const { error } = await sb.from(table).insert(ch);
          if (error) throw error;
          done += ch.length;
          onProgress?.(done, records.length);
        }));
      }
    }

    async function handleExcel(file) {
      const btn = $("uploadBtn");
      const label = btn.textContent;
      try {
        btn.disabled = true;
        btn.textContent = "Membaca Excel...";
        await tick();
        const buf = await file.arrayBuffer();
        const wb = cfg.readWorkbook ? cfg.readWorkbook(buf) : XLSX.read(buf, { type: "array" });
        await tick();
        const { sheetName, records, bad, warnings } = parseWorkbook(wb);

        if (bad.length) {
          const lihat = bad.slice(0, 15).join("\n") + (bad.length > 15 ? `\n... dan ${bad.length - 15} baris lain` : "");
          if (!confirm(`${bad.length.toLocaleString("id-ID")} baris bermasalah dan akan DILEWATI:\n\n${lihat}\n\nLanjut dengan ${records.length.toLocaleString("id-ID")} baris yang valid?`)) return;
        }
        if (!records.length) { alert("Tidak ada baris data yang bisa dibaca."); return; }

        let fMin = records[0].tanggal, fMax = records[0].tanggal;
        records.forEach((r) => { if (r.tanggal < fMin) fMin = r.tanggal; if (r.tanggal > fMax) fMax = r.tanggal; });
        const warnText = warnings.length ? "\n\nCatatan:\n" + warnings.slice(0, 8).join("\n") : "";
        if (!confirm(`Ditemukan ${records.length.toLocaleString("id-ID")} baris di sheet "${sheetName}".\nTanggal: ${fmtDate(fMin)} s/d ${fmtDate(fMax)}.${warnText}\n\nLanjut upload?`)) return;

        btn.textContent = "Memeriksa database...";
        const db = await dbBounds();
        let delFrom = fMin, delTo = fMax;
        if (db.count > 0) {
          const all = confirm(
            `Di database sudah ada ${db.count.toLocaleString("id-ID")} baris (tanggal ${fmtDate(db.min)} s/d ${fmtDate(db.max)}).\n\n` +
            `OK = HAPUS SEMUA data lama, lalu ganti dengan isi file ini\n` +
            `Cancel = ganti data HANYA pada rentang tanggal file (${fmtDate(fMin)} s/d ${fmtDate(fMax)}); tanggal lain tetap`);
          if (all) { delFrom = db.min < fMin ? db.min : fMin; delTo = db.max > fMax ? db.max : fMax; }
          if (db.min && db.max) {
            btn.textContent = "Menghapus data lama...";
            await deleteRange(delFrom, delTo, (p) => { btn.textContent = `Menghapus data lama ${p}%...`; });
          }
        }

        await insertAll(records, (n, t) => { btn.textContent = `Upload ${Math.round((n / t) * 100)}% (${n.toLocaleString("id-ID")}/${t.toLocaleString("id-ID")})`; });

        st.page = 1;
        await loadYears();
        await loadPage();
        alert(`Berhasil upload ${records.length.toLocaleString("id-ID")} baris.`);
      } catch (err) {
        console.error(err);
        alert("Upload gagal: " + (err.message || err) +
          "\n\nBila sebagian data sudah masuk, upload ulang file yang sama dan pilih Cancel (ganti rentang tanggal) supaya tidak dobel.");
        try { await loadYears(); await loadPage(); } catch (_) { /* abaikan */ }
      } finally {
        btn.disabled = false;
        btn.textContent = label;
        $("excelInput").value = "";
      }
    }

    /* ---------- PASANG ---------- */
    function bind() {
      // setelah filter berubah: pilihan filter dihitung ulang dulu, baru data dimuat
      const reload = async () => { st.page = 1; await refreshOptions(); loadPage(); };

      // Filter atas: Tahun & PG
      $("yearFilter").addEventListener("change", (e) => { st.year = e.target.value; reload(); });
      $("pgFilter").addEventListener("change", (e) => { st.pg = e.target.value; reload(); });
      $("resetFilters").addEventListener("click", () => {
        st.year = st.pg = "all";
        $("yearFilter").value = $("pgFilter").value = "all";
        reload();
      });

      // Filter tabel: PH -> Lokasi -> Week (hanya memengaruhi tabel; pilihannya mengikuti Tahun & PG di atas)
      $("phFilter")?.addEventListener("change", (e) => { st.ph = e.target.value; reload(); });
      let timer = null;
      $("lokasiSearch").addEventListener("input", (e) => {
        clearTimeout(timer);
        timer = setTimeout(() => { st.q = e.target.value.trim(); reload(); }, 400);
      });
      $("weekFilter").addEventListener("change", (e) => { st.week = e.target.value; st.page = 1; loadPage(); });
      $("tableReset")?.addEventListener("click", () => {
        st.ph = st.week = "all"; st.q = "";
        if ($("phFilter")) $("phFilter").value = "all";
        $("weekFilter").value = "all";
        $("lokasiSearch").value = "";
        reload();
      });
      $("dataPagination").addEventListener("click", (e) => {
        const b = e.target.closest("button[data-page]");
        if (!b || b.disabled) return;
        st.page = +b.dataset.page;
        loadPage();
        $("dataTableBody").closest(".table-panel").scrollIntoView({ behavior: "smooth", block: "start" });
      });
      $("uploadBtn").addEventListener("click", () => $("excelInput").click());
      $("excelInput").addEventListener("change", (e) => { if (e.target.files[0]) handleExcel(e.target.files[0]); });
    }

    document.addEventListener("DOMContentLoaded", async () => {
      sb = client();
      renderHead();
      fillWeeks();
      bind();
      if (!sb) { renderBody([], "Supabase belum terhubung (cek js/app.js)."); return; }
      await loadYears();
      await refreshOptions();
      await loadPage();
    });
  };

  /* ================= BAGIAN 2: ISI HALAMAN INCOMING BY HAND (kolom & cara baca Excel) ================= */
  {
  
  const C = (key, label, type, extra) => ({ key, label, type, ...extra });

  /* ---- kolom utama ---- */
  const COLUMNS = [
    C("tanggal", "Tanggal", "date", { match: "tanggal", required: true }),
    C("week_label", "Week", "text", { match: "week" }),
    C("ph", "PH", "text", { match: "ph" }),
    C("pg", "PG", "pg", { match: "pg", required: true }),
    C("lokasi", "Lokasi", "text", { match: "lokasi", required: true }),
    C("product", "Product", "text", { match: "producthclcp", clean: (v) => { const s = str(v); return s ? s.toUpperCase() : null; } }),
    C("total_hand", "Total Hand", "int", { match: "totalhand" }),
    C("bad", "Bad", "int", { match: "bad" }),
    C("good", "Good", "int", { match: "good" })
  ];

  /* ---- kolom defect: Sebaran (s) & Mayor (m) x Handling (h), Plantation (p), Others (o) ---- */
  const TYPES = [["s", "Sebaran Defect"], ["m", "Mayor Defect"]];
  const AREAS = [
    ["h", "Handling", ["NB", "SR", "SCRT.", "F. LTX", "TB", "DFL", "KC", "NI", "FPS"]],
    ["p", "Plantation", ["OB", "CS", "WS", "FRC", "SPC", "SB", "FS", "AN. D,", "O. LTX", "WM/SM", "CA", "RR"]],
    ["o", "Others", ["UC", "OC", "SF", "FG", "SP", "MQ", "MF", "MS"]]
  ];
  TYPES.forEach(([t, tName]) => {
    AREAS.forEach(([a, aName, labels]) => {
      const group = `${tName} - ${aName}`;
      const gNorm = norm(`${tName}-${aName}`);               // cocok dengan "Sebaran Defect-HANDLING" di Excel
      [...labels, "Total"].forEach((l) => {
        COLUMNS.push(C(`${t}${a}_${norm(l)}`, l, "int", { group, matchGroup: gNorm, matchLabel: norm(l) }));
      });
    });
    COLUMNS.push(C(`${t}_total_defect`, "Total Defect", "int", { group: `${tName} - Total`, matchGroup: norm(`${tName}-Others`), matchLabel: "totaldefect" }));
  });

  /* ---- turunan dari Week "26' 17" -> week 17, tahun 2026 (tidak ditampilkan) ---- */
  COLUMNS.push(C("week", "Week (angka)", "int", { derived: true, show: false }));
  COLUMNS.push(C("tahun", "Tahun", "int", { derived: true, show: false }));

  const headerRow = (aoa) => aoa.slice(0, 15).findIndex((row) => {
    const n = (row || []).map(norm);
    return n.includes("tanggal") && n.includes("lokasi");
  });

  createDataPage({
    table: "incoming_data",
    optionsRpc: "incoming_options",                 // fungsi database untuk pilihan filter (lihat incoming-filter.sql)
    optionsSqlFile: "incoming-filter.sql",
    columns: COLUMNS,
    pageSize: 20,
    insertChunk: 1000,
    insertParallel: 1,
    deleteStepDays: 3,
    sheetHint: '"DataBase"',
    headerHint: 'Baris header (kolom TANGGAL dan LOKASI) tidak ditemukan di 15 baris pertama.',

    /* File besar (±30 MB): baca nama sheet dulu, lalu baca HANYA sheet data supaya hemat memori */
    readWorkbook(buf) {
      const names = XLSX.read(buf, { type: "array", bookSheets: true }).SheetNames;
      const name = names.find((n) => n.trim().toLowerCase() === "database") || names[0];
      return XLSX.read(buf, { type: "array", sheets: name, dense: true });
    },

    pickSheet(wb) {
      return wb.SheetNames.find((n) => n.trim().toLowerCase() === "database" && wb.Sheets[n]) ||
        wb.SheetNames.find((n) => wb.Sheets[n]);
    },

    locate(aoa) {
      const hr = headerRow(aoa);
      if (hr < 0) return null;
      const top = aoa[hr] || [], sub = aoa[hr + 1] || [];
      const idx = {};
      let group = "";
      const len = Math.max(top.length, sub.length);
      for (let i = 0; i < len; i++) {
        const g = norm(top[i]), l = norm(sub[i]);
        if (g) group = g;
        if (!l) {                                              // tidak ada singkatan di baris bawah = kolom utama
          const col = g && COLUMNS.find((c) => c.match === g);
          if (col && idx[col.key] === undefined) idx[col.key] = i;
          continue;
        }
        const col = COLUMNS.find((c) => c.matchGroup === group && c.matchLabel === l);
        if (col && idx[col.key] === undefined) idx[col.key] = i;
      }
      return { idx, dataStart: hr + 2 };
    },

    finalize(rec) {
      const m = String(rec.week_label || "").match(/(\d+)\D+(\d+)/);   // 26' 17
      if (m) { rec.week = +m[2]; rec.tahun = 2000 + +m[1]; }
      else if (rec.tanggal) rec.tahun = +rec.tanggal.slice(0, 4);
    }
  });
}
})();