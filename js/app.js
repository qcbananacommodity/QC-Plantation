const SUPABASE_URL = "https://zskuxqscpfkcujzavlem.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_FAOUJBu0MbbpRtFUQkP70g_fph0TQjz";
// UID akun petugas di Supabase baru (Authentication > Users)
const STAFF_UID = "2883ad96-49f0-4b2b-b1dd-c8aa75d3d0d4";

const qcSupabase = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;

let isStaff = false;
const $ = (id) => document.getElementById(id);

/* ---------- Sidebar ---------- */
function setupSidebar() {
  const sidebar = $("sidebar"), overlay = $("sidebarOverlay"), btn = $("menuToggle");
  const toggle = (open) => {
    sidebar.classList.toggle("show", open);
    overlay.classList.toggle("show", open);
  };
  btn?.addEventListener("click", () => toggle(!sidebar.classList.contains("show")));
  overlay?.addEventListener("click", () => toggle(false));
}

/* ---------- Login petugas ---------- */
function applyAuthUI() {
  document.querySelectorAll(".staff-only").forEach((el) => el.classList.toggle("hidden", !isStaff));
  const label = isStaff ? "Petugas" : "Pengunjung";
  $("topUserStatus").textContent = "👤 " + label;
  $("sidebarUserStatus").lastElementChild.textContent = label;
  [$("loginBtn"), $("sidebarLoginBtn")].forEach((b) => b?.classList.toggle("hidden", isStaff));
  [$("logoutBtn"), $("sidebarLogoutBtn")].forEach((b) => b?.classList.toggle("hidden", !isStaff));
  document.dispatchEvent(new CustomEvent("auth-changed", { detail: { isStaff } }));
}

async function checkSession() {
  if (!qcSupabase) return applyAuthUI();
  const { data } = await qcSupabase.auth.getSession();
  isStaff = data?.session?.user?.id === STAFF_UID;
  applyAuthUI();
}

function setupLogin() {
  const modal = $("loginModal");
  const open = () => modal.classList.remove("hidden");
  const close = () => modal.classList.add("hidden");
  [$("loginBtn"), $("sidebarLoginBtn")].forEach((b) => b?.addEventListener("click", open));
  modal.querySelectorAll("[data-close-login]").forEach((b) => b.addEventListener("click", close));

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("loginError");
    err.classList.add("hidden");
    const { error } = await qcSupabase.auth.signInWithPassword({
      email: $("loginEmail").value.trim(),
      password: $("loginPassword").value,
    });
    if (error) { err.textContent = error.message; err.classList.remove("hidden"); return; }
    close();
    await checkSession();
  });

  const logout = async () => { await qcSupabase.auth.signOut(); await checkSession(); };
  [$("logoutBtn"), $("sidebarLogoutBtn")].forEach((b) => b?.addEventListener("click", logout));
}

/* ---------- Preview foto (lightbox): foto dibuka di atas halaman, tanpa pindah tab ---------- */
function openLightbox(url, caption = "") {
  let box = document.getElementById("qcLightbox");
  if (!box) {
    box = document.createElement("div");
    box.id = "qcLightbox";
    box.className = "lightbox hidden";
    box.innerHTML = `<button type="button" class="lightbox-close" aria-label="Tutup">×</button>
      <figure class="lightbox-frame"><img alt=""><figcaption></figcaption></figure>`;
    document.body.appendChild(box);

    const close = () => {
      box.classList.add("hidden");
      box.querySelector("img").removeAttribute("src");
      document.body.style.overflow = "";
    };
    box.addEventListener("click", (e) => {            // klik area gelap atau tombol X
      if (e.target === box || e.target.closest(".lightbox-close")) close();
    });
    document.addEventListener("keydown", (e) => {     // tombol Esc
      if (e.key === "Escape" && !box.classList.contains("hidden")) close();
    });
  }
  const img = box.querySelector("img");
  img.src = url;
  img.alt = caption || "Foto dokumentasi";
  const cap = box.querySelector("figcaption");
  cap.textContent = caption;
  cap.classList.toggle("hidden", !caption);
  box.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

/* ---------- Dokumentasi foto (dipakai SEMUA halaman & dashboard) ----------
   - Foto disimpan di Supabase Storage, keterangannya di tabel "dokumentasi".
   - Saat upload, petugas WAJIB mengetik keterangan foto.
   - Tampil 8 foto terbaru; kolom pencarian mencari ke SEMUA foto berdasarkan keterangan.
   - Halaman dan dashboard yang memakai bucket + folder yang sama menampilkan foto yang sama. */
const DOC_CAPTION_TABLE = "dokumentasi";
const DOC_LATEST_COUNT = 8;      // jumlah foto terbaru yang ditampilkan
const DOC_SEARCH_LIMIT = 60;     // batas hasil pencarian

function createDocGallery({ gridId, btnId, inputId, bucket, folder, legacyFolders = [], label }) {
  const grid = document.getElementById(gridId);
  const btn = document.getElementById(btnId);
  const input = document.getElementById(inputId);
  if (!grid || !btn || !input || !qcSupabase) return;

  const folders = [folder, ...legacyFolders];   // folder lama tetap ikut ditampilkan
  const escape = (s) => String(s ?? "").replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const msg = (t) => `<div class="empty-box" style="grid-column:1/-1">${t}</div>`;

  // kolom pencarian (dibuat otomatis di atas galeri)
  const searchWrap = document.createElement("div");
  searchWrap.className = "doc-search";
  searchWrap.innerHTML = `<input type="search" placeholder="🔎 Cari foto berdasarkan keterangan..." autocomplete="off">
    <small class="doc-info"></small>`;
  grid.parentNode.insertBefore(searchWrap, grid);
  const searchInput = searchWrap.querySelector("input");
  const info = searchWrap.querySelector(".doc-info");

  function render(items, emptyText) {
    if (!items.length) { grid.innerHTML = msg(emptyText); return; }
    const petugas = typeof isStaff !== "undefined" && isStaff;
    grid.innerHTML = items.map((x) => {
      const url = qcSupabase.storage.from(bucket).getPublicUrl(x.path).data.publicUrl;
      const date = x.created_at ? new Date(x.created_at).toLocaleDateString("id-ID") : "";
      return `<div class="doc-card">
        <img src="${escape(url)}" alt="${escape(x.cap || "Dokumentasi " + label)}" loading="lazy" data-zoom="${escape(url)}" data-caption="${escape(x.cap || "")}">
        <div class="doc-card-body">
          ${x.cap ? `<p class="doc-caption">${escape(x.cap)}</p>` : ""}
          ${date ? `<small>${date}</small>` : ""}
          ${petugas ? `<div class="doc-actions">
            <button class="icon-btn edit-btn" data-docedit="${escape(x.path)}" data-cap="${escape(x.cap || "")}">✏️ Edit</button>
            <button class="icon-btn delete-btn" data-docdel="${escape(x.path)}">🗑 Hapus</button>
          </div>` : ""}
        </div></div>`;
    }).join("");
  }

  // pencarian: ke SEMUA foto, berdasarkan keterangan
  async function search(keyword) {
    const like = keyword.replace(/[\\%_]/g, "\\$&");
    const results = await Promise.all(folders.map((f) => qcSupabase.from(DOC_CAPTION_TABLE)
      .select("path,keterangan,created_at")
      .like("path", `${bucket}/${f}/%`)
      .ilike("keterangan", `%${like}%`)
      .order("created_at", { ascending: false })
      .limit(DOC_SEARCH_LIMIT)));

    const failed = results.find((r) => r.error);
    if (failed) { grid.innerHTML = msg(`Pencarian gagal (${escape(failed.error.message)}).`); info.textContent = ""; return; }

    const items = results.flatMap((r) => r.data || [])
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, DOC_SEARCH_LIMIT)
      .map((r) => ({ path: r.path.slice(bucket.length + 1), created_at: r.created_at, cap: r.keterangan }));

    info.textContent = items.length ? `${items.length} foto ditemukan` : "";
    render(items, `Tidak ada foto dengan keterangan "${escape(keyword)}".`);
  }

  // tampilan awal: foto terbaru
  async function latest() {
    const results = await Promise.all(folders.map(async (f) => {
      const { data, error } = await qcSupabase.storage.from(bucket)
        .list(f, { limit: DOC_LATEST_COUNT, sortBy: { column: "created_at", order: "desc" } });
      return { f, data: data || [], error };
    }));

    const failed = results.find((r) => r.error);
    if (failed && results.every((r) => r.error)) {
      grid.innerHTML = msg(`Dokumentasi tidak bisa dimuat (${escape(failed.error.message)}).`);
      return;
    }

    const files = results.flatMap((r) => r.data
      .filter((x) => x.id && /\.(jpe?g|png|webp|gif)$/i.test(x.name))
      .map((x) => ({ path: `${r.f}/${x.name}`, created_at: x.created_at })))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, DOC_LATEST_COUNT);

    if (files.length) {
      const { data: rows, error: capErr } = await qcSupabase.from(DOC_CAPTION_TABLE)
        .select("path,keterangan").in("path", files.map((x) => `${bucket}/${x.path}`));
      if (capErr) console.warn("Keterangan foto belum bisa dimuat (tabel 'dokumentasi' sudah dibuat?):", capErr.message);
      const caps = {};
      (rows || []).forEach((r) => { caps[r.path] = r.keterangan; });
      files.forEach((x) => { x.cap = caps[`${bucket}/${x.path}`]; });
    }

    info.textContent = files.length ? `Menampilkan ${files.length} foto terbaru` : "";
    render(files, "Belum ada dokumentasi.");
  }

  async function load() {
    const keyword = searchInput.value.trim();
    return keyword ? search(keyword) : latest();
  }

  function askCaption(count, initial = "", question = "") {
    while (true) {
      const text = question || (count > 1
        ? `Ketik keterangan foto (berlaku untuk ${count} foto yang dipilih):`
        : "Ketik keterangan foto:");
      const t = prompt(text, initial);
      if (t === null) return null;                       // dibatalkan
      if (t.trim()) return t.trim();
      alert("Keterangan foto wajib diisi.");
    }
  }

  async function editCaption(path, current) {
    if (typeof isStaff === "undefined" || !isStaff) { alert("Hanya petugas yang dapat mengedit keterangan."); return; }
    const next = askCaption(1, current, "Edit keterangan foto:");
    if (next === null || next === current) return;
    // upsert: foto lama yang belum punya keterangan juga bisa diberi keterangan
    const { error } = await qcSupabase.from(DOC_CAPTION_TABLE)
      .upsert({ path: `${bucket}/${path}`, keterangan: next }, { onConflict: "path" });
    if (error) { alert("Keterangan gagal disimpan: " + error.message); return; }
    load();
  }

  async function upload(files) {
    const caption = askCaption(files.length);
    if (caption === null) { input.value = ""; return; }

    const old = btn.textContent;
    btn.disabled = true;
    try {
      let i = 0;
      for (const f of files) {
        i++;
        btn.textContent = `Upload ${i}/${files.length}...`;
        const safe = f.name.replace(/[^\w.\-]/g, "_");
        const path = `${folder}/${Date.now()}_${i}_${safe}`;
        const { error } = await qcSupabase.storage.from(bucket).upload(path, f, { contentType: f.type });
        if (error) throw error;
        const { error: capErr } = await qcSupabase.from(DOC_CAPTION_TABLE)
          .insert({ path: `${bucket}/${path}`, keterangan: caption });
        if (capErr) {
          console.error(capErr);
          alert("Foto terupload, tetapi keterangannya gagal disimpan: " + capErr.message +
                "\n\nPastikan tabel 'dokumentasi' sudah dibuat di Supabase.");
        }
      }
      searchInput.value = "";          // kembali ke tampilan foto terbaru supaya foto baru langsung terlihat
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

  let timer;
  searchInput.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  btn.addEventListener("click", () => input.click());
  input.addEventListener("change", (e) => { if (e.target.files.length) upload([...e.target.files]); });
  grid.addEventListener("click", async (e) => {
    const img = e.target.closest("img[data-zoom]");
    if (img) return openLightbox(img.dataset.zoom, img.dataset.caption || "");
    const edit = e.target.closest("button[data-docedit]");
    if (edit) return editCaption(edit.dataset.docedit, edit.dataset.cap || "");
    const del = e.target.closest("button[data-docdel]");
    if (!del || !confirm("Hapus foto ini?")) return;
    const path = del.dataset.docdel;
    const { error } = await qcSupabase.storage.from(bucket).remove([path]);
    if (error) { alert("Gagal menghapus: " + error.message); return; }
    await qcSupabase.from(DOC_CAPTION_TABLE).delete().eq("path", `${bucket}/${path}`);
    load();
  });

  document.addEventListener("auth-changed", load);   // tombol Hapus muncul/hilang sesuai login
  load();
  return { load };
}

document.addEventListener("DOMContentLoaded", () => {
  setupSidebar();
  setupLogin();
  checkSession();
});