-- Eğitim-öğretim yılı raporlarının arşivi: her yıl için tek kayıt. "report" raporun o günkü hâlidir (JSON);
-- görüntüleme, PDF, Excel ve yazdırma tamamlanan yıllarda bu kayıttan üretilir.
CREATE TABLE "yillik_raporlar" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "startYear" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "totalBooks" INTEGER NOT NULL,
    "totalMembers" INTEGER NOT NULL,
    "loanCount" INTEGER NOT NULL,
    "returnCount" INTEGER NOT NULL,
    "report" TEXT NOT NULL,
    "savedAt" DATETIME NOT NULL,
    "eposta_gonderildi" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "yillik_raporlar_startYear_key" ON "yillik_raporlar"("startYear");
