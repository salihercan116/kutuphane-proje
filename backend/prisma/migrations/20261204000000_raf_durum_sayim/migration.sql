-- Raf numarası, kitap fiziksel durumu ve kitap sayımı
-- NOT: Books tablosu yeniden oluşturulmaz; yalnızca sütun eklenir (mevcut kayıtlar ve ödünç ilişkileri korunur).

-- AlterTable
ALTER TABLE "Books" ADD COLUMN "shelfNumber" TEXT;
ALTER TABLE "Books" ADD COLUMN "condition" TEXT NOT NULL DEFAULT 'GOOD';

-- CreateIndex
CREATE INDEX "Books_shelfNumber_idx" ON "Books"("shelfNumber");
CREATE INDEX "Books_condition_idx" ON "Books"("condition");

-- CreateTable
CREATE TABLE "BookConditionLogs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "bookId" INTEGER NOT NULL,
    "fromCondition" TEXT NOT NULL,
    "toCondition" TEXT NOT NULL,
    "note" TEXT,
    "userId" INTEGER,
    "username" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BookConditionLogs_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "Books" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "InventoryCounts" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "scope" TEXT NOT NULL,
    "shelfNumber" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pausedAt" DATETIME,
    "completedAt" DATETIME,
    "userId" INTEGER,
    "username" TEXT NOT NULL DEFAULT '',
    "completedBy" TEXT,
    "expectedCount" INTEGER NOT NULL DEFAULT 0,
    "foundCount" INTEGER NOT NULL DEFAULT 0,
    "missingCount" INTEGER NOT NULL DEFAULT 0,
    "misplacedCount" INTEGER NOT NULL DEFAULT 0,
    "loanedCount" INTEGER NOT NULL DEFAULT 0,
    "damagedCount" INTEGER NOT NULL DEFAULT 0,
    "lostCount" INTEGER NOT NULL DEFAULT 0
);

-- CreateTable
CREATE TABLE "InventoryItems" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "countId" INTEGER NOT NULL,
    "bookId" INTEGER,
    "name" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "barcode" TEXT NOT NULL,
    "expectedShelf" TEXT,
    "inScope" BOOLEAN NOT NULL DEFAULT true,
    "conditionAtStart" TEXT NOT NULL DEFAULT 'GOOD',
    "loanedAtStart" BOOLEAN NOT NULL DEFAULT false,
    "scannedAt" DATETIME,
    "scannedShelf" TEXT,
    "misplaced" BOOLEAN NOT NULL DEFAULT false,
    "result" TEXT,
    "markedLostAt" DATETIME,
    CONSTRAINT "InventoryItems_countId_fkey" FOREIGN KEY ("countId") REFERENCES "InventoryCounts" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "BookConditionLogs_bookId_createdAt_idx" ON "BookConditionLogs"("bookId", "createdAt");
CREATE INDEX "InventoryCounts_status_idx" ON "InventoryCounts"("status");
CREATE INDEX "InventoryCounts_startedAt_idx" ON "InventoryCounts"("startedAt");
CREATE INDEX "InventoryItems_countId_scannedAt_idx" ON "InventoryItems"("countId", "scannedAt");
CREATE UNIQUE INDEX "InventoryItems_countId_bookId_key" ON "InventoryItems"("countId", "bookId");
