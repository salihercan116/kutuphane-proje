# Kurulum ve Kullanım Kılavuzu

## 0. Okul bilgisayarına kurulum: Setup.exe (önerilen)

Diğer bilgisayarlara gönderilecek dosya proje kökündeki **`kurulum-guncel.zip`** arşividir (aynı içerikteki `Kurulum.zip` de güncellenir). Arşivin kök dizininde yalnızca iki dosya bulunur:

| Dosya | Görevi |
|---|---|
| `Setup.exe` | Kurulum ve güncelleme sihirbazı (Node.js çalışma ortamı dahil, tek dosya) |
| `Remove.exe` | Kaldırma aracı |

Aynı iki dosya `dist` klasöründe de bulunur. `kurulum-guncel.zip` dosyasını USB bellekle veya e-postayla gönderebilirsiniz. Alan kişi arşivi bir klasöre çıkarır (*sağ tık → Tümünü ayıkla*) ve `Setup.exe` dosyasını çalıştırır. Node.js, internet, BAT dosyası veya komut satırı gerekmez.

1. `Setup.exe` dosyasına çift tıklayın. Yönetici izni istenir.
   - İmzasız olduğu için Windows "Windows kişisel bilgisayarınızı korudu" uyarısı gösterebilir. Bu durumda *Ek bilgi → Yine de çalıştır* seçin.
   - Setup.exe'yi, uygulamayı kullanacak Windows hesabı açıkken çalıştırın (bkz. *Veri güvenliği*).
2. Sihirbazın Türkçe adımları:
   1. Hoş Geldiniz
   2. Kurulum Konumu
   3. Ek İşlemler (masaüstü kısayolu)
   4. Kuruluma Hazır
   5. Hazırlanıyor (güncellemede çalışan uygulamanın durdurulması ve yedek)
   6. Kuruluyor (dosyalar, veritabanı ve klasör izinleri)
   7. Kurulum Tamamlandı
   - Varsayılan kurulum konumu: `C:\Program Files\Kutuphane Uygulamasi`
3. Son ekrandaki **Kütüphane Uygulamasını Başlat** seçeneği uygulamayı açar.

**Kurulumdan sonra:**

- Uygulama masaüstündeki ve Başlat menüsündeki **Kütüphane Uygulaması** simgesiyle açılır.
  - Sunucu arka planda, pencere açmadan başlar ve tarayıcıda **http://localhost:3000** açılır.
  - Uygulama zaten çalışıyorsa ikinci sunucu başlatılmaz.
  - Tarayıcıyı kapatmak uygulamayı kapatmaz.
- Veriler `C:\ProgramData\KutuphaneUygulamasi\` altında, Program Files dışında tutulur:

  | Klasör | İçerik |
  |---|---|
  | `data\` | Veritabanı |
  | `backups\` | Yedekler |
  | `logs\` | `sunucu.log`, `sunucu-hata.log`, `kurulum.log` |
  | `uploads\` | Yüklenen dosyalar |
  | `config\ayarlar.env` | Port, yerel ağ erişimi ve oturum süresi |

- **Veri güvenliği:** Veri klasörü öğrenci bilgileri içerir. Kurulum, klasör izinlerini şöyle ayarlar:
  - Erişebilenler: yalnızca **SYSTEM**, **Yöneticiler** ve Setup.exe'yi başlatan Windows kullanıcısı.
  - Kaldırılan erişimler: *Kullanıcılar*, *Kimliği Doğrulanmış Kullanıcılar* ve *Herkes* gruplarının erişimi.
  - Yönetici şifresi başka bir hesaptan girilse bile erişim, kurulumu başlatan kullanıcıya verilir.
  - Yetkisiz bir Windows kullanıcısı uygulamayı açmaya çalışırsa Türkçe "erişim izni yok" uyarısı görür.
  - Başka bir Windows kullanıcısının da uygulamayı açması gerekiyorsa, bir yönetici komut isteminde şunu çalıştırabilir:
    `icacls "C:\ProgramData\KutuphaneUygulamasi" /grant "KULLANICIADI:(OI)(CI)M"`
- **Güncelleme:** Yeni `Setup.exe` aynı bilgisayarda çalıştırıldığında kendiliğinden güncelleme modunda açılır.
  - Önce çalışan uygulamayı durdurur (yalnızca bu kurulumun sunucusunu).
  - Veritabanını `backups\guncelleme_oncesi_<tarih>.db` olarak yedekler. Yedek alınamazsa kurulum durur.
  - Yeni dosyaları yükler ve eksik veritabanı güncellemelerini (migration) uygular. Sunucu da açılışta bekleyen migration bulursa önce `backups\migration_oncesi_<tarih>.db` yedeğini alır.
  - Kitaplar, ödünç kayıtları, yönetici hesabı, logo ve ayarlar korunur. Boş veritabanı asla üzerine yazılmaz.
  - Eski sürümün geniş klasör izinleri de daraltılır.
  - Son ekranda **Kütüphane Uygulamasını yeniden başlat** seçeneği bulunur.
  - Aynı uygulama için tek bir kurulum kaydı bulunur.
- **Kaldırma (önerilen): `Remove.exe`** dosyasına çift tıklayın.
  - Kurulumu kendiliğinden bulur. Uygulama kurulu değilse *"Kütüphane Uygulaması bilgisayarınızda kurulu değil"* mesajını gösterir.
  - İki seçenek sunar; varsayılan seçenek verileri korumaktır:
    - **Uygulamayı kaldır, kitap kayıtlarını ve veritabanını koru:** Yeniden kurulduğunda her şey geri gelir.
    - **Uygulamayı ve tüm kayıtlı verileri tamamen kaldır:** İkinci bir onaydan sonra veri klasörü kalıcı olarak silinir.
  - Sırasıyla şunları yapar:
    1. Çalışan uygulamayı durdurur.
    2. Uygulama dosyalarını, masaüstü ve Başlat menüsü kısayollarını ve "Yüklü uygulamalar" kaydını kaldırır.
    3. Sonucu Türkçe olarak bildirir.
  - Yönetici izniyle kurulmuş uygulama için yönetici izni ister.
  - Aynı Türkçe seçenekler şu yollarla da kullanılabilir:
    - *Başlat → Kütüphane Uygulaması → Kütüphane Uygulamasını Kaldır*
    - *Ayarlar → Uygulamalar → Yüklü uygulamalar*
    - kurulum klasöründeki `unins000.exe` / **Kütüphane Uygulamasını Kaldır** kısayolu
  - Kaldırma yalnızca bu uygulamanın sunucusunu durdurur; başka Node.js programlarına, başka dosyalara veya Windows sistem dosyalarına dokunmaz.
- **Port değiştirme:** `C:\ProgramData\KutuphaneUygulamasi\config\ayarlar.env` dosyasındaki `PORT` değerini değiştirin. Uygulamayı yeniden başlatmak için bilgisayarı yeniden başlatmanız yeterlidir.
- **Eski kurulumdaki verileri taşıma:** Bu dosyada aşağıda anlatılan `install.bat` yöntemiyle kurulmuş bir uygulamadaki veriler Setup.exe kurulumuna otomatik taşınmaz. Taşımak için:
  1. Eski uygulamada *Ayarlar → Şimdi Yedek Al* (eski sürümlerde *Veritabanını Yedekle*) ile yedek alın.
  2. Eski uygulamayı `scripts\durdur.bat` ile kapatın. İki uygulama aynı 3000 portunu kullanır.
  3. Yeni kurulumda ilk kurulum ekranını geçici bir hesapla tamamlayın.
  4. *Ayarlar → Yedeği Geri Yükle* ile yedeği yükleyin.

### Setup.exe nasıl oluşturulur (geliştirici)

Son kullanıcı bu adımları yapmaz; hazır `kurulum-guncel.zip` arşivini (içinde `Setup.exe` ve `Remove.exe`) kullanır.

1. Geliştirme bilgisayarında Inno Setup 6 kurulu olmalıdır: https://jrsoftware.org/isdl.php veya `winget install JRSoftware.InnoSetup`.
2. Uygulamayı derleyin (`install.bat` veya `scripts\derle.bat`).
3. PowerShell'de `powershell -NoProfile -ExecutionPolicy Bypass -File installer\scripts\paket-olustur.ps1` çalıştırın.
4. Çıktı: `dist\Setup.exe`, `dist\Remove.exe` ve proje kökünde bu ikisini içeren `kurulum-guncel.zip` ile `Kurulum.zip` (içerikleri aynıdır).
   - Her production sürümünde betik iki arşivi de yeniden oluşturur. Arşivde yalnızca iki dosya olduğunu ve dosyaların `dist` ile birebir aynı olduğunu kendisi doğrular.
   - Pakete yalnızca şunlar girer: derlenmiş uygulama, üretim bağımlılıkları, Node.js çalışma ortamı, başlatıcı, logo ve ikonlar.
   - Kaynak kod, testler, `.env` dosyaları ve veritabanları pakete alınmaz.
   - Prisma'nın sakladığı geliştirme bilgisayarı klasör yolları nötr bir yolla değiştirilir. Pakette geliştirme bilgisayarına ait yol veya kullanıcı adı kalırsa betik durur.
5. Derleme sırasında `start.bat` ile açılmış geliştirme sunucusu çalışıyorsa önce `scripts\durdur.bat` ile kapatın. Aksi halde Prisma dosyaları kilitli kalır.

| Dosya | Görevi |
|---|---|
| `installer\setup.iss` | Inno Setup kurulum betiği (sabit AppId, Türkçe sihirbaz, güncelleme/kaldırma mantığı, veri klasörü izinleri) |
| `installer\launcher\Baslatici.cs` | Görünmez başlatıcı `KutuphaneUygulamasi.exe`. `start.bat` ile aynı mantıkla çalışır. `/durdur` parametresi yalnızca bu kurulumun sunucusunu durdurur. |
| `installer\kaldirici\Kaldirici.cs` | `Remove.exe` kaldırma aracı (Windows Forms, Türkçe sihirbaz; kurulumu sabit AppId ile bulur ve Inno kaldırıcısını kullanır) |
| `installer\scripts\paket-olustur.ps1` | Dağıtım klasörünü (`installer\build`) hazırlar, `dist\Setup.exe` ve `dist\Remove.exe` üretir, ikisini `kurulum-guncel.zip` ve `Kurulum.zip` arşivlerine koyar |
| `installer\scripts\veritabani-hazirla.js` | Kurulumda veritabanını oluşturur veya günceller |
| `installer\scripts\logo-olustur.ps1` | `installer\assets\kaynak\meb-logo.jpg` dosyasından `logo.png`, `logo.ico`, `favicon.ico` ve sihirbaz görsellerini üretir |
| `installer\assets\` | Logo, ikon, sihirbaz görselleri, varsayılan `ayarlar.env` |

### GitHub üzerinden güncelleme yayımlama (geliştirici)

1. Güncelleme deposu `backend\package.json` içindeki `guncellemeDeposu` alanındadır (şu an `salihercan116/kutuphane-proje`); değişirse paketi yeniden oluşturun. Uygulama yayınları şifresiz okuduğundan bu depo **herkese açık** olmalıdır; özel depodaki yayınları göremez. Kaynak kod özel kalacaksa yalnızca `Setup.exe` yayınlarının konduğu ayrı, herkese açık bir depo açıp adını bu alana yazın. Alan boşsa güncelleme denetimi kapalıdır. Kurulu bir bilgisayarda `config\ayarlar.env` dosyasına `GUNCELLEME_DEPOSU=kullanici/depo` yazılarak da tanımlanabilir.
2. Yeni sürümün numarasını yükseltip `Setup.exe` dosyasını oluşturun.
3. GitHub'da **Releases → Draft a new release**: etiket `v1.7.0` biçiminde sürüm numarasıdır, açıklama "Yenilikler" bölümünde gösterilir. Dosya olarak `Setup.exe` veya `Kurulum.zip` ekleyip yayımlayın.

Veritabanı, yedek veya `.env` dosyalarını depoya yüklemeyin. Yayına dosya koyabilen herkes okullardaki uygulamayı güncelleyebilir; GitHub hesabında iki aşamalı doğrulamayı açın.

## 1. Gereksinimler (install.bat ile geliştirici/elle kurulum)

- Windows 10 veya 11
- **Node.js LTS** (18 veya üzeri) — https://nodejs.org adresinden "LTS" sürümünü indirip kurun.
- İlk kurulum sırasında internet bağlantısı (bileşenleri indirmek için). Kurulumdan sonra uygulama **internetsiz** çalışır.

## 2. İlk kurulum

1. Proje klasörünü kalıcı bir yere kopyalayın (ör. `C:\Kutuphane`). Masaüstü de olur; klasör yolunda sorun yoktur.
2. `install.bat` dosyasına çift tıklayın. Kurulum şunları yapar:
   - Node.js'in kurulu olduğunu kontrol eder,
   - `backend\.env` ayar dosyasını oluşturur,
   - gerekli bileşenleri yükler,
   - veritabanını (`data\kutuphane.db`) oluşturur,
   - uygulamayı derler.
3. "KURULUM TAMAMLANDI" yazısını gördüğünüzde pencereyi kapatın.

## 3. Uygulamayı başlatma

- `start.bat` dosyasına çift tıklayın. Sunucu **arka planda, pencere açmadan** başlar ve tarayıcı otomatik olarak **http://localhost:3000** adresinde açılır. Başlatma sırasında görünen kısa pencere kendiliğinden kapanır.
- Tarayıcıyı kapatmak uygulamayı kapatmaz. Uygulama zaten çalışıyorsa `start.bat` yalnızca tarayıcıyı açar.
- Uygulamayı durdurmak için `scripts\durdur.bat` dosyasını çalıştırın (veya bilgisayarı kapatın).
- Sunucu çıktısı `data\sunucu.log`, hata çıktısı `data\sunucu.log.hata` dosyasına yazılır.
- Masaüstüne kısayol: `start.bat` dosyasına sağ tıklayın → *Gönder* → *Masaüstü (kısayol oluştur)*.

### Açık / koyu tema

Sağ üstte tarihin yanındaki oval anahtar ile açık (güneş) ve koyu (ay) tema arasında geçiş yapılır. Seçim tarayıcıda hatırlanır; varsayılan açık temadır. Tema değiştirmek sayfayı yenilemez, formlara yazılmış bilgiler kaybolmaz. Anahtar giriş ekranında da bulunur ve klavyeyle (Tab → Enter/Boşluk) kullanılabilir.

### İlk açılış

İlk açılışta "İlk kurulum" ekranı gelir. Okul adını, yönetici kullanıcı adını ve şifresini belirleyin (şifre en az 8 karakter, harf ve rakam içermeli). Bu ekran yalnızca bir kez görünür. Ardından **Ayarlar** bölümünden kütüphane adını, iade süresini ve uygulama logosunu düzenleyebilirsiniz.

### Uygulama logosu

Varsayılan logo T.C. Millî Eğitim Bakanlığı logosudur. Okul içi kullanım içindir; uygulama Bakanlık tarafından geliştirilmiş resmî bir yazılım değildir.

- Logo şu yerlerde görünür: giriş ekranı, sol menü, tarayıcı sekmesi ve Excel raporlarının başlığı.
- Açık temada logo orijinal hâliyle görünür. Koyu temada beyaz, yuvarlak bir zemin üzerinde gösterilir.
- **Ayarlar → Uygulama Logosu → Logo Seç** ile okulunuzun logosunu yükleyebilirsiniz (PNG, JPG veya WEBP, en fazla 500 KB).
  - **Varsayılan Logoya Dön** ile varsayılan logoya geri dönülür.
  - Değişiklik "Ayarları Kaydet" ile uygulanır.
- Logo bu bilgisayarda, veritabanının içinde saklanır ve yedeklere dahildir. İnternet gerekmez.
- WEBP biçimindeki logolar Excel raporlarına eklenemez; o raporlar logosuz oluşturulur.

## 4. Kitapları sisteme aktarma (yaklaşık 2000 kitap)

1. **Kitapları Görüntüle** → **Excel ile Toplu Kitap Ekleme** → **Örnek Şablonu İndir**.
2. Şablonda dört sütun vardır: *Kitap Adı*, *Yazar Adı*, *Kitap Barkod Kodu*, *Raf Numarası*. Barkod ve raf sütunları metin biçimindedir; `000123` gibi baştaki sıfırlar korunur.
   - Raf Numarası isteğe bağlıdır (ör. `1`, `A1`, `B-05`, `RAF-12`); boş bırakılan kitaplar "Raf Belirtilmemiş" olarak görünür.
   - Raf sütunu olmayan eski üç sütunlu şablonlar da kabul edilir.
   - Mevcut bir listeden kopyalıyorsanız barkod sütununu yapıştırmadan önce Excel'de *Hücreleri Biçimlendir → Metin* yapın. (Sıfırları sayı biçimiyle gösterilen hücreler de tanınır.)
3. Dosyayı seçip **Önizle**'ye basın. Eksik bilgiler, dosyada tekrar eden barkodlar ve sistemde zaten kayıtlı barkodlar kırmızı olarak listelenir. Bu aşamada hiçbir kayıt yapılmaz.
4. **Geçerli Kitapları Ekle** ile yalnızca hatasız satırlar eklenir; sonuç raporu gösterilir. Hatalı satırları düzeltip aynı dosyayı tekrar yükleyebilirsiniz (eklenmiş olanlar "zaten kayıtlı" olarak atlanır).

## 5. Günlük kullanım

| İşlem | Adımlar |
|---|---|
| Kitap ekleme | **Kitap Gir** → ad, yazar → barkodu okut (sistem barkodun boş olduğunu kontrol eder, odak "Kitabı Kaydet" butonuna geçer) → Enter veya butona bas. Aynı kitabın birden çok nüshası için **Seri kayıt** kutusunu işaretleyin. |
| Kitap verme | **Kitap İşlemleri → Kitap Ödünç İşlemleri → Kitap Ödünç Verme** → öğrenci adı, soyadı, okul numarası (Enter bir sonraki alana geçer) → barkodları art arda okutun; her kitap tabloya eklenir (yanlış eklenen satırdaki çarpı ile çıkarılır) → **Kitapları Ver** → onay penceresinde öğrenci, kitaplar ve iade tarihini kontrol edin → penceredeki **Kitapları Ver**. Bir öğrenciye tek işlemde en fazla 30 kitap verilir; kitaplardan biri bile verilemezse hiçbiri kaydedilmez. İade her kitap için ayrı ayrı yapılır. |
| İade süresini uzatma | **Kitapları Görüntüle → Ödünç Verilen Kitaplar** → aktif kaydın satırındaki takvim simgesi (*İade Süresini Uzat*) → 7 / 15 / 30 gün veya özel tarih, isteğe bağlı açıklama → **Süreyi Uzat**. Kayıt detayında ilk iade tarihi, uzatma sayısı ve uzatma geçmişi görünür. İade edilmiş kayıtlar uzatılamaz. |
| İade alma | **Kitap İşlemleri → Kitap Ödünç İşlemleri → Kitap İade Alma** → barkodu okut → öğrenci ve gecikme bilgisini kontrol et → **İade Al**. |
| Öğrencideki kitaplar | **Kitapları Görüntüle → Ödünç Verilen Kitaplar** → arama kutusuna okul numarasını yazın; o numarayla verilmiş bütün kitaplar listelenir. |
| Yanlış öğrenci bilgisi | **Kitapları Görüntüle → Ödünç Verilen Kitaplar** → kalem simgesi → bilgileri düzeltin. |
| MEB listesi | **Raporlar** → *Milli Eğitim Kitap Envanter Raporu* → **Excel Olarak İndir** (veya Ana Sayfa → *Excel Listesi İndir*). |
| Kitap arama | **Kitapları Görüntüle** → arama kutusu Türkçe karakterden ve büyük/küçük harften etkilenmez (`kucuk prens` = *Küçük Prens*), kelime parçası ve birden fazla kelimeyle arar. Tam barkod eşleşmesi en üstte gösterilir. Raf, durum, yazar ve kayıt tarihi aralığı filtreleri birlikte kullanılabilir; **Filtreleri Temizle** hepsini sıfırlar. |
| Envanter yazdırma | **Kitapları Görüntüle** → **Yazdır** (önizleme yeni sekmede açılır) veya **PDF İndir**: o anki filtreler uygulanır. **Raporlar → Yazdırılabilir Envanter**: Tüm Kitaplar, Raf Bazlı, Kütüphanede, Ödünç Verilen, Hasarlı, Kayıp ve MEB Envanter Listesi. A4 dikey/yatay; her sayfada tablo başlığı ve sayfa numarası; öğrenci bilgisi içermez. |
| Silinen kitabı geri alma | **Geri Dönüşüm Kutusu** (yalnızca yönetici) → kitabı (veya işaretleyip birden fazlasını) **Geri Yükle**. Raf ve fiziksel durum korunur; barkod başka bir aktif kitapta kullanılıyorsa geri yükleme yapılmaz. |
| Personel hesabı açma | **Personel Yönetimi** (yalnızca yönetici) → **Yeni Personel Hesabı** → kullanıcı adı, şifre ve yetki kutuları → **Hesap Oluştur**. Ayrıntılar için aşağıdaki *Personel hesapları ve yetkiler* bölümüne bakın. |
| İşlem kayıtları | **İşlem Geçmişi** (yalnızca yönetici) → işlem türü, kullanıcı, tarih aralığı veya kitap adı/barkod ile filtreleyin; **Detaylar** önceki/sonraki değerleri gösterir; **Excel'e Aktar**. Kayıtlar düzenlenemez ve silinemez. |
| Yıl sonu raporu | **Raporlar → Eğitim Öğretim Yılı Raporu** → yılı veya özel tarih aralığını seçin → **Yazdır** (MEB logolu A4), **PDF İndir** veya **Excel**. Rapor yalnızca o döneme ait kayıtlardan hesaplanır ve öğrenci kişisel bilgisi içermez. Yılın başlangıç/bitiş günü **Ayarlar → Eğitim Öğretim Yılı** bölümünden değiştirilir (varsayılan 1 Eylül – 30 Haziran). |
| Sistem kontrolü | **Ayarlar → Sistem Sağlık Kontrolü** (yalnızca yönetici) → **Tüm Sistemi Kontrol Et**. Sonuçlar Sağlıklı / Uyarı / Hata olarak gösterilir; sorun kartındaki **İlgili Ekrana Git** ile düzeltme ekranı açılır. Destek için **Tanılama Raporu Oluştur** (TXT veya JSON) kullanılır; raporda öğrenci bilgisi, parola veya oturum bilgisi bulunmaz. |
| Bildirim sesleri | **Ayarlar → Bildirim Sesleri**: aç/kapat, ses seviyesi (varsayılan 40), test düğmeleri. Kayıt, ödünç, iade ve geçerli sayım okutmasında başarı; bulunamayan/mükerrer barkod, ödünçteki kitap ve diğer hatalarda uyarı sesi çalar. Sesler bilgisayarda saklanır, internet gerekmez. |

Kurallar:
- Barkod okutmak tek başına kitap verme veya iade işlemi yapmaz; her zaman butonla onay gerekir.
- Öğrencideki bir kitap başka bir öğrenciye verilemez ve silinemez.
- Kitabı yalnızca yönetici silebilir. Silinen kitap **Geri Dönüşüm Kutusuna** taşınır (onay istenir): envanterde ve sayımlarda görünmez, ödünç verilemez; barkod, raf, durum ve geçmiş korunur. Kutudaki kitaplar otomatik olarak silinmez.
- Ödünçteki, hasarlı veya kayıp kitaplar silinemez.
- **Kalıcı Olarak Sil** yalnızca yöneticiye açıktır, ikinci bir onay ister ve ödünç, sayım veya durum geçmişi olan kitaplar için kullanılamaz.

### Personel hesapları ve yetkiler

Yönetici, kütüphanede görevli kişilere ayrı hesap açar ve yapabilecekleri işlemleri işaretler:

- **Kitap Ödünç Verme:** kitap verir, iade süresini uzatır.
- **Kitap İade Alma:** öğrenciden kitap iade alır.
- **Üye (Öğrenci) Bilgisi Düzenleme:** ödünç kaydındaki öğrenci bilgilerini ve iade tarihini düzeltir.
- **Kitap Ekleme** (ekstra yetki): Kitap Gir ekranını ve Excel ile toplu kitap eklemeyi kullanır.
- **Kitap Düzenleme** (ekstra yetki): kitap bilgilerini ve durumunu düzeltir, raf ve kitap sayımı işlemlerini yapar.

Yetkilerin hepsi başlangıçta kapalıdır. **Kitap silme personele verilemez:** Sil düğmesini ve Geri Dönüşüm Kutusunu yalnızca yönetici görür. Eski sürümde "Kitap Ekleme/Düzenleme" yetkisi verilmiş hesaplarda güncellemeden sonra iki ekstra yetki de açık gelir; gerekmiyorsa **Düzenle** ile kapatın.

Hiçbir yetki verilmeyen personel yalnızca kitapları ve rafları görür, öğrenci bilgilerini göremez. Raporlar, işlem geçmişi, yedekleme ve okul ayarları yalnızca yöneticiye açıktır. Personel kendi kullanıcı adını ve şifresini **Ayarlar → Hesabım** bölümünden değiştirir.

Yetkiler sonradan **Düzenle** ile değiştirilebilir ve hemen geçerli olur; personelin menüsü sayfayı yenilediğinde güncellenir. Şifresini unutan personele aynı pencereden yeni şifre verilir. Silinen hesabın yaptığı işlemler İşlem Geçmişi'nde kalır.

### Kategoriler ve türler

- **Kitap İşlemleri → Kategori Yönetimi** (yönetici veya Kitap Düzenleme yetkisi): *Yeni Kategori* ile kategori adını ve türlerini yazın. Birden fazla tür virgülle ayrılabilir (*Roman, Hikâye, Şiir*).
- Kategori ve tür, kitap eklerken ve düzenlerken seçilir; ikisi de isteğe bağlıdır. Önceden kayıtlı kitaplar "Kategori Belirtilmemiş" olarak görünür.
- *Kitapları Görüntüle* ekranında kategori ve türe göre süzülebilir veya aranabilir; yazdırma ve PDF aynı filtreyi kullanır.
- Kitaplarda kullanılan kategori veya tür silinemez, adı değiştirilebilir.

### Raf numarası

- **Kitap Gir** ekranında isteğe bağlı *Raf Numarası* alanı bulunur.
  - Harf ve rakam kullanılabilir (`1`, `A1`, `B-05`, `RAF-12`). Küçük harfler büyük harfe çevrilir.
  - Mevcut raflar öneri olarak listelenir.
  - **Son raf numarasını koru** işaretliyken aynı raftaki kitaplar art arda girilebilir.
- **Kitapları Görüntüle** ekranında:
  - raf numarasına göre arama, filtreleme ("Raf Belirtilmemiş" dahil) ve sıralama yapılabilir;
  - kitabın rafı düzenleme penceresinden değiştirilir;
  - birden fazla kitap işaretlenip **Seçilenlerin Rafını Güncelle** ile aynı rafa taşınabilir (onay istenir);
  - **Ayrıntılı Envanter (Raflı)** düğmesi mevcut filtrelerle raflı Excel listesi indirir.
- Raf numarası şu ekranlarda görünür: kitap detayı, Kitap Ödünç İşlemleri, Ödünç Verilen Kitaplar, kitap geçmişi ve Kitap Sayımı.
  - **Kitap İade Alma** bölümünde raf büyük olarak gösterilir: "Bu kitabın yerleştirileceği raf".
- **Raporlar → Ayrıntılı Kitap Envanter Raporu** raf ve durum bilgisini içerir. MEB raporunun biçimi değişmemiştir.

### Raf Yönetimi

- **Raf Yönetimi** sekmesi tüm rafları kart veya liste görünümünde gösterir: her raf için toplam, kütüphanede, ödünçte, hasarlı ve kayıp kitap sayısı. Arama kutusu ve sıralama seçenekleri vardır; "Raf Belirtilmemiş" kartı rafı girilmemiş kitapları listeler.
- **Yeni Raf** ile boş raf oluşturulur. Kitap Gir, kitap düzenleme ve Excel içe aktarmada yazılan yeni raf numaraları da otomatik olarak raf kaydına dönüşür.
- Raf adı değiştirildiğinde o raftaki bütün kitapların raf numarası da güncellenir (açık bir sayımda kullanılan raf yeniden adlandırılamaz). İçinde kitap bulunan raf silinemez.
- Raf detayında: kitap listesi, **Bu Rafa Kitap Ekle** (Kitap Gir ekranı raf numarası dolu olarak açılır), **Excel**, **Yazdır** ve seçilen kitapları **Başka Rafa Taşı** (onay istenir, İşlem Geçmişi'ne yazılır).

### Kitap durumları

| Durum | Anlamı | Nasıl değişir |
|---|---|---|
| Kütüphanede (yeşil) | Rafta, ödünç verilebilir | İade alınınca |
| Ödünç Verildi (mavi) | Öğrencide | Yalnızca Kitap Ödünç İşlemleri ile |
| Hasarlı (turuncu) | Onarım gerekiyor | Kitap detayından görevli değiştirir |
| Kayıp (kırmızı) | Bulunamıyor | Kitap detayından veya sayım sonucundan görevli değiştirir |

- Fiziksel durum (Sağlam / Hasarlı / Kayıp) ile ödünç durumu ayrı tutulur. Ödünçteki bir kitap hasarlı veya kayıp işaretlenirse ödünç kaydı kapanmaz; iade yine Kitap İade Alma bölümünden yapılır.
- Hasarlı veya kayıp kitaplar ödünç verilemez ve silinemez.
- Onarılan veya bulunan kitap, kitap detayından tekrar *Sağlam* yapılır.
- Her durum değişikliği not, kullanıcı ve tarih ile **durum geçmişine** yazılır.
- Ana Sayfa'da Hasarlı ve Kayıp kitap sayıları gösterilir; kartlara tıklayınca ilgili liste açılır.

### Kitap Sayımı

1. **Kitap Sayımı** sekmesinde sayım türünü seçin:
   - **Belirli Bir Rafı Say:** Yalnızca o rafa kayıtlı kitaplar beklenir.
   - **Tüm Kütüphaneyi Say:** Kayıtlı bütün kitaplar beklenir.
2. **Sayımı Başlat** ile başlangıç tarihi ve o anki kitap listesi kaydedilir.
3. Kitapları USB barkod okuyucuyla art arda okutun. Elle yazıp Enter'a basmak da olur.
   - Her okutmada kitap adı, yazar ve raf gösterilir; alan temizlenir ve yeni okutmaya hazır olur.
   - Aynı kitap ikinci kez sayılmaz. Sistemde olmayan barkod için uyarı verilir.
   - Başka rafa kayıtlı bir kitap okutulursa **Yanlış Rafta** uyarısı ve doğru raf gösterilir. Kitabın kayıtlı rafı otomatik değiştirilmez.
   - Tüm kütüphane sayımında "Şu an sayılan raf" alanına bulunduğunuz rafı yazarsanız yanlış raftaki kitaplar da tespit edilir.
4. Ekranda canlı olarak şunlar görünür: Beklenen, Sayılan, Henüz Sayılmayan, Ödünç, Hasarlı, Kayıp, Yanlış Rafta, tamamlanma yüzdesi.
5. **Duraklat** ile sayıma ara verilebilir. Okutulan kitaplar veritabanına anında kaydedilir; uygulama veya bilgisayar kapansa da sayım kaldığı yerden sürer.
6. **Sayımı Tamamla** ile sonuçlar şu gruplara ayrılır: Yerinde Bulunan, Bulunamayan, Yanlış Rafta Bulunan, Ödünç Verilmiş, Hasarlı, Önceden Kayıp Olarak İşaretlenmiş.
   - Ödünçteki kitaplar bulunamayan sayılmaz. Sayım sırasında yapılan ödünç ve iade işlemleri dikkate alınır.
   - Bulunamayan kitaplar **otomatik olarak kayıp yapılmaz**. Kitaplar tek tek veya seçilerek **Kayıp İşaretle** ile, onaydan sonra işaretlenir.
7. Sayım geçmişinde her sayımın tarihi, türü, rafı, toplam/sayılan/bulunamayan sayıları, durumu ve işlemi yapan kullanıcı görünür. Detay tekrar açılabilir ve **Excel** olarak indirilebilir.
- Aynı anda yalnızca bir sayım açık olabilir.

## 6. USB barkod okuyucu

Okuyucu ek sürücü gerektirmez; standart **USB HID klavye** modunda çalışmalıdır (çoğu okuyucu varsayılan olarak böyledir).

Uygulama şu ekranlarda okuyucuyla çalışır: Kitap Gir, Kitap Ödünç İşlemleri (verme ve iade), Kitapları Görüntüle, Kitap Sayımı.

- Okuyucu barkodu yazar ve sonunda **Enter** gönderir; uygulama Enter'ı algılayıp kitabı otomatik arar.
- Kitap Ödünç İşlemleri / Kitapları Görüntüle ekranlarında hiçbir alan seçili değilken okutulan barkod otomatik olarak barkod alanına yazılır.
- Kitap Ödünç Verme bölümünde yanlışlıkla öğrenci adı alanı seçiliyken okutma yapılırsa, hızlı okuyucu girişi algılanır ve barkod öğrenci alanından alınıp barkod alanına taşınır.
- Manuel giriş: barkodu klavyeyle yazıp Enter'a basın.

### Gerçek cihazla doğrulanması gerekenler (ilk gün kontrol listesi)

Testler fiziksel okuyucu olmadan klavye/Enter olayları üretilerek yapılmıştır. Kullanıma başlamadan önce okuyucuyla şunları deneyin:

1. Not Defteri'ni açıp bir barkod okutun: rakamların doğru yazıldığını ve satır sonunda **alt satıra geçtiğini** (Enter) görün. Geçmiyorsa okuyucunun kılavuzundaki "Enter/CR suffix" ayar barkodunu okutun.
2. Klavye dili Türkçe-Q iken harf içeren barkodların doğru yazıldığını kontrol edin. Yanlış karakter çıkıyorsa okuyucunun klavye dilini "Türkçe Q" olarak ayarlayın.
3. Kitap Gir ekranında okutma → "barkod kullanılabilir" mesajı → Enter ile kayıt.
4. Kitap Ödünç Verme bölümünde öğrenci adı alanı seçiliyken okutma → barkodun barkod alanına taşındığını kontrol edin. (Bu özellik okuyucunun karakterleri hızlı, 40 ms'den kısa aralıkla gönderdiğini varsayar; çok yavaş okuyucularda barkodu barkod alanına tıklayarak okutun.)
5. Kitap İade Alma bölümünde okutma → bilgi görünür, iade **butona basılmadan** gerçekleşmez.
6. Baştaki sıfırları olan bir barkodun (ör. `000123`) sıfırlarıyla kaydedildiğini kontrol edin.

## 7. Yerel ağdan erişim (isteğe bağlı)

Varsayılan olarak uygulamaya yalnızca kurulu olduğu bilgisayardan erişilir. Okuldaki başka bir bilgisayardan erişmek için:

1. `backend\.env` dosyasını Not Defteri ile açın, `HOST=127.0.0.1` satırını `HOST=0.0.0.0` yapın, kaydedin.
2. `scripts\durdur.bat` ile uygulamayı durdurup `start.bat` ile yeniden başlatın. Yerel ağ adresi ("Yerel ağdan erişim: http://192.168.x.x:3000") `data\sunucu.log` dosyasına yazılır.
3. Windows güvenlik duvarı sorarsa yalnızca **Özel ağlar** için izin verin.
4. Diğer bilgisayarda tarayıcıya bu adresi yazın.

Bağlantı yerel ağda HTTP üzerinden yapılır; bu ayarı yalnızca güvenilir okul ağında açın.

## 8. Yedekleme ve geri yükleme

- **Otomatik yedekleme** (*Ayarlar → Otomatik Yedekleme*): varsayılan olarak **15 günde bir**; 30 günde bir veya Kapalı seçilebilir.
  - Uygulama açıkken zamanı gelen veya bilgisayar kapalıyken kaçırılan yedek, açılıştan kısa süre sonra **bir kez** alınır; gereksiz yedek alınmaz ve aynı anda iki yedekleme çalışmaz.
  - Yedek, SQLite için güvenli yöntemle (`VACUUM INTO`) alınır, `Kutuphane-Yedek-YYYY-AA-GG-SSDD.zip` adıyla kaydedilir ve geri yüklenebilirliği doğrulanır.
  - Varsayılan konum `C:\ProgramData\KutuphaneUygulamasi\backups`. İsteğe bağlı alternatif konum (ör. USB bellek) girilebilir; konuma ulaşılamazsa yedek varsayılan konuma alınır ve uyarı gösterilir.
  - **Yedekleme Sıklığı** ile **Saklanacak Maksimum Otomatik Yedek Sayısı** birbirinden bağımsızdır. Belirlenen süre (15 veya 30 gün) dolduğunda yalnızca **bir** otomatik yedek alınır; saklama sınırı (varsayılan 12) kaç yedeğin tutulacağını belirler, yedekleme sıklığını değiştirmez.
  - Sınır aşıldığında (ör. 13. otomatik yedek alınıp doğrulandığında) yalnızca en eski otomatik yedek silinir. Yeni yedek doğrulanmadan hiçbir eski yedek silinmez. Elle alınan (manuel), güncelleme öncesi ve geri yükleme öncesi yedekler sınıra dahil değildir ve otomatik silinmez.
  - Ayarlar ekranında Mevcut Otomatik Yedek Sayısı, Son Başarılı Yedekleme, Bir Sonraki Yedekleme Tarihi ve Toplam Yedek Boyutu gösterilir.
  - Bilgisayarın saati geri alınmışsa yedekleme durmaz; bir yedek alınır ve takvim yeni saate göre devam eder.
  - Başarısız yedekleme son başarılı yedek tarihini değiştirmez; hata İşlem Geçmişi'ne yazılır ve uygulamada uyarı olarak gösterilir.
- **Ayarlar → Yedek Dosyaları**: yedek listesi, **Şimdi Yedek Al** (otomatik yedekleme kapalıyken de çalışır), her yedek için **İndir** ve **Geri Yükle**.
- **Ayarlar → Yedeği Geri Yükle**: bilgisayardaki bir yedek (`.zip` veya `.db`) seçilir. Dosyanın bütünlüğü ve sürüm uyumluluğu doğrulanır, onay istenir, mevcut veritabanının güvenlik yedeği `backups\geri_yukleme_oncesi_guvenlik_...db` olarak alınır, ardından geri yükleme yapılır ve yeniden giriş istenir. Herhangi bir adım başarısız olursa mevcut veritabanı korunur.
- Elle yedek: uygulamayı kapatıp `data\kutuphane.db` dosyasını kopyalayın.

### E-postaya yedekleme

- **Ayarlar → E-Postaya Yedek Gönder** (yalnızca yönetici). Gönderen adresi, sunucu ve şifreyi girip kaydedin, ardından **Şimdi Yedekle ve Maile Gönder**'e basın. Gmail için sunucu `smtp.gmail.com`, STARTTLS, 587; şifre olarak Google hesabından oluşturulan **uygulama şifresi** gerekir.
- Yedek önce bilgisayara kaydedilir; e-posta gönderilemese bile kaybolmaz. **Günlük** veya **Haftalık** seçilirse uygulama açıkken kendiliğinden gönderilir; otomatik gönderim bilgisayarda dosya biriktirmez.
- İletideki üye sayısı, ödünç kaydı bulunan farklı öğrenci numaralarının sayısıdır.
- Şifre, `data\sifreleme.anahtar` dosyasındaki anahtarla şifrelenir. Anahtar yedeklere girmez; yedek başka bir bilgisayara yüklenirse e-posta şifresi yeniden girilir.
- Yedek öğrenci bilgileri içerir. Yalnızca yetkili bir kişinin adresini kullanın.

### Uygulama güncellemesi

- Yönetici giriş yaptığında yeni sürüm arka planda denetlenir; varsa sürüm bilgisi penceresi açılır. **Ayarlar → Uygulama Güncellemesi → Güncellemeleri Kontrol Et** ile elle de denetlenir.
- **Şimdi Güncelle**: paket indirilip doğrulanır, veritabanı yedeklenir, kurulum başlar. Windows onay penceresinde **Evet**'i seçin. Sayfa yeni sürümle kendiliğinden yenilenir. Kayıtlar, ayarlar ve yedekler korunur.
- İşlem uygulamanın kurulu olduğu bilgisayardan yapılmalıdır. İnternet yoksa uygulama normal çalışmaya devam eder.

## 9. Sorun giderme

| Sorun | Çözüm |
|---|---|
| "Node.js bulunamadı" | Node.js LTS kurun, bilgisayarı yeniden başlatın, `install.bat`'ı tekrar çalıştırın. |
| "3000 portu kullanımda" / uygulama başlamıyor | `data\sunucu.log.hata` dosyasını inceleyin. Portu başka bir program kullanıyorsa `backend\.env` içindeki `PORT` değerini değiştirin. |
| Uygulamayı yeniden başlatmak | `scripts\durdur.bat`, ardından `start.bat`. |
| Şifre unutuldu | Uygulamayı kapatın. `data\kutuphane.db` dosyasını yedekleyin. Bir yedekten geri dönmek mümkün değilse destek alın (veritabanındaki `Users` tablosu silinirse ilk kurulum ekranı yeniden açılır; kitap ve ödünç kayıtları korunur). |
| 5 hatalı girişten sonra kilit | 15 dakika bekleyin veya uygulamayı yeniden başlatın. |
| Arayüz açılmıyor | `scripts\derle.bat` çalıştırın ve hata mesajını kontrol edin. |

## 10. Komut özeti

| Dosya | Görevi |
|---|---|
| `install.bat` | İlk kurulum (bağımlılıklar, veritabanı, derleme) |
| `start.bat` | Uygulamayı arka planda (pencere açmadan) başlatır, tarayıcıyı açar |
| `scripts\durdur.bat` | Arka planda çalışan uygulamayı durdurur |
| `scripts\derle.bat` | Yalnızca yeniden derleme (kod değişikliğinden sonra; önce uygulamayı durdurun) |
