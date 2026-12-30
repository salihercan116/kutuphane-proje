# Okul Kütüphane Yönetim Sistemi

Okul kütüphanesindeki kitapların kaydı, öğrencilere ödünç verilmesi, iade alınması ve Milli Eğitim Müdürlüğü için Excel kitap listesi alınması amacıyla geliştirilmiş, internet bağlantısı gerektirmeyen yerel web uygulaması.

> Kurulum ve günlük kullanım için **[KURULUM.md](KURULUM.md)** dosyasına bakın.

## Okul bilgisayarına kurulum: Setup.exe

Diğer bilgisayarlara gönderilecek dosya proje kökündeki **`kurulum-guncel.zip`** (aynı içerikteki **`Kurulum.zip`**) arşividir. İçinde yalnızca `Setup.exe` (tek başına çalışan Windows kurulum dosyası) ve `Remove.exe` (kaldırma aracı) bulunur; aynı dosyalar `dist` klasöründe de vardır.

- Node.js çalışma ortamını ve tüm üretim bileşenlerini içerir. Kurulumdan sonra internet gerekmez.
- Masaüstü ve Başlat menüsü kısayolu oluşturur; uygulama arka planda, pencere açmadan çalışır.
- Veriler `C:\ProgramData\KutuphaneUygulamasi` altında saklanır. Klasöre yalnızca SYSTEM, Yöneticiler ve kurulumu yapan Windows kullanıcısı erişebilir.
- Güncelleme verileri koruyarak yapılır; öncesinde veritabanı yedeklenir. Kaldırmada veriler isteğe bağlı olarak korunur.

Ayrıntılar ve Setup.exe'nin nasıl üretildiği: [KURULUM.md §0](KURULUM.md).

## Hızlı başlangıç (geliştirici, Windows)

1. Node.js LTS kurulu olmalıdır (https://nodejs.org).
2. `install.bat` → bağımlılıkları yükler, veritabanını oluşturur, uygulamayı derler (yalnızca ilk kurulumda internet gerekir).
3. `start.bat` → uygulamayı arka planda (CMD penceresi açık kalmadan) başlatır ve tarayıcıda **http://localhost:3000** adresini açar.
4. İlk açılışta okul adı ve yönetici hesabı oluşturulur.

Ana dizinde yalnızca `install.bat` ve `start.bat` bulunur. Yardımcı betikler `scripts\` klasöründedir: `durdur.bat` (uygulamayı durdurur), `derle.bat` (yeniden derler). Sunucu çıktısı `data\sunucu.log` dosyasına yazılır.

## Özellikler

| Bölüm | Özellikler |
|---|---|
| Ana Sayfa | Toplam / kütüphanedeki / ödünçteki / iade süresi geçen / hasarlı / kayıp kitaplar, bugün verilen ve iade alınan kitaplar, hızlı işlemler, son işlemler tablosu |
| Kitap Gir | Manuel kayıt, USB barkod okuyucu, aynı barkod engeli, seri kayıt, raf numarası (son rafı koruma seçeneği) |
| Kitapları Görüntüle | Türkçe karakter ve büyük/küçük harf duyarsız, kelime parçası ve çok kelimeli arama (ad, yazar, barkod, tür, raf, durum; tam barkod eşleşmesi en üstte), birleştirilebilir tür / raf / durum / yazar / kayıt tarihi aralığı filtreleri, Filtreleri Temizle ve sonuç sayısı, filtreye göre Yazdır ve PDF İndir, raf sıralaması, Türkçe alfabetik sıralama, 25/50/100 sayfalama, toplu tür, raf ve kitap durumu güncelleme, toplu silme (yönetici), görüntüle/düzenle/sil/geçmiş, fiziksel durum (Sağlam/Hasarlı/Kayıp) ve durum geçmişi, Excel ile toplu kitap ekleme |
| Raf Yönetimi | Kart ve liste görünümü (seçim hatırlanır), raf oluşturma / yeniden adlandırma / silme (kitap içeren raf silinemez), arama ve sıralama, raf başına toplam / kütüphanede / ödünçte / hasarlı / kayıp sayıları, "Raf Belirtilmemiş" listesi; raf detayında kitap listesi, rafa kitap ekleme (Kitap Gir ekranı raf numarasıyla açılır), Excel, yazdırma ve seçili kitapları başka rafa toplu taşıma. Kitap Gir, kitap düzenleme ve Excel içe aktarmada yeni raf numaraları otomatik olarak raf kaydına dönüşür |
| Türler | Kitap türleri (Roman, Hikâye, Şiir …). Kitap ekleme ve düzenlemede tür ve raf numarası zorunludur; Kitapları Görüntüle ekranında gösterilir, filtrelenir ve aranır. Kitaplarda kullanılan tür silinemez |
| E-postaya yedekleme | Yalnızca yönetici: gönderen ve alıcı adresi ile yönetici şifresi girilir, tek düğmeyle yedek alınıp e-posta ekinde gönderilir. Sunucu ayarları adresin uzantısından bulunur; gönderen adresin uygulama şifresi küçük kutuya bir kez yazılır, şifreli saklanır. Otomatik e-posta yedekleme açılırsa her gün, haftada bir veya ayda bir seçilen saatte kendiliğinden gönderilir; bilgisayar kapalıyken kaçan yedek açılışta gider |
| Uygulama güncellemesi | Yalnızca yönetici: GitHub Releases üzerinden yeni sürüm denetimi ve tek tıkla kurulum |
| Kitap Ödünç İşlemleri → Kitap Ödünç Verme | Öğrenci bilgisi bir kez girilir, ardından birden fazla kitap arka arkaya barkodla eklenir (en fazla 30); eklenen kitaplar tablosu ve özet, aynı kitabın ikinci kez eklenmesi / ödünçteki, hasarlı, kayıp veya Geri Dönüşüm Kutusundaki kitap engeli, onay penceresi; tüm kitaplar tek işlemde verilir, biri bile verilemezse hiçbiri kaydedilmez. İade her kitap için ayrı yapılır. Varsayılan 15 gün iade süresi |
| Kitap Ödünç İşlemleri → Kitap İade Alma | İki aşamalı iade: barkodu yaz/okut → İade Al → onay penceresinde kitap, raf, öğrenci, ödünç ve gecikme bilgisi → İade Al; başarı mesajında kitabın yerleştirileceği raf |
| Kitapları Görüntüle → Ödünç Verilen Kitaplar | Öğrenci adı/soyadı/okul no, kitap adı/yazar/barkod/raf ile (tüm alanlarda veya seçilen alanda) arama; Tüm / Aktif / Süresi Geçen / İade Edilen filtreleri; detay, iade, öğrenci bilgisi düzeltme; **İade Süresini Uzat** (7 / 15 / 30 gün veya özel tarih, isteğe bağlı açıklama; ilk iade tarihi, uzatma sayısı ve uzatma geçmişi saklanır, gecikme durumu yeniden hesaplanır, iade edilmiş kayıtlar uzatılamaz) |
| Kitap Sayımı | Raf veya tüm kütüphane sayımı, barkodla sürekli okutma, yanlış raf tespiti, canlı istatistik, duraklat/devam, sonuç kategorileri, seçerek kayıp işaretleme, sayım geçmişi ve Excel |
| Geri Dönüşüm Kutusu | Yalnızca yönetici. Silinen kitaplar burada tutulur (envanterde görünmez, ödünç verilemez, sayıma girmez); tekli ve toplu geri yükleme (barkod çakışması kontrolü, raf ve durum korunur), geçmişi olmayan kitaplar için çift onaylı kalıcı silme |
| Raporlar | Yazdırılabilir A4 envanter listeleri (Tüm Kitaplar, Raf Bazlı, Kütüphanede, Ödünç Verilen, Hasarlı, Kayıp, MEB Envanter Listesi; dikey/yatay, önizleme, her sayfada tablo başlığı ve sayfa numarası, PDF), MEB kitap envanter raporu (öğrenci bilgisi içermez), raf ve durum içeren ayrıntılı envanter raporu ve 6 rapor daha, kurumsal biçimli Excel; **Eğitim-Öğretim Yılı Raporları** (yıl veya özel tarih aralığı; toplam kitap ve üye, eklenen kitap, ödünç, iade, geciken, okuyan öğrenci sayısı, en çok okunan kitaplar, tür ve ay dağılımı, en aktif okuyucular; yalnızca o döneme ait kayıtlardan hesaplanır. Aktif yılın raporu istenince arşive kaydedilir; biten yılın raporu kendiliğinden arşivlenip kilitlenir ve sonradan değişmez. Otomatik e-posta yedekleme açıksa rapor her yıl 15 Haziran'dan itibaren bir kez PDF olarak gönderilir. Yıl raporu öğrenci adı ve okul numarası içerir, özel tarih aralığı içermez; siyah-beyaz grafikler, MEB logolu A4 yazdırma, PDF ve Excel) |
| İşlem Geçmişi | Tüm işlemlerin (giriş/çıkış dahil) değiştirilemez kaydı; işlem türü, kullanıcı, tarih aralığı ve kitap adı/barkod ile filtreleme, önceki/sonraki değer ayrıntıları, Excel'e aktarma; parola ve öğrenci kişisel bilgisi yazılmaz |
| Personel Yönetimi | Yalnızca yönetici: personel hesabı oluşturma, düzenleme, şifre sıfırlama ve silme; hesap başına üç yetki (Kitap Ödünç Verme, Kitap İade Alma, Üye (Öğrenci) Bilgisi Düzenleme) ve iki ekstra yetki (Kitap Ekleme, Kitap Düzenleme); hepsi varsayılan olarak kapalıdır, kitap silme personele verilemez. Menü, sayfalar ve düğmeler yetkiye göre görünür; her işlem sunucuda da denetlenir |
| Ayarlar | Okul adı, uygulama logosu (varsayılan logo + özel logo yükleme), kütüphane adı, iade süresi, yönetici kullanıcı adı/şifre, bildirim sesleri (aç/kapat, ses seviyesi, test düğmeleri), otomatik yedekleme (15 Günde Bir / 30 Günde Bir / Kapalı, alternatif konum, saklanacak maksimum otomatik yedek sayısı — varsayılan 12, mevcut otomatik yedek sayısı, son başarılı yedekleme, bir sonraki yedekleme tarihi, toplam yedek boyutu), yedek listesi, Şimdi Yedek Al, yedeği indirme ve geri yükleme, eğitim öğretim yılı başlangıç/bitiş günü; **Sistem Sağlık Kontrolü** (yalnızca yönetici: sistem bilgileri, "Tüm Sistemi Kontrol Et" ile 16 kontrol — sunucu, API, veritabanı bağlantısı ve bütünlüğü, migration, yazma izni, yedek klasörü ve son yedeğin doğrulanması, disk alanı, uygulama dosyaları, bağımlılıklar, mükerrer barkod, ödünç tutarsızlıkları, rafsız kitaplar, raf kayıtları, zorunlu alanlar; Sağlıklı / Uyarı / Hata / Kontrol Ediliyor durumları, sorun kartlarında önerilen çözüm ve "İlgili Ekrana Git"; öğrenci bilgisi, parola ve oturum bilgisi içermeyen TXT/JSON tanılama raporu) |

**Açık / koyu tema:** Sağ üstteki anahtarla değiştirilir, seçim `localStorage` içinde (`kys-tema`) saklanır. Renkler `frontend/src/index.css` içindeki CSS değişkenlerinden gelir; Tailwind renkleri bu değişkenlere bağlıdır (`ThemeProvider`, `useTheme`, `ThemeToggle`). Sayfa açılışında yanıp sönmeyi önlemek için tema, `public/theme-init.js` ile React yüklenmeden önce uygulanır.

Uygulamada **öğrenci yönetim modülü bulunmaz**. Öğrenci bilgileri yalnızca ödünç kaydının içinde tutulur.

## Arayüz ölçeği (yazı ve simge boyutu)

Bütün yazı, simge, düğme ve alan boyutları tek dosyadan yönetilir: `frontend/olcek.config.js`. `OLCEK = 1.22` satırı her şeyin özgün boyuta göre %22 büyük olduğunu belirtir (önerilen aralık 1.15 – 1.4). Değeri değiştirdikten sonra `scripts\derle.bat` ile yeniden derleyin.

- Sayfalarda sabit piksel yerine ölçekli sınıflar kullanın: `text-14` (14 px × oran), `min-h-10`, `w-56`; özel ölçü gerekiyorsa `calc(200px*var(--genislik))`.
- Tabloları `TableWrap` içine koyun: ekrana sığmayan tablo yatay kaydırma yerine kendiliğinden kart görünümüne geçer.
- Yazdırılan A4 belgeler ölçekten etkilenmez.

## Teknolojiler

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Backend:** Node.js, Express, TypeScript, Prisma ORM, Zod, bcrypt, ExcelJS, PDFKit, JSZip
- **Veritabanı:** SQLite (`data/kutuphane.db`)

## Klasör yapısı

```
backend/
  prisma/              Veritabanı şeması ve migration dosyaları
  src/controllers/     HTTP katmanı
  src/routes/          API yolları
  src/services/        İş kuralları (kitap, ödünç, Excel, rapor, yedekleme)
  src/middlewares/     Oturum, CSRF, hata yönetimi, dosya yükleme
  src/validators/      Zod doğrulama şemaları
  tests/e2e.mjs        Uçtan uca API testleri
  tests/e2e-kategori-eposta-guncelleme.mjs  Kitap türleri, e-posta yedeği ve güncelleme testleri
  tests/yedek-simulasyon.mjs  Otomatik yedekleme zamanlaması ve saklama sınırı için tarih simülasyonu testi
frontend/
  src/pages/           Ekranlar
  src/components/      Ortak bileşenler (barkod girişi, tablo, modal...)
  src/layouts/         Sol menü + üst bilgi düzeni
  src/services/        API istemcisi
  src/types/           Tip tanımları
data/                  Veritabanı dosyası (install.bat kurulumu)
backups/               Veritabanı yedekleri (install.bat kurulumu)
installer/
  setup.iss            Inno Setup kurulum betiği
  launcher/            Görünmez başlatıcı (KutuphaneUygulamasi.exe) kaynağı
  kaldirici/           Kaldırma aracı (Remove.exe) kaynağı
  scripts/             Paket oluşturma, veritabanı hazırlama, logo üretme betikleri
  assets/              Logo, ICO, sihirbaz görselleri, varsayılan ayarlar
dist/
  Setup.exe            Üretilen kurulum dosyası
  Remove.exe           Üretilen kaldırma aracı
Kurulum.zip            Dağıtım arşivi (yalnızca Setup.exe ve Remove.exe)
kurulum-guncel.zip     Güncel sürümün dağıtım arşivi (Kurulum.zip ile aynı içerik)
```

## REST API

Kimlik doğrulama: `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (ayrıca `GET /api/auth/status`, `POST /api/auth/setup` – yalnızca ilk kurulum)

Kitaplar: `GET/POST /api/books` (liste: `?q=&field=all|name|author|barcode|shelf&status=all|AVAILABLE|LOANED|DAMAGED|LOST&shelf=<raf>|__NONE__&sort=...|shelf_asc|shelf_desc`), `GET/PUT/DELETE /api/books/:id`, `GET /api/books/shelves`, `POST /api/books/bulk-shelf`, `POST /api/books/bulk-type`, `POST /api/books/bulk-condition`, `POST /api/books/bulk-delete` (yalnızca yönetici), `POST /api/books/:id/condition`, `GET /api/books/barcode/:barcode`, `GET /api/books/:id/history`, `POST /api/books/import/preview`, `POST /api/books/import/confirm`, `GET /api/books/import/template`, `GET /api/books/export`

Ödünç: `GET/POST /api/loans`, `POST /api/loans/bulk` (çoklu kitap verme, tek transaction), `GET/PATCH /api/loans/:id`, `POST /api/loans/:id/extend` (`{days: 7|15|30}` veya `{dueDate: "YYYY-AA-GG"}`), `POST /api/loans/return`, `GET /api/loans/overdue`, `GET /api/loans/barcode/:barcode`

Raflar: `GET/POST /api/shelves`, `GET /api/shelves/:id` (`none` = Raf Belirtilmemiş), `PATCH/DELETE /api/shelves/:id`

Eğitim öğretim yılı raporu: `GET /api/reports/school-year/options`, `GET /api/reports/school-year`, `GET /api/reports/school-year.xlsx`, `GET /api/reports/school-year.pdf`, `POST /api/reports/school-year/save` (aktif yılı arşive kaydeder), `PUT /api/settings/school-year`. Sistem sağlığı (yalnızca yönetici): `GET /api/system/info`, `GET /api/system/health/checks`, `POST /api/system/health/check/:id`, `POST /api/system/health/finish`, `GET /api/system/health/report?format=txt|json`

Kitap sayımı: `GET/POST /api/inventory`, `GET /api/inventory/:id`, `GET /api/inventory/:id/items`, `GET /api/inventory/:id/export`, `POST /api/inventory/:id/scan`, `POST /api/inventory/:id/pause`, `POST /api/inventory/:id/resume`, `POST /api/inventory/:id/complete`, `POST /api/inventory/:id/mark-lost`

Diğer: `GET /api/dashboard`, `GET /api/reports` (`?type=meb|all|inventory|available|loaned|overdue|returned|range&from=&to=&status=&shelf=`), `GET/PUT /api/settings`, `PUT /api/settings/account`, `PUT /api/settings/sound`, `PUT /api/settings/backup`, `POST /api/backup` (Şimdi Yedek Al), `GET /api/backup` (yedek al ve indir), `GET /api/backup/status`, `GET /api/backup/list`, `GET /api/backup/download?loc=&name=`, `POST /api/backup/restore` (dosya yükleme), `POST /api/backup/restore-file`

Türler: `GET /api/types` (herkes), `POST`, `PUT /:id`, `DELETE /:id` (Kitap Düzenleme yetkisi). Kitap kaydında `typeId` ve `shelfNumber` zorunludur; listede `bookType=<tür no>|__NONE__` filtresi.

Yalnızca yönetici: `GET/PUT /api/backup/mail`, `POST /api/backup/mail/send`, `GET /api/update`, `POST /api/update/check`, `POST /api/update/install`.

Geri dönüşüm kutusu (yalnızca yönetici): `GET /api/recycle-bin`, `POST /api/recycle-bin/restore`, `DELETE /api/recycle-bin/:id`. İşlem geçmişi (yalnızca yönetici): `GET /api/activity`, `GET /api/activity/filters`, `GET /api/activity/export`. Yazdırma: `GET /api/print/kinds`, `GET /api/print/books`, `GET /api/print/books.pdf`

Veritabanı güncellemeleri: sunucu açılışta bekleyen migration bulursa önce `backups\migration_oncesi_<tarih>.db` yedeğini alır, sonra `prisma migrate deploy` uygular (yedek alınamazsa güncelleme yapılmaz). `install.bat` aynı işlemi `backend\dist\migrate-cli.js` ile yapar.

Sabit yollar dinamik parametreli yollardan önce tanımlanmıştır. Tüm hata mesajları Türkçedir.

Personel hesapları (yalnızca yönetici): `GET/POST /api/staff`, `PATCH/DELETE /api/staff/:id` (`{username, password, permissions: {kitap_verme, kitap_alma, uye_yonetimi, kitap_ekleme, kitap_duzenleme}}`)

## Güvenlik

### Roller ve yetkiler

| Yetki | Açtığı işlemler |
|---|---|
| Yönetici (`ADMIN`) | Tüm işlemler; raporlar, işlem geçmişi, yedekleme, sistem ayarları ve personel hesapları yalnızca yöneticiye açıktır |
| `kitap_verme` | Kitap verme, iade süresini uzatma |
| `kitap_alma` | Kitap iade alma |
| `kitap_ekleme` (ekstra) | Kitap Gir, Excel'den toplu aktarma |
| `kitap_duzenleme` (ekstra) | Kitap bilgisi ve fiziksel durum düzenleme, raflar, kitap sayımı |
| `uye_yonetimi` | Ödünç kaydındaki öğrenci bilgilerini ve iade tarihini düzeltme |
| Yetkisiz personel | Kitap ve raf listelerini görüntüleme; öğrenci bilgileri gizlenir |

**Kitap silme bir yetki değildir:** `DELETE /api/books/:id` ve Geri Dönüşüm Kutusu yalnızca `ADMIN` rolüne açıktır (`requireAdmin`), bütün yetkileri açık personel de 403 alır.

Kurallar sunucuda `src/middlewares/permission.ts` (`requirePermission`) ile rota dosyalarında, arayüzde `frontend/src/utils/permissions.ts` içinde tanımlıdır. Yetkiler her istekte veritabanından okunur, değişiklik açık oturumlarda da hemen geçerli olur. `Users.role` sütununun varsayılanı `ADMIN` olduğundan yeni hesap açan kod rolü her zaman açıkça yazmalıdır.

- Tüm şifre alanlarında (ilk kurulum, giriş, şifre değiştirme) sağdaki göz simgesiyle şifre gösterilip gizlenebilir (`PasswordInput` bileşeni). Şifre varsayılan olarak gizlidir, görünürlük hiçbir yere kaydedilmez; bu yalnızca görünümü değiştirir.
- Parolalar bcrypt (12 tur) ile saklanır; kaynak kodda sabit parola yoktur, yönetici ilk açılışta oluşturulur.
- Oturum: rastgele 256 bit belirteç, veritabanında yalnızca SHA-256 özeti; çerez `HttpOnly` + `SameSite=Strict`. Çıkışta oturum kaydı ve çerez sunucuda silinir, tarayıcıda kullanıcıdan kalan veriler temizlenir (`frontend/src/utils/session.ts`), açık diğer sekmeler de kapanır.
- Adresler: oturum yokken açılan her adres `/giris` sayfasına yönlenir; giriş yapan her hesap ana sayfaya (`/`) gelir.
- Şifre değişince hesabın diğer açık oturumları kapanır; personel şifresi sıfırlanınca veya hesap silinince o kişinin tüm oturumları kapanır.
- CSRF: durum değiştiren isteklerde özel başlık zorunlu + Origin kontrolü.
- Hatalı giriş sınırı: aynı kullanıcı için 5 hatalı denemede 15 dakika kilit.
- Tüm API uçları oturum ister (giriş/kurulum hariç). Girdiler sunucuda Zod ile doğrulanır.
- SQL Injection: Prisma parametreli sorgular. XSS: React çıktı kaçışlama + Content-Security-Policy.
- Öğrenci ad/soyad/okul no işlem loglarına ve sunucu çıktısına yazılmaz.
- Setup.exe kurulumunda veri klasörünün (veritabanı, yedekler, kayıtlar) NTFS izinleri yalnızca SYSTEM, Yöneticiler ve kurulumu başlatan kullanıcıyla sınırlandırılır.
- Aynı kitap için tek aktif ödünç kaydı veritabanında kısmi unique index ile garanti edilir; ödünç ve iade işlemleri transaction içinde yapılır.

## Geliştirme

```powershell
cd backend; npm run dev        # API: http://localhost:3000
cd frontend; npm run dev       # Arayüz: http://localhost:5173 (API'ye proxy)
cd backend; npm run build; npm run test:e2e   # Uçtan uca testler (geçici veritabanı kullanır)
```

Not: Migration dosyasına elle eklenen `Loans_active_book_key` kısmi index'i nedeniyle şema değişikliklerinde `prisma migrate dev` yerine yeni migration'ı `--create-only` ile oluşturup kontrol edin.
