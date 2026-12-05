-- Currency fixed to Ghana cedi (client decision, Dec 2026): put any other stored
-- value right, then make the database refuse anything but GHS / ₵.
UPDATE "Setting" SET "currencyCode" = 'GHS', "currencySymbol" = '₵'
WHERE "currencyCode" <> 'GHS' OR "currencySymbol" <> '₵';

ALTER TABLE "Setting" ADD CONSTRAINT setting_currency_ghs
  CHECK ("currencyCode" = 'GHS' AND "currencySymbol" = '₵');
