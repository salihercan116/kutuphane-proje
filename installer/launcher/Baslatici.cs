// Kütüphane Uygulaması - görünmez başlatıcı (KutuphaneUygulamasi.exe)
// start.bat ile aynı mantık: sunucu çalışıyorsa yalnızca tarayıcıyı açar, çalışmıyorsa
// sunucuyu pencere açmadan arka planda başlatır, hazır olunca tarayıcıyı açar.
//
// Kullanım:
//   KutuphaneUygulamasi.exe            Uygulamayı başlatır / tarayıcıyı açar
//   KutuphaneUygulamasi.exe /durdur    Bu kurulumun sunucusunu durdurur (yalnızca {app}\runtime\node.exe)
//   KutuphaneUygulamasi.exe /sessiz    Tarayıcıyı açmadan başlatır (test ve bakım için)
//
// Derleme: installer\scripts\paket-olustur.ps1 (.NET Framework csc.exe, ek kurulum gerektirmez)

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Kütüphane Uygulaması")]
[assembly: AssemblyDescription("Kütüphane Uygulaması başlatıcısı")]
[assembly: AssemblyProduct("Kütüphane Uygulaması")]
[assembly: AssemblyCompany("Okul Kütüphanesi")]
[assembly: AssemblyCopyright("Okul içi kullanım")]
[assembly: AssemblyVersion("1.7.10.0")]
[assembly: AssemblyFileVersion("1.7.10.0")]
[assembly: AssemblyInformationalVersion("1.7.10")]

static class Baslatici
{
    const string Baslik = "Kütüphane Uygulaması";

    static string appDir;
    static string dataRoot;
    static Dictionary<string, string> ayarlar;

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            string ozelKok = Environment.GetEnvironmentVariable("KYS_DATA_ROOT");
            dataRoot = !string.IsNullOrEmpty(ozelKok)
                ? Path.GetFullPath(ozelKok)
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "KutuphaneUygulamasi");
            ayarlar = AyarlariOku(Path.Combine(dataRoot, "config", "ayarlar.env"));

            bool durdur = false, sessiz = Environment.GetEnvironmentVariable("KYS_NO_BROWSER") == "1";
            foreach (string a in args)
            {
                string k = a.Trim().ToLowerInvariant();
                if (k == "/durdur" || k == "--durdur") durdur = true;
                if (k == "/sessiz" || k == "--sessiz") sessiz = true;
            }

            if (durdur) return SunucuyuDurdur();
            return Baslat(sessiz);
        }
        catch (UnauthorizedAccessException)
        {
            ErisimYokMesaji();
            return 5;
        }
        catch (Exception ex)
        {
            Hata("Beklenmeyen bir hata oluştu:\n\n" + ex.Message);
            return 1;
        }
    }

    // ------------------------------------------------------------------ Başlatma

    static int Baslat(bool sessiz)
    {
        int port = Port();
        string url = "http://localhost:" + port;
        string veriKlasoru = Path.Combine(dataRoot, "data");
        string beklenenAnahtar = OrnekAnahtari(Path.GetFullPath(veriKlasoru));

        // Aynı anda iki kez çift tıklanırsa ikinci başlatıcı ilkini bekler; ikinci sunucu açılmaz.
        using (var mutex = new Mutex(false, "Local\\KutuphaneUygulamasiBaslatici"))
        {
            bool sahip = false;
            try
            {
                try { sahip = mutex.WaitOne(60000); }
                catch (AbandonedMutexException) { sahip = true; }

                string durum = SunucuDurumu(port, beklenenAnahtar);
                if (durum == "bizim")
                {
                    if (!sessiz) TarayiciAc(url);
                    return 0;
                }
                if (durum == "baska")
                {
                    Hata(port + " numaralı port başka bir program tarafından kullanılıyor.\n\n" +
                         "Başka bir Kütüphane sunucusu (ör. geliştirme sürümü veya start.bat) açık olabilir. " +
                         "Onu kapatın ya da şu dosyadaki PORT değerini değiştirin:\n" +
                         Path.Combine(dataRoot, "config", "ayarlar.env"));
                    return 2;
                }

                string node = Path.Combine(appDir, "runtime\\node.exe");
                string giris = Path.Combine(appDir, "app\\backend\\dist\\index.js");
                if (!File.Exists(node) || !File.Exists(giris))
                {
                    Hata("Uygulama dosyaları eksik. Lütfen Kütüphane Uygulamasını yeniden kurun.\n\nEksik: " + (File.Exists(node) ? giris : node));
                    return 3;
                }

                // Veri klasörü yalnızca uygulamayı kuran kullanıcıya ve yöneticilere açıktır
                if (!VeriKlasorunaErisilebilir())
                {
                    ErisimYokMesaji();
                    return 5;
                }

                foreach (string d in new[] { "data", "backups", "logs", "uploads", "config" })
                    Directory.CreateDirectory(Path.Combine(dataRoot, d));

                string logDir = Path.Combine(dataRoot, "logs");
                string log = Path.Combine(logDir, "sunucu.log");
                string hataLog = Path.Combine(logDir, "sunucu-hata.log");
                LogDondur(log);
                LogDondur(hataLog);

                // Sunucunun ortam değişkenleri (alt süreç bu süreçten devralır)
                foreach (var kv in ayarlar) Environment.SetEnvironmentVariable(kv.Key, kv.Value);
                Environment.SetEnvironmentVariable("NODE_ENV", "production");
                Environment.SetEnvironmentVariable("OPEN_BROWSER", "0");
                Environment.SetEnvironmentVariable("PORT", port.ToString());
                Environment.SetEnvironmentVariable("HOST", Ayar("HOST", "127.0.0.1"));
                Environment.SetEnvironmentVariable("DATA_DIR", veriKlasoru);
                Environment.SetEnvironmentVariable("BACKUP_DIR", Path.Combine(dataRoot, "backups"));
                Environment.SetEnvironmentVariable("KYS_LOG_DIR", logDir);
                Environment.SetEnvironmentVariable("CHECKPOINT_DISABLE", "1");
                Environment.SetEnvironmentVariable("DATABASE_URL", null);

                IntPtr hProcess = SurecBaslat(node, "\"" + node + "\" \"" + giris + "\"", Path.Combine(appDir, "app"), log, hataLog);

                // Sunucu hazır olana kadar bekle (en fazla ~45 sn)
                DateTime son = DateTime.Now.AddSeconds(45);
                while (DateTime.Now < son)
                {
                    Thread.Sleep(400);
                    if (SunucuDurumu(port, beklenenAnahtar) == "bizim")
                    {
                        CloseHandle(hProcess);
                        if (!sessiz) TarayiciAc(url);
                        return 0;
                    }
                    if (WaitForSingleObject(hProcess, 0) == 0) break; // süreç kapandı
                }
                CloseHandle(hProcess);
                Hata("Kütüphane Uygulaması başlatılamadı.\n\nAyrıntılar için kayıt dosyalarına bakın:\n" + hataLog + "\n" + log);
                return 4;
            }
            finally
            {
                if (sahip) mutex.ReleaseMutex();
            }
        }
    }

    /// "bizim": bu kurulumun sunucusu yanıt veriyor; "baska": port başka bir programda; "yok": port boş.
    static string SunucuDurumu(int port, string beklenenAnahtar)
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/auth/status");
            req.Timeout = 2000;
            req.ReadWriteTimeout = 2000;
            req.Proxy = null;
            using (var res = (HttpWebResponse)req.GetResponse())
            {
                string anahtar = res.Headers["X-Kys-Veri"];
                if ((int)res.StatusCode == 200 && string.Equals(anahtar, beklenenAnahtar, StringComparison.OrdinalIgnoreCase)) return "bizim";
                return "baska";
            }
        }
        catch (WebException ex)
        {
            if (ex.Response != null) { ex.Response.Close(); return "baska"; }
        }
        catch { }
        return PortAcik(port) ? "baska" : "yok";
    }

    static bool PortAcik(int port)
    {
        try
        {
            using (var c = new TcpClient())
            {
                var ar = c.BeginConnect("127.0.0.1", port, null, null);
                bool ok = ar.AsyncWaitHandle.WaitOne(700);
                if (ok && c.Connected) { c.EndConnect(ar); return true; }
            }
        }
        catch { }
        return false;
    }

    static string OrnekAnahtari(string veriKlasoru)
    {
        using (var sha = SHA256.Create())
        {
            byte[] h = sha.ComputeHash(Encoding.UTF8.GetBytes(veriKlasoru.ToLowerInvariant()));
            var sb = new StringBuilder();
            for (int i = 0; i < 8; i++) sb.Append(h[i].ToString("x2"));
            return sb.ToString();
        }
    }

    static bool VeriKlasorunaErisilebilir()
    {
        try
        {
            if (Directory.Exists(dataRoot)) Directory.GetFileSystemEntries(dataRoot);
            else if (Directory.Exists(Path.GetDirectoryName(dataRoot))) return true; // ilk çalıştırma: klasör oluşturulacak
            return Directory.Exists(dataRoot);
        }
        catch (UnauthorizedAccessException) { return false; }
        catch (IOException) { return false; }
    }

    static void ErisimYokMesaji()
    {
        Hata("Bu Windows kullanıcısının Kütüphane Uygulaması verilerine erişim izni yok.\n\n" +
             "Öğrenci bilgilerini korumak için kitap ve ödünç kayıtlarına yalnızca uygulamayı kuran Windows kullanıcısı " +
             "ve bilgisayar yöneticileri erişebilir.\n\n" +
             "Uygulamayı kuran kullanıcı hesabıyla oturum açın veya bu kullanıcıya erişim verilmesi için bilgisayar yöneticisine başvurun.\n\n" +
             "Veri klasörü: " + dataRoot);
    }

    static void TarayiciAc(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception ex) { Hata("Tarayıcı açılamadı. Tarayıcınıza şu adresi yazın:\n" + url + "\n\n" + ex.Message); }
    }

    static void LogDondur(string dosya)
    {
        try
        {
            var fi = new FileInfo(dosya);
            if (fi.Exists && fi.Length > 5 * 1024 * 1024)
            {
                string eski = dosya + ".1";
                if (File.Exists(eski)) File.Delete(eski);
                File.Move(dosya, eski);
            }
        }
        catch { }
    }

    // ------------------------------------------------------------------ Durdurma

    /// Yalnızca bu kurulumun runtime\node.exe dosyasıyla çalışan süreçleri durdurur.
    /// Başka uygulamalara ait Node.js süreçlerine dokunmaz.
    static int SunucuyuDurdur()
    {
        string hedef = Path.GetFullPath(Path.Combine(appDir, "runtime\\node.exe"));
        int sayi = 0;
        foreach (Process p in Process.GetProcessesByName("node"))
        {
            try
            {
                string yol = SurecYolu(p.Id);
                if (yol != null && string.Equals(Path.GetFullPath(yol), hedef, StringComparison.OrdinalIgnoreCase))
                {
                    p.Kill();
                    p.WaitForExit(10000);
                    sayi++;
                }
            }
            catch { }
            finally { p.Dispose(); }
        }

        // Aynı kurulumdan açık kalmış başka başlatıcılar (ör. hata penceresi gösteren) güncellemeyi engellemesin
        string buExe = Path.GetFullPath(Process.GetCurrentProcess().MainModule.FileName);
        int buPid = Process.GetCurrentProcess().Id;
        foreach (Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(buExe)))
        {
            try
            {
                if (p.Id == buPid) continue;
                string yol = SurecYolu(p.Id);
                if (yol != null && string.Equals(Path.GetFullPath(yol), buExe, StringComparison.OrdinalIgnoreCase))
                {
                    p.Kill();
                    p.WaitForExit(5000);
                }
            }
            catch { }
            finally { p.Dispose(); }
        }
        return 0;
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

    // ------------------------------------------------------------------ Ayarlar

    static Dictionary<string, string> AyarlariOku(string dosya)
    {
        var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            if (!File.Exists(dosya)) return d;
            foreach (string satir0 in File.ReadAllLines(dosya, Encoding.UTF8))
            {
                string satir = satir0.Trim();
                if (satir.Length == 0 || satir.StartsWith("#")) continue;
                int i = satir.IndexOf('=');
                if (i <= 0) continue;
                string k = satir.Substring(0, i).Trim();
                string v = satir.Substring(i + 1).Trim().Trim('"');
                // Veri konumları başlatıcı tarafından belirlenir
                if (k.Equals("DATA_DIR", StringComparison.OrdinalIgnoreCase) || k.Equals("BACKUP_DIR", StringComparison.OrdinalIgnoreCase) ||
                    k.Equals("DATABASE_URL", StringComparison.OrdinalIgnoreCase)) continue;
                d[k] = v;
            }
        }
        catch { }
        return d;
    }

    static string Ayar(string k, string varsayilan)
    {
        string v;
        return ayarlar.TryGetValue(k, out v) && v.Length > 0 ? v : varsayilan;
    }

    static int Port()
    {
        int p;
        string ortam = Environment.GetEnvironmentVariable("KYS_PORT");
        if (!string.IsNullOrEmpty(ortam) && int.TryParse(ortam, out p) && p > 0 && p < 65536) return p;
        return int.TryParse(Ayar("PORT", "3000"), out p) && p > 0 && p < 65536 ? p : 3000;
    }

    static void Hata(string mesaj)
    {
        MessageBox.Show(mesaj, Baslik, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    // ------------------------------------------------------------------ Win32: pencere açmadan süreç başlatma

    static IntPtr SurecBaslat(string exe, string komut, string calismaKlasoru, string outLog, string errLog)
    {
        var outFs = new FileStream(outLog, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
        var errFs = new FileStream(errLog, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
        try
        {
            byte[] ayrac = Encoding.UTF8.GetBytes("\r\n=== " + DateTime.Now.ToString("dd.MM.yyyy HH:mm:ss") + " başlatıldı ===\r\n");
            outFs.Write(ayrac, 0, ayrac.Length); outFs.Flush();
            errFs.Write(ayrac, 0, ayrac.Length); errFs.Flush();

            IntPtr hOut = outFs.SafeFileHandle.DangerousGetHandle();
            IntPtr hErr = errFs.SafeFileHandle.DangerousGetHandle();
            SetHandleInformation(hOut, 1, 1);
            SetHandleInformation(hErr, 1, 1);

            var si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            si.dwFlags = 0x00000100 | 0x00000001; // STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW
            si.wShowWindow = 0; // SW_HIDE
            si.hStdInput = IntPtr.Zero;
            si.hStdOutput = hOut;
            si.hStdError = hErr;

            const uint CREATE_NO_WINDOW = 0x08000000, CREATE_NEW_PROCESS_GROUP = 0x00000200, CREATE_BREAKAWAY_FROM_JOB = 0x01000000;
            PROCESS_INFORMATION pi;
            // Sunucu, başlatıcı kapandıktan sonra da çalışmaya devam eder
            bool ok = CreateProcess(exe, new StringBuilder(komut), IntPtr.Zero, IntPtr.Zero, true,
                CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB, IntPtr.Zero, calismaKlasoru, ref si, out pi);
            if (!ok)
                ok = CreateProcess(exe, new StringBuilder(komut), IntPtr.Zero, IntPtr.Zero, true,
                    CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP, IntPtr.Zero, calismaKlasoru, ref si, out pi);
            if (!ok) throw new Exception("Sunucu süreci başlatılamadı (Windows hata kodu " + Marshal.GetLastWin32Error() + ").");
            CloseHandle(pi.hThread);
            return pi.hProcess;
        }
        finally
        {
            outFs.Dispose();
            errFs.Dispose();
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX; public int dwY; public int dwXSize; public int dwYSize;
        public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute; public int dwFlags;
        public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2;
        public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes,
        bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);
}
