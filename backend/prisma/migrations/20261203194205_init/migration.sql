-- CreateTable
CREATE TABLE "Books" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "barcode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "searchKey" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Loans" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "bookId" INTEGER NOT NULL,
    "studentFirstName" TEXT NOT NULL,
    "studentLastName" TEXT NOT NULL,
    "studentSchoolNumber" TEXT NOT NULL,
    "studentSearchKey" TEXT NOT NULL DEFAULT '',
    "loanDate" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" DATETIME NOT NULL,
    "returnDate" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Loans_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "Books" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Users" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'ADMIN',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" INTEGER NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Settings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "schoolName" TEXT NOT NULL DEFAULT '',
    "schoolLogo" TEXT,
    "libraryName" TEXT NOT NULL DEFAULT 'Okul Kütüphanesi',
    "defaultLoanDays" INTEGER NOT NULL DEFAULT 15,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ActivityLogs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER,
    "action" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActivityLogs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "Users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Books_barcode_key" ON "Books"("barcode");

-- CreateIndex
CREATE INDEX "Books_isArchived_status_idx" ON "Books"("isArchived", "status");

-- CreateIndex
CREATE INDEX "Books_searchKey_idx" ON "Books"("searchKey");

-- CreateIndex
CREATE INDEX "Books_createdAt_idx" ON "Books"("createdAt");

-- CreateIndex
CREATE INDEX "Loans_bookId_idx" ON "Loans"("bookId");

-- CreateIndex
CREATE INDEX "Loans_status_dueDate_idx" ON "Loans"("status", "dueDate");

-- CreateIndex
CREATE INDEX "Loans_studentSchoolNumber_idx" ON "Loans"("studentSchoolNumber");

-- CreateIndex
CREATE INDEX "Loans_studentSearchKey_idx" ON "Loans"("studentSearchKey");

-- CreateIndex
CREATE INDEX "Loans_loanDate_idx" ON "Loans"("loanDate");

-- CreateIndex
CREATE INDEX "Loans_returnDate_idx" ON "Loans"("returnDate");

-- CreateIndex
CREATE UNIQUE INDEX "Users_username_key" ON "Users"("username");

-- CreateIndex
CREATE INDEX "Sessions_userId_idx" ON "Sessions"("userId");

-- CreateIndex
CREATE INDEX "Sessions_expiresAt_idx" ON "Sessions"("expiresAt");

-- CreateIndex
CREATE INDEX "ActivityLogs_createdAt_idx" ON "ActivityLogs"("createdAt");

-- CreateIndex
CREATE INDEX "ActivityLogs_action_idx" ON "ActivityLogs"("action");

-- Ayni kitap icin ayni anda yalnizca bir aktif odunc kaydi (veritabani seviyesinde koruma)
CREATE UNIQUE INDEX "Loans_active_book_key" ON "Loans"("bookId") WHERE "status" = 'ACTIVE';

