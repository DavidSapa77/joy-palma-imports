-- Activity 7b: the Owner can view staff passwords.
-- Encrypted copy (AES-256-GCM; the key is only in the environment). Sign-in still uses passwordHash.
ALTER TABLE "User" ADD COLUMN "passwordVault" TEXT;

-- An Owner's password is never stored this way.
ALTER TABLE "User" ADD CONSTRAINT "user_owner_no_password_vault"
  CHECK ("role" <> 'OWNER' OR "passwordVault" IS NULL);

-- Audit action for "Viewed the password of <name>".
ALTER TYPE "AuditAction" ADD VALUE 'PASSWORD_VIEW';
