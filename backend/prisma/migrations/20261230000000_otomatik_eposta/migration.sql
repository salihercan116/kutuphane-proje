-- Otomatik e-posta yedeği: saat, sıradaki gönderim ve otomatik gönderimin kendi son durumu.
-- Önceki sürümde açılmış otomatik gönderim kapanmaz; sıradaki zamanı uygulama açılınca hesaplanır.
ALTER TABLE "MailSettings" ADD COLUMN "autoTime" TEXT NOT NULL DEFAULT '18:00';
ALTER TABLE "MailSettings" ADD COLUMN "nextAutoAt" DATETIME;
ALTER TABLE "MailSettings" ADD COLUMN "lastAutoSentAt" DATETIME;
ALTER TABLE "MailSettings" ADD COLUMN "autoError" TEXT;
