-- Sürüm 1.3: Çoklu kitap verme, iade süresi uzatma, raf yönetimi, eğitim öğretim yılı raporları, sistem sağlık kontrolü
-- Yalnızca yeni tablo, sütun ve index ekler; mevcut kayıtlar silinmez veya değiştirilmez.

-- ---- Ödünç: iade süresi uzatma ----
-- İlk planlanan iade tarihi (süre uzatılınca korunur), uzatma sayısı ve son uzatma zamanı
ALTER TABLE "Loans" ADD COLUMN "originalDueDate" DATETIME;
ALTER TABLE "Loans" ADD COLUMN "extensionCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Loans" ADD COLUMN "lastExtendedAt" DATETIME;

-- Her uzatmanın eski ve yeni tarihi ayrı kayıt olarak saklanır
CREATE TABLE "LoanExtensions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "loanId" INTEGER NOT NULL,
    "previousDueDate" DATETIME NOT NULL,
    "newDueDate" DATETIME NOT NULL,
    "days" INTEGER,
    "note" TEXT,
    "userId" INTEGER,
    "username" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoanExtensions_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "Loans" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "LoanExtensions_loanId_createdAt_idx" ON "LoanExtensions"("loanId", "createdAt");

-- ---- Raf yönetimi ----
CREATE TABLE "Shelves" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "number" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "Shelves_number_key" ON "Shelves"("number");

-- Kitaplarda kullanılan mevcut raf numaraları için raf kayıtları oluşturulur (kitaplar değişmez)
INSERT INTO "Shelves" ("number", "createdAt", "updatedAt")
SELECT DISTINCT "shelfNumber", CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM "Books"
WHERE "shelfNumber" IS NOT NULL AND TRIM("shelfNumber") <> '';

-- ---- Ayarlar: eğitim öğretim yılı tarihleri (AA-GG) ve uygulama güncelleme bilgisi ----
ALTER TABLE "Settings" ADD COLUMN "schoolYearStart" TEXT NOT NULL DEFAULT '09-01';
ALTER TABLE "Settings" ADD COLUMN "schoolYearEnd" TEXT NOT NULL DEFAULT '06-30';
ALTER TABLE "Settings" ADD COLUMN "appVersion" TEXT;
ALTER TABLE "Settings" ADD COLUMN "appUpdatedAt" DATETIME;
