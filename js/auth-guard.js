/* =====================================================
   auth-guard.js — penjaga halaman (dashboard + semua halaman data)
   Dimuat di <head> SEBELUM app.js. Tanpa login, pengguna
   dikembalikan ke halaman sambutan (index.html).
   ===================================================== */
(function () {
  const ROOT = location.pathname.includes("/pages/") ? "../" : "";
  const LANDING = ROOT + "index.html";

  // sembunyikan halaman sampai sesi terverifikasi (mencegah kilasan isi dashboard)
  document.documentElement.style.visibility = "hidden";
  const reveal = () => { document.documentElement.style.visibility = ""; };
  const toLanding = () => location.replace(LANDING);
  // pengaman: jika pengecekan macet, jangan biarkan halaman kosong selamanya
  setTimeout(() => { if (document.documentElement.style.visibility === "hidden") toLanding(); }, 8000);


  document.addEventListener("DOMContentLoaded", async () => {
    // pengunjung juga perlu tombol Keluar (app.js hanya menampilkannya untuk petugas)
    document.addEventListener("auth-changed", () => {
      [document.getElementById("logoutBtn"), document.getElementById("sidebarLogoutBtn")]
        .forEach((b) => b && b.classList.remove("hidden"));
    });

    if (typeof qcSupabase === "undefined" || !qcSupabase) { toLanding(); return; }

    try {
      const { data } = await qcSupabase.auth.getSession();
      if (!data || !data.session) { toLanding(); return; }
    } catch (e) { toLanding(); return; }
    reveal();

    // keluar dari tab lain / sesi habis -> kembali ke sambutan
    qcSupabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") toLanding();
    });
  });
})();