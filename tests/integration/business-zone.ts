import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll } from "vitest";

import { midDayTimeZone } from "../support/business-clock";

/**
 * For integration tests that use the real clock and "today" / "this month"
 * (tests/support/business-clock.ts): this file's business time zone, one where
 * it's around midday now, so no business midnight falls inside the run.
 * Chosen once when the test file loads.
 */
export const TEST_TIME_ZONE = midDayTimeZone();

/**
 * Puts TEST_TIME_ZONE in the Settings row for this test file, so server
 * actions (which read the zone with getSettings()) agree with the test's own
 * "today"; puts the previous row back afterwards. Call at the top level of a
 * test file, with the file's getTestDatabaseUrl().
 */
export function pinTestTimeZone(testUrl: string): void {
  const prisma = new PrismaClient({ datasourceUrl: testUrl });
  let previous: string | null = null;
  let existed = false;

  beforeAll(async () => {
    const row = await prisma.setting.findUnique({ where: { id: 1 }, select: { timeZone: true } });
    existed = row !== null;
    previous = row?.timeZone ?? null;
    await prisma.setting.upsert({
      where: { id: 1 },
      create: { id: 1, timeZone: TEST_TIME_ZONE },
      update: { timeZone: TEST_TIME_ZONE },
    });
  });

  afterAll(async () => {
    if (existed && previous) {
      await prisma.setting.update({ where: { id: 1 }, data: { timeZone: previous } });
    } else {
      await prisma.setting.deleteMany({ where: { id: 1 } });
    }
    await prisma.$disconnect();
  });
}
