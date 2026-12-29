// Tema, sayfa çizilmeden ÖNCE uygulanır (beyaz/siyah ekran parlamasını önler).
// CSP satır içi betiklere izin vermediği için ayrı dosya olarak yüklenir.
(function () {
  var theme = 'light';
  try {
    var saved = window.localStorage.getItem('kys-tema');
    if (saved === 'dark' || saved === 'light') theme = saved;
  } catch (e) {
    /* localStorage kullanılamıyor: açık tema */
  }
  var root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.backgroundColor = theme === 'dark' ? '#0D0D0D' : '#FFFFFF';
  root.style.colorScheme = theme;
})();
