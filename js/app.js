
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

document.addEventListener("DOMContentLoaded", () => {
  setupSidebar();
  setupLogin();
  checkSession();
});
