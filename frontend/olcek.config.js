/**
 * ARAYÜZ ÖLÇEĞİ — bütün yazı, simge ve kutu boyutları buradan ayarlanır (tek merkez).
 * 1 = 1.6 sürümündeki boyut. Değiştirdikten sonra arayüzü yeniden derleyin (scripts\derle.bat).
 *
 *   yazi     : yazılar ve simgeler
 *   bosluk   : düğme/alan yükseklikleri, iç ve dış boşluklar
 *   genislik : pencere, sol menü ve sabit genişlikli alanlar
 *
 * Bir listeye sığmayan tablo kendiliğinden kart görünümüne geçer (bkz. components/TableWrap.tsx).
 * Yazdırılan A4 belgeler bu ölçekten etkilenmez.
 */
export const OLCEK = { yazi: 2, bosluk: 1.4, genislik: 1.7 };

/** Telefon gibi dar ekranlar (KUCUK_EKRAN pikselden dar): 2 kat yazı satıra sığmadığı için daha az büyütülür */
export const OLCEK_KUCUK = { yazi: 1.35, bosluk: 1.1, genislik: 1.2 };
export const KUCUK_EKRAN = 700;

/** Sol menünün sürekli açık durduğu en küçük ekran genişliği; daha dar ekranda menü düğmesiyle açılır */
export const MENU_EKRANI = 1360;
