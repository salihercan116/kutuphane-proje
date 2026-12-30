-- Kategori kaldırılır, kitaplarda yalnızca Tür kalır.
-- 1) Kategorilere bağlı türler tek listede birleşir (aynı adlı türler bir kez yazılır).
-- 2) Kategori adları da tür olur; hiçbir ad kaybolmaz.
-- 3) Kitap: türü varsa o tür kalır, yalnızca kategorisi varsa kategorinin adını taşıyan tür verilir.
-- 4) Kitapların eski kategorisi İşlem Geçmişi'ne tek kayıt olarak yazılır.
CREATE TABLE "BookTypes" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "BookTypes_nameKey_key" ON "BookTypes"("nameKey");

INSERT INTO "BookTypes" ("name", "nameKey", "createdAt", "updatedAt")
SELECT t."name", t."nameKey", CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM "CategoryTypes" t
WHERE t."id" = (SELECT MIN(x."id") FROM "CategoryTypes" x WHERE x."nameKey" = t."nameKey")
ORDER BY t."id";

INSERT INTO "BookTypes" ("name", "nameKey", "createdAt", "updatedAt")
SELECT c."name", c."nameKey", CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM "Categories" c
WHERE c."nameKey" NOT IN (SELECT "nameKey" FROM "BookTypes")
ORDER BY c."id";

DROP INDEX "Books_categoryId_idx";
DROP INDEX "Books_typeId_idx";
ALTER TABLE "Books" RENAME COLUMN "typeId" TO "oldTypeId";
ALTER TABLE "Books" ADD COLUMN "typeId" INTEGER REFERENCES "BookTypes" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
UPDATE "Books" SET "typeId" = (
    SELECT n."id" FROM "BookTypes" n
    WHERE n."nameKey" = COALESCE(
        (SELECT t."nameKey" FROM "CategoryTypes" t WHERE t."id" = "Books"."oldTypeId"),
        (SELECT c."nameKey" FROM "Categories" c WHERE c."id" = "Books"."categoryId")
    )
)
WHERE "categoryId" IS NOT NULL OR "oldTypeId" IS NOT NULL;

INSERT INTO "ActivityLogs" ("username", "action", "description", "details", "createdAt")
SELECT '', 'TYPE_MERGE', COUNT(*) || ' kitabın kategori bilgisi Tür alanına taşındı.',
       json_group_array(json_object('field', m."book", 'before', m."before", 'after', m."after")),
       CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM (
    SELECT b."name" || ' (' || b."barcode" || ')' AS "book",
           c."name" || COALESCE(' → ' || t."name", '') AS "before",
           n."name" AS "after"
    FROM "Books" b
    JOIN "Categories" c ON c."id" = b."categoryId"
    LEFT JOIN "CategoryTypes" t ON t."id" = b."oldTypeId"
    JOIN "BookTypes" n ON n."id" = b."typeId"
    ORDER BY b."id"
) m
HAVING COUNT(*) > 0;

ALTER TABLE "Books" DROP COLUMN "oldTypeId";
ALTER TABLE "Books" DROP COLUMN "categoryId";
CREATE INDEX "Books_typeId_idx" ON "Books"("typeId");
DROP TABLE "CategoryTypes";
DROP TABLE "Categories";
