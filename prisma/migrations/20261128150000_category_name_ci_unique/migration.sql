-- Category names are unique case-insensitively ("Rice Cookers" = "rice cookers").
-- Prisma's schema language can't express an index on lower(name), so it lives in raw SQL.
CREATE UNIQUE INDEX "Category_name_lower_key" ON "Category" (lower("name"));
