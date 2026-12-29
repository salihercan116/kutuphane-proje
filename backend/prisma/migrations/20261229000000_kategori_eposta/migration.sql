-- Kitap kategorileri ve her kategorinin türleri (ör. Edebiyat → Roman, Hikâye, Şiir).
-- Mevcut kitaplar değişmez: kategori ve tür alanları boş (NULL = belirtilmemiş) olarak eklenir.
CREATE TABLE "Categories" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "Categories_nameKey_key" ON "Categories"("nameKey");

CREATE TABLE "CategoryTypes" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "categoryId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    CONSTRAINT "CategoryTypes_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Categories" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CategoryTypes_categoryId_nameKey_key" ON "CategoryTypes"("categoryId", "nameKey");

ALTER TABLE "Books" ADD COLUMN "categoryId" INTEGER REFERENCES "Categories" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Books" ADD COLUMN "typeId" INTEGER REFERENCES "CategoryTypes" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Books_categoryId_idx" ON "Books"("categoryId");
CREATE INDEX "Books_typeId_idx" ON "Books"("typeId");

-- E-postaya yedekleme ayarları. Genel ayarlardan ayrı tablodadır: Settings bütün kullanıcılara okunur, bu tablo yalnızca yöneticiye.
CREATE TABLE "MailSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY DEFAULT 1,
    "host" TEXT NOT NULL DEFAULT '',
    "port" INTEGER NOT NULL DEFAULT 587,
    "security" TEXT NOT NULL DEFAULT 'starttls',
    "username" TEXT NOT NULL DEFAULT '',
    "passwordEnc" TEXT,
    "fromAddress" TEXT NOT NULL DEFAULT '',
    "toAddress" TEXT NOT NULL DEFAULT '',
    "frequencyDays" INTEGER NOT NULL DEFAULT 0,
    "lastSentAt" DATETIME,
    "lastError" TEXT,
    "lastErrorAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);
