-- Personel hesapları ve izinleri
-- Yalnızca yeni sütun ekler; mevcut kullanıcılar ve kayıtlar değişmez.
-- Mevcut yönetici (role = 'ADMIN') bu sütunlara bakılmadan tüm yetkilere sahiptir.
ALTER TABLE "Users" ADD COLUMN "kitap_verme" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Users" ADD COLUMN "kitap_alma" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Users" ADD COLUMN "kitap_yonetimi" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Users" ADD COLUMN "uye_yonetimi" BOOLEAN NOT NULL DEFAULT false;
