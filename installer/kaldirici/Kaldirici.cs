// Kütüphane Uygulaması - kaldırma aracı (Remove.exe)
// Setup.exe ile kurulan uygulamayı sabit AppId üzerinden bulur ve Inno Setup kaldırıcısını
// (unins000.exe) kullanarak güvenli şekilde kaldırır. Kullanıcıya verileri koruma veya tamamen silme
// seçeneği sunar; silme için ikinci bir onay ister.
//
// - Yalnızca bu uygulamanın sunucusunu durdurur ({app}\runtime\node.exe yolundaki süreçler).
//   Başka uygulamalara ait Node.js süreçlerine dokunmaz.
// - Yalnızca kurulum klasörünü, kısayolları ve "Yüklü uygulamalar" kaydını kaldırır; kullanıcı isterse
//   veri klasörünü (C:\ProgramData\KutuphaneUygulamasi) siler. Başka dosyaya dokunmaz.
//
// Derleme: installer\scripts\paket-olustur.ps1 (.NET Framework csc.exe)

using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Kütüphane Uygulamasını Kaldır")]
[assembly: AssemblyDescription("Kütüphane Uygulaması kaldırma aracı")]
[assembly: AssemblyProduct("Kütüphane Uygulaması")]
[assembly: AssemblyCompany("Okul Kütüphanesi")]
[assembly: AssemblyCopyright("Okul içi kullanım")]
[assembly: AssemblyVersion("1.7.10.0")]
[assembly: AssemblyFileVersion("1.7.10.0")]
[assembly: AssemblyInformationalVersion("1.7.10")]

class Kurulum
{
    public string KaldiriciExe;
    public string KurulumKlasoru;
    public string Surum;
    public bool TumKullanicilar; // HKLM kaydı: yönetici izniyle kurulmuş
    public string KayitYolu;
}

static class Program
{
    public const string Baslik = "Kütüphane Uygulamasını Kaldır";
#if KYS_TEST
    // Yalnızca otomatik kurulum testlerinde kullanılan ayrı kimlik (gerçek kuruluma dokunmaz)
    public const string AppId = "{0B7E4D2A-5C3F-4A61-9E8B-7F2D1C6A9E34}";
#else
    public const string AppId = "{6F3A2C1E-9B4D-4E8A-A1C7-2D5E8F0B3C61}";
#endif
    public const string KayitAnahtari = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\" + AppId + "_is1";

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [STAThread]
    static int Main()
    {
        try { SetProcessDPIAware(); } catch { }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            Kurulum k = KurulumuBul();
            if (k == null)
            {
                MessageBox.Show("Kütüphane Uygulaması bilgisayarınızda kurulu değil.", Baslik, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 0;
            }
            Application.Run(new KaldirmaFormu(k));
            return 0;
        }
        catch (Exception ex)
        {
            MessageBox.Show("Beklenmeyen bir hata oluştu:\n\n" + ex.Message, Baslik, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    public static string VeriKlasoru()
    {
        string ozel = Environment.GetEnvironmentVariable("KYS_DATA_ROOT");
        if (!string.IsNullOrEmpty(ozel)) return Path.GetFullPath(ozel);
#if KYS_TEST
        // Test derlemesi gerçek veri klasörüne asla dokunmamalı
        throw new InvalidOperationException("Test derlemesi için KYS_DATA_ROOT tanımlanmalıdır.");
#else
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "KutuphaneUygulamasi");
#endif
    }

    /// Kurulum kaydını önce tüm kullanıcılar (HKLM, 64 ve 32 bit), sonra geçerli kullanıcı (HKCU) için arar.
    public static Kurulum KurulumuBul()
    {
        var adaylar = new[] {
            new { Kok = RegistryHive.LocalMachine, Gorunum = RegistryView.Registry64, Tum = true },
            new { Kok = RegistryHive.LocalMachine, Gorunum = RegistryView.Registry32, Tum = true },
            new { Kok = RegistryHive.CurrentUser, Gorunum = RegistryView.Default, Tum = false },
        };
        foreach (var a in adaylar)
        {
            try
            {
                using (RegistryKey kok = RegistryKey.OpenBaseKey(a.Kok, a.Gorunum))
                using (RegistryKey key = kok.OpenSubKey(KayitAnahtari))
                {
                    if (key == null) continue;
                    string uninst = (key.GetValue("UninstallString") as string ?? "").Trim().Trim('"');
                    if (uninst.Length == 0 || !File.Exists(uninst)) continue;
                    var k = new Kurulum();
                    k.KaldiriciExe = uninst;
                    k.KurulumKlasoru = (key.GetValue("InstallLocation") as string ?? Path.GetDirectoryName(uninst)).TrimEnd('\\');
                    k.Surum = key.GetValue("DisplayVersion") as string ?? "";
                    k.TumKullanicilar = a.Tum;
                    k.KayitYolu = (a.Tum ? "HKLM\\" : "HKCU\\") + KayitAnahtari;
                    return k;
                }
            }
            catch { }
        }
        return null;
    }

    public static bool KayitVar(Kurulum k)
    {
        try
        {
            RegistryHive hive = k.TumKullanicilar ? RegistryHive.LocalMachine : RegistryHive.CurrentUser;
            foreach (RegistryView v in new[] { RegistryView.Registry64, RegistryView.Registry32 })
                using (RegistryKey kok = RegistryKey.OpenBaseKey(hive, v))
                using (RegistryKey key = kok.OpenSubKey(KayitAnahtari))
                    if (key != null) return true;
        }
        catch { }
        return false;
    }

    public static bool YoneticiMi()
    {
        using (WindowsIdentity id = WindowsIdentity.GetCurrent())
            return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
    }

    // ------------------------------------------------------------------ Sunucuyu durdurma

    /// Yalnızca bu kurulumun runtime\node.exe ve başlatıcı dosyalarıyla çalışan süreçleri durdurur.
    public static int SunucuyuDurdur(string kurulumKlasoru)
    {
        int sayi = 0;
        string[] hedefler = {
            Path.GetFullPath(Path.Combine(kurulumKlasoru, "runtime\\node.exe")),
            Path.GetFullPath(Path.Combine(kurulumKlasoru, "KutuphaneUygulamasi.exe")),
        };
        foreach (string ad in new[] { "node", "KutuphaneUygulamasi" })
        {
            foreach (Process p in Process.GetProcessesByName(ad))
            {
                try
                {
                    string yol = SurecYolu(p.Id);
                    if (yol == null) continue;
                    yol = Path.GetFullPath(yol);
                    foreach (string h in hedefler)
                    {
                        if (string.Equals(yol, h, StringComparison.OrdinalIgnoreCase))
                        {
                            p.Kill();
                            p.WaitForExit(10000);
                            sayi++;
                            break;
                        }
                    }
                }
                catch { }
                finally { p.Dispose(); }
            }
        }
        return sayi;
    }

    static string SurecYolu(int pid)
    {
        IntPtr h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(1024);
            int len = sb.Capacity;
            return QueryFullProcessImageName(h, 0, sb, ref len) ? sb.ToString(0, len) : null;
        }
        finally { CloseHandle(h); }
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);
}

class KaldirmaFormu : Form
{
    readonly Kurulum kurulum;
    readonly string veriKlasoru;

    Panel sayfaSecim, sayfaIlerleme, sayfaSonuc;
    RadioButton koruRadio, silRadio;
    Label baslikLabel, altBaslikLabel, durumLabel, sonucBaslik, sonucMetin;
    Label[] adimLabel;
    ProgressBar ilerleme;
    Button anaButon, iptalButon;
    bool calisiyor;

    static readonly Color Siyah = Color.FromArgb(17, 17, 17);
    static readonly Color Gri = Color.FromArgb(90, 90, 90);
    static readonly Color Cizgi = Color.FromArgb(220, 220, 220);

    public KaldirmaFormu(Kurulum k)
    {
        kurulum = k;
        veriKlasoru = Program.VeriKlasoru();

        SuspendLayout();
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font("Segoe UI", 9F);
        Text = Program.Baslik;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(560, 430);
        BackColor = Color.White;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

        // Üst başlık
        var ust = new Panel { Location = new Point(0, 0), Size = new Size(560, 70), BackColor = Color.White };
        baslikLabel = new Label { Text = "Kütüphane Uygulamasını Kaldır", Font = new Font("Segoe UI", 13F, FontStyle.Bold), ForeColor = Siyah, Location = new Point(20, 12), AutoSize = true };
        altBaslikLabel = new Label { Text = "Kaldırma seçeneğini belirleyin.", ForeColor = Gri, Location = new Point(22, 42), AutoSize = true };
        ust.Controls.Add(baslikLabel);
        ust.Controls.Add(altBaslikLabel);
        var ustCizgi = new Panel { Location = new Point(0, 70), Size = new Size(560, 1), BackColor = Cizgi };
        Controls.Add(ust);
        Controls.Add(ustCizgi);

        sayfaSecim = new Panel { Location = new Point(0, 71), Size = new Size(560, 300) };
        sayfaIlerleme = new Panel { Location = new Point(0, 71), Size = new Size(560, 300), Visible = false };
        sayfaSonuc = new Panel { Location = new Point(0, 71), Size = new Size(560, 300), Visible = false };
        Controls.Add(sayfaSecim);
        Controls.Add(sayfaIlerleme);
        Controls.Add(sayfaSonuc);

        // ---- Sayfa 1: seçim
        var bilgi = new Label
        {
            Location = new Point(22, 12), Size = new Size(516, 84), ForeColor = Siyah,
            Text = "Bu sihirbaz Kütüphane Uygulaması" + (kurulum.Surum.Length > 0 ? " " + kurulum.Surum : "") +
                   " sürümünü bilgisayarınızdan kaldıracak. Çalışan uygulama güvenli şekilde durdurulur; kısayollar ve " +
                   "\"Yüklü uygulamalar\" kaydı kaldırılır.\n\nKurulum konumu: " + kurulum.KurulumKlasoru
        };
        sayfaSecim.Controls.Add(bilgi);

        var grup = new GroupBox { Text = "Kitap kayıtları ve veritabanı", Location = new Point(20, 100), Size = new Size(520, 192), ForeColor = Siyah };
        koruRadio = new RadioButton { Text = "Uygulamayı kaldır, kitap kayıtlarını ve veritabanını koru (önerilen)", Location = new Point(14, 24), Size = new Size(494, 22), Checked = true, Font = new Font("Segoe UI", 9F, FontStyle.Bold) };
        var koruAciklama = new Label { Text = "Uygulama yeniden kurulduğunda kitaplar, ödünç kayıtları, yönetici hesabı ve ayarlar aynen geri gelir.", Location = new Point(32, 47), Size = new Size(476, 34), ForeColor = Gri };
        silRadio = new RadioButton { Text = "Uygulamayı ve tüm kayıtlı verileri tamamen kaldır", Location = new Point(14, 88), Size = new Size(494, 22), Font = new Font("Segoe UI", 9F, FontStyle.Bold) };
        var silAciklama = new Label { Text = "Kitap kayıtları, ödünç geçmişi, öğrenci bilgileri, yönetici hesabı, ayarlar ve veritabanı yedekleri kalıcı olarak silinir. Bu işlem geri alınamaz.", Location = new Point(32, 111), Size = new Size(476, 34), ForeColor = Gri };
        var veriLabel = new Label { Text = "Veri klasörü: " + veriKlasoru, Location = new Point(14, 152), Size = new Size(494, 34), ForeColor = Gri };
        grup.Controls.Add(koruRadio);
        grup.Controls.Add(koruAciklama);
        grup.Controls.Add(silRadio);
        grup.Controls.Add(silAciklama);
        grup.Controls.Add(veriLabel);
        sayfaSecim.Controls.Add(grup);

        // ---- Sayfa 2: ilerleme
        durumLabel = new Label { Text = "Kaldırma işlemi sürüyor, lütfen bekleyin...", Location = new Point(22, 18), Size = new Size(516, 22), ForeColor = Siyah, Font = new Font("Segoe UI", 9.5F, FontStyle.Bold) };
        ilerleme = new ProgressBar { Location = new Point(22, 48), Size = new Size(516, 18), Style = ProgressBarStyle.Marquee, MarqueeAnimationSpeed = 30 };
        sayfaIlerleme.Controls.Add(durumLabel);
        sayfaIlerleme.Controls.Add(ilerleme);
        string[] adimlar = {
            "Çalışan Kütüphane Uygulaması durduruluyor",
            "Uygulama dosyaları ve kısayollar kaldırılıyor",
            "\"Yüklü uygulamalar\" kaydı kaldırılıyor",
            "Veritabanı ve kayıtlar kontrol ediliyor",
        };
        adimLabel = new Label[adimlar.Length];
        for (int i = 0; i < adimlar.Length; i++)
        {
            adimLabel[i] = new Label { Text = "○  " + adimlar[i], Location = new Point(22, 86 + i * 28), Size = new Size(516, 22), ForeColor = Gri };
            sayfaIlerleme.Controls.Add(adimLabel[i]);
        }

        // ---- Sayfa 3: sonuç
        sonucBaslik = new Label { Location = new Point(22, 18), Size = new Size(516, 26), Font = new Font("Segoe UI", 11F, FontStyle.Bold), ForeColor = Siyah };
        sonucMetin = new Label { Location = new Point(22, 52), Size = new Size(516, 230), ForeColor = Siyah };
        sayfaSonuc.Controls.Add(sonucBaslik);
        sayfaSonuc.Controls.Add(sonucMetin);

        // Alt düğmeler
        var altCizgi = new Panel { Location = new Point(0, 372), Size = new Size(560, 1), BackColor = Cizgi };
        Controls.Add(altCizgi);
        anaButon = new Button { Text = "Kaldır", Location = new Point(352, 388), Size = new Size(92, 28), FlatStyle = FlatStyle.System };
        iptalButon = new Button { Text = "İptal", Location = new Point(452, 388), Size = new Size(92, 28), FlatStyle = FlatStyle.System };
        anaButon.Click += AnaButonTiklandi;
        iptalButon.Click += delegate { Close(); };
        Controls.Add(anaButon);
        Controls.Add(iptalButon);
        // Kaldırma yanlışlıkla Enter tuşuyla başlamasın: varsayılan düğme yok, odak "verileri koru" seçeneğinde
        CancelButton = iptalButon;
        ActiveControl = koruRadio;
        ResumeLayout(false);
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (calisiyor) e.Cancel = true; // kaldırma sürerken pencere kapatılamaz
        base.OnFormClosing(e);
    }

    void AnaButonTiklandi(object sender, EventArgs e)
    {
        if (sayfaSonuc.Visible) { Close(); return; }

        bool tumunuSil = silRadio.Checked;
        if (tumunuSil)
        {
            DialogResult r = MessageBox.Show(this,
                "DİKKAT: Tüm kitap kayıtları, ödünç geçmişi, öğrenci bilgileri, yönetici hesabı, ayarlar ve veritabanı yedekleri KALICI olarak silinecek.\n\n" +
                "Bu işlem geri alınamaz. Devam etmek istiyor musunuz?\n\nSilinecek klasör: " + veriKlasoru,
                Program.Baslik, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
            if (r != DialogResult.Yes) return;
        }

        sayfaSecim.Visible = false;
        sayfaIlerleme.Visible = true;
        altBaslikLabel.Text = tumunuSil ? "Uygulama ve tüm veriler kaldırılıyor." : "Uygulama kaldırılıyor, kitap kayıtları korunuyor.";
        anaButon.Enabled = false;
        iptalButon.Enabled = false;
        calisiyor = true;

        var t = new Thread(() => Kaldir(tumunuSil)) { IsBackground = true };
        t.Start();
    }

    void Adim(int i, bool bitti)
    {
        BeginInvoke((MethodInvoker)delegate
        {
            for (int j = 0; j < adimLabel.Length; j++)
            {
                string metin = adimLabel[j].Text.Substring(3);
                if (j < i || (j == i && bitti)) { adimLabel[j].Text = "✓  " + metin; adimLabel[j].ForeColor = Siyah; adimLabel[j].Font = new Font("Segoe UI", 9F); }
                else if (j == i) { adimLabel[j].Text = "→  " + metin; adimLabel[j].ForeColor = Siyah; adimLabel[j].Font = new Font("Segoe UI", 9F, FontStyle.Bold); }
            }
        });
    }

    void Kaldir(bool tumunuSil)
    {
        bool veriVardi = File.Exists(Path.Combine(veriKlasoru, "data\\kutuphane.db"));
        try
        {
            // 1) Yalnızca bu kurulumun sunucusu durdurulur
            Adim(0, false);
            Program.SunucuyuDurdur(kurulum.KurulumKlasoru);
            Adim(0, true);

            // 2) Inno Setup kaldırıcısı (dosyalar, kısayollar, kayıt). Veri seçimi parametreyle iletilir.
            Adim(1, false);
            var psi = new ProcessStartInfo(kurulum.KaldiriciExe, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART" + (tumunuSil ? " /VERILERISIL" : ""));
            psi.UseShellExecute = true;
            psi.WorkingDirectory = Path.GetTempPath();
            if (kurulum.TumKullanicilar && !Program.YoneticiMi()) psi.Verb = "runas";
            Process p;
            try { p = Process.Start(psi); }
            catch (Win32Exception ex)
            {
                if (ex.NativeErrorCode == 1223)
                {
                    Bitir(false, "Kaldırma iptal edildi", "Kaldırma işlemi için yönetici izni verilmedi. Kütüphane Uygulaması kaldırılmadı; hiçbir dosya değiştirilmedi.");
                    return;
                }
                throw;
            }
            if (p != null) { p.WaitForExit(); p.Dispose(); }

            // Inno kaldırıcısı işi geçici bir kopyasına devreder: kaydın ve kaldırıcının kalkmasını bekle
            Adim(1, true);
            Adim(2, false);
            DateTime son = DateTime.Now.AddMinutes(3);
            while (DateTime.Now < son && (Program.KayitVar(kurulum) || File.Exists(kurulum.KaldiriciExe))) Thread.Sleep(500);
            bool kaldirildi = !Program.KayitVar(kurulum) && !File.Exists(kurulum.KaldiriciExe);
            if (!kaldirildi)
            {
                Bitir(false, "Kaldırma tamamlanamadı",
                    "Kütüphane Uygulaması kaldırılamadı veya işlem yarıda kaldı.\n\nKurulum konumu: " + kurulum.KurulumKlasoru +
                    "\n\nBilgisayarı yeniden başlatıp Remove.exe dosyasını tekrar çalıştırın. Sorun sürerse Windows Ayarlar > Uygulamalar bölümünden kaldırmayı deneyin.");
                return;
            }
            Adim(2, true);

            // 3) Veri klasörü kontrolü
            Adim(3, false);
            if (tumunuSil)
            {
                son = DateTime.Now.AddSeconds(20);
                while (DateTime.Now < son && Directory.Exists(veriKlasoru)) Thread.Sleep(500);
            }
            Adim(3, true);

            var sb = new StringBuilder();
            sb.Append("Kütüphane Uygulaması bilgisayarınızdan kaldırıldı. Uygulama dosyaları, masaüstü ve Başlat menüsü kısayolları ile \"Yüklü uygulamalar\" kaydı kaldırıldı.\n\n");
            if (tumunuSil)
            {
                if (Directory.Exists(veriKlasoru))
                    sb.Append("Veri klasörü tamamen silinemedi (bazı dosyalar kullanımda olabilir). Bilgisayarı yeniden başlattıktan sonra şu klasörü silebilirsiniz:\n" + veriKlasoru);
                else
                    sb.Append("Kitap kayıtları, ödünç geçmişi, ayarlar ve veritabanı yedekleri dahil tüm veriler silindi.");
            }
            else
            {
                sb.Append(veriVardi ? "Kitap kayıtları ve veritabanı korundu:\n" : "Veri klasörü korundu:\n");
                sb.Append(veriKlasoru);
                sb.Append("\n\nKütüphane Uygulamasını yeniden kurduğunuzda mevcut kayıtlarınız otomatik olarak kullanılır.");
            }
            Bitir(true, "Kaldırma tamamlandı", sb.ToString());
        }
        catch (Exception ex)
        {
            Bitir(false, "Kaldırma tamamlanamadı", "Beklenmeyen bir hata oluştu:\n\n" + ex.Message);
        }
    }

    void Bitir(bool basarili, string baslik, string metin)
    {
        BeginInvoke((MethodInvoker)delegate
        {
            calisiyor = false;
            sayfaIlerleme.Visible = false;
            sayfaSonuc.Visible = true;
            altBaslikLabel.Text = basarili ? "İşlem başarıyla tamamlandı." : "İşlem tamamlanamadı.";
            sonucBaslik.Text = baslik;
            sonucMetin.Text = metin;
            anaButon.Text = "Kapat";
            anaButon.Enabled = true;
            iptalButon.Visible = false;
            anaButon.Location = iptalButon.Location;
            anaButon.Focus();
        });
    }
}
