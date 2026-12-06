-- Activity 7: owner-managed accounts.
-- Optional phone number (format checked by the app: 0XXXXXXXXX or +233XXXXXXXXX).
ALTER TABLE "User" ADD COLUMN "phone" TEXT;

-- A reset raises this; older sessions end at their next re-check.
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- No more forced first-login password change for staff: the Owner sets their password.
ALTER TABLE "User" ALTER COLUMN "mustChangePassword" SET DEFAULT false;
UPDATE "User" SET "mustChangePassword" = false WHERE "role" <> 'OWNER' AND "mustChangePassword" = true;
