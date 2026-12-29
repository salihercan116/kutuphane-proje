-- Sürüm 1.2: Gelişmiş arama, geri dönüşüm kutusu, işlem geçmişi, bildirim sesleri, otomatik yedekleme
-- Yalnızca yeni sütun ve index ekler; mevcut kayıtlar silinmez veya değiştirilmez.

-- ---- Kitaplar: geri dönüşüm kutusu bilgileri ve yazar arama anahtarı ----
ALTER TABLE "Books" ADD COLUMN "archivedAt" DATETIME;
ALTER TABLE "Books" ADD COLUMN "archivedById" INTEGER;
ALTER TABLE "Books" ADD COLUMN "archivedBy" TEXT;
ALTER TABLE "Books" ADD COLUMN "authorKey" TEXT NOT NULL DEFAULT '';

-- Önceki sürümde arşivlenmiş kitaplar geri dönüşüm kutusunda görünür (taşınma zamanı = son güncelleme)
UPDATE "Books" SET "archivedAt" = "updatedAt" WHERE "isArchived" = 1 AND "archivedAt" IS NULL;

-- Barkod artık yalnızca aktif kitaplar arasında benzersizdir (geri dönüşüm kutusundaki kitabın barkodu korunur)
DROP INDEX IF EXISTS "Books_barcode_key";
CREATE UNIQUE INDEX "Books_barcode_active_key" ON "Books"("barcode") WHERE "isArchived" = 0;
CREATE INDEX "Books_barcode_idx" ON "Books"("barcode");
CREATE INDEX "Books_isArchived_archivedAt_idx" ON "Books"("isArchived", "archivedAt");
CREATE INDEX "Books_authorKey_idx" ON "Books"("authorKey");

-- ---- Ayarlar: bildirim sesleri ve otomatik yedekleme ----
ALTER TABLE "Settings" ADD COLUMN "soundEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Settings" ADD COLUMN "soundVolume" INTEGER NOT NULL DEFAULT 40;
ALTER TABLE "Settings" ADD COLUMN "backupFrequencyDays" INTEGER NOT NULL DEFAULT 15;
ALTER TABLE "Settings" ADD COLUMN "backupLocation" TEXT;
ALTER TABLE "Settings" ADD COLUMN "backupKeepCount" INTEGER NOT NULL DEFAULT 12;
ALTER TABLE "Settings" ADD COLUMN "lastAutoBackupAt" DATETIME;
ALTER TABLE "Settings" ADD COLUMN "lastAutoBackupFile" TEXT;
ALTER TABLE "Settings" ADD COLUMN "lastBackupError" TEXT;
ALTER TABLE "Settings" ADD COLUMN "lastBackupErrorAt" DATETIME;

-- ---- İşlem geçmişi ----
ALTER TABLE "ActivityLogs" ADD COLUMN "username" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ActivityLogs" ADD COLUMN "bookId" INTEGER;
ALTER TABLE "ActivityLogs" ADD COLUMN "bookName" TEXT;
ALTER TABLE "ActivityLogs" ADD COLUMN "barcode" TEXT;
ALTER TABLE "ActivityLogs" ADD COLUMN "details" TEXT;
ALTER TABLE "ActivityLogs" ADD COLUMN "searchKey" TEXT NOT NULL DEFAULT '';

-- Mevcut kayıtlara işlemi yapan kullanıcının adı yazılır
UPDATE "ActivityLogs" SET "username" = COALESCE((SELECT "username" FROM "Users" WHERE "Users"."id" = "ActivityLogs"."userId"), '')
WHERE "userId" IS NOT NULL;

CREATE INDEX "ActivityLogs_username_idx" ON "ActivityLogs"("username");
CREATE INDEX "ActivityLogs_bookId_idx" ON "ActivityLogs"("bookId");
