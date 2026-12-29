/**
 * ARAYÜZ ÖLÇEĞİ — bütün yazı, simge ve kutu boyutları bu tek sayıdan hesaplanır.
 * 1 = özgün boyut, 1.15 = %15 büyük. Önerilen aralık: 1.15 – 1.25.
 * Değiştirdikten sonra arayüzü yeniden derleyin (scripts\derle.bat).
 */
export const OLCEK = 1.15;

/**
 * Sayıdan türeyen oranlar (normalde değiştirilmez):
 *   yazi     : yazılar ve simgeler
 *   bosluk   : düğme/alan yükseklikleri, iç ve dış boşluklar (yazıdan biraz az büyür)
 *   genislik : pencere, sol menü ve sabit genişlikli alanlar
 * Yazdırılan A4 belgeler bu ölçekten etkilenmez.
 */
export const ORANLAR = { yazi: OLCEK, bosluk: 1 + (OLCEK - 1) * 0.7, genislik: OLCEK };

/** Sol menünün sürekli açık durduğu en küçük ekran genişliği; daha dar ekranda menü düğmesiyle açılır */
export const MENU_EKRANI = Math.round(890 * OLCEK);
