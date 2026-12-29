-- "Kitap Ekleme/Düzenleme" yetkisi iki ayrı ekstra yetkiye bölünür.
-- Yöneticinin daha önce bu yetkiyi açıkça verdiği hesaplarda ikisi de açık kalır; diğer hesaplarda kapalıdır.
-- Kitap silme yetki olarak tanımlanmaz: yalnızca yönetici (role = 'ADMIN') yapabilir.
ALTER TABLE "Users" RENAME COLUMN "kitap_yonetimi" TO "kitap_ekleme";
ALTER TABLE "Users" ADD COLUMN "kitap_duzenleme" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Users" SET "kitap_duzenleme" = "kitap_ekleme";
