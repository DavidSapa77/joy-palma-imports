-- Import lead time (days): how far ahead restock suggestions look for a seasonal peak
-- (docs/DATABASE_MODEL.md §4.13, §7.1).
ALTER TABLE "Setting" ADD COLUMN "importLeadTimeDays" INTEGER NOT NULL DEFAULT 90;
ALTER TABLE "Setting" ADD CONSTRAINT setting_lead_time_range CHECK ("importLeadTimeDays" BETWEEN 7 AND 365);
