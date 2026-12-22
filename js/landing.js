/* =====================================================
   landing.js — halaman sambutan (index.html)
   Dua jalur masuk: Pengunjung (akun bersama) dan Petugas.
   Memakai qcSupabase & STAFF_UID dari app.js.
   ===================================================== */

// Email akun pengunjung bersama (dibuat di Supabase > Authentication > Users).
// Pengunjung hanya mengisi password; emailnya otomatis.
const VIEWER_EMAIL = "pengunjung@qcbanana.id";

(function () {
  const $ = (id) => document.getElementById(id);
  const DASHBOARD = "dashboard.html";

  function openModal(id) { $(id).classList.remove("hidden"); const f = $(id).querySelector("input:not([type=hidden])"); f && setTimeout(() => f.focus(), 50); }
  function closeModal(id) { $(id).classList.add("hidden"); }
  function showError(el, msg) { el.textContent = msg; el.classList.remove("hidden"); }

  function wireModal(id, openBtnId) {
    $(openBtnId).addEventListener("click", () => openModal(id));
    $(id).querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => closeModal(id)));
  }
  // ---- Tombol mata: lihat / sembunyikan password supaya tidak salah ketik ----
  document.querySelectorAll("input[type=password]").forEach((input) => {
    const wrap = document.createElement("span");
    wrap.className = "pw-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const eye = document.createElement("button");
    eye.type = "button";
    eye.className = "pw-eye";
    const set = (show) => {
      input.type = show ? "text" : "password";
      eye.textContent = show ? "🙈" : "👁️";
      eye.title = eye.ariaLabel = show ? "Sembunyikan password" : "Lihat password";
      eye.setAttribute("aria-pressed", String(show));
    };
    eye.addEventListener("click", () => { set(input.type === "password"); input.focus(); });
    wrap.appendChild(eye);
    set(false);
  });
  // modal ditutup -> password kembali tersembunyi
  document.querySelectorAll(".modal [data-close]").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".pw-eye[aria-pressed=true]").forEach((e) => e.click());
  }));

  wireModal("viewerModal", "viewerBtn");
  wireModal("staffModal", "staffBtn");

  async function submit(form, btn, errEl, doLogin) {
    errEl.classList.add("hidden");
    btn.disabled = true;
    const old = btn.textContent; btn.textContent = "Memeriksa...";
    try {
      if (!qcSupabase) throw new Error("Koneksi Supabase belum diatur.");
      const msg = await doLogin();
      if (msg) { showError(errEl, msg); return; }
      location.href = DASHBOARD;
    } catch (e) {
      showError(errEl, e.message || "Login gagal.");
    } finally {
      btn.disabled = false; btn.textContent = old;
    }
  }

  // ---- Login Pengunjung (password saja) ----
  $("viewerForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit(e.target, $("viewerSubmit"), $("viewerError"), async () => {
      const { error } = await qcSupabase.auth.signInWithPassword({
        email: VIEWER_EMAIL, password: $("viewerPassword").value,
      });
      return error ? "Password salah." : null;
    });
  });

  // ---- Login Petugas (email + password, harus akun petugas) ----
  $("staffForm").addEventListener("submit", (e) => {
    e.preventDefault();
    submit(e.target, $("staffSubmit"), $("staffError"), async () => {
      const { data, error } = await qcSupabase.auth.signInWithPassword({
        email: $("staffEmail").value.trim(), password: $("staffPassword").value,
      });
      if (error) return "Email atau password salah.";
      if (data.user.id !== STAFF_UID) {
        await qcSupabase.auth.signOut();
        return "Akun ini bukan akun petugas.";
      }
      return null;
    });
  });

  // ---- Sudah login sebelumnya? tawarkan lanjut ----
  (async function checkExisting() {
    if (!qcSupabase) return;
    const { data } = await qcSupabase.auth.getSession();
    const user = data && data.session && data.session.user;
    if (!user) return;
    $("resume").classList.remove("hidden");
    $("resumeWho").textContent = user.id === STAFF_UID ? "Petugas" : "Pengunjung";
    $("resumeGo").addEventListener("click", () => { location.href = DASHBOARD; });
    $("resumeOut").addEventListener("click", async () => {
      await qcSupabase.auth.signOut();
      $("resume").classList.add("hidden");
    });
  })();
})();