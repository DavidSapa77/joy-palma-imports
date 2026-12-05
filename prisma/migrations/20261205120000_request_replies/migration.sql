-- Requests with replies (client decision, Dec 2026).
-- Statuses in plain words. Renaming the enum values keeps every row's status:
-- OPEN → PENDING, FULFILLED → IN_STOCK, DISMISSED → NOT_AVAILABLE.
ALTER TYPE "RequestStatus" RENAME VALUE 'OPEN' TO 'PENDING';
ALTER TYPE "RequestStatus" RENAME VALUE 'FULFILLED' TO 'IN_STOCK';
ALTER TYPE "RequestStatus" RENAME VALUE 'DISMISSED' TO 'NOT_AVAILABLE';
ALTER TYPE "RequestStatus" ADD VALUE 'REVIEWING' BEFORE 'IN_STOCK';
ALTER TYPE "RequestStatus" ADD VALUE 'COMING_SOON' BEFORE 'IN_STOCK';

ALTER TABLE "CustomerRequest" ALTER COLUMN "status" SET DEFAULT 'PENDING';

-- Seen / reply tracking.
ALTER TABLE "CustomerRequest" ADD COLUMN "seenAt" TIMESTAMP(3),
ADD COLUMN "expectedDate" DATE,
ADD COLUMN "lastReplyAt" TIMESTAMP(3),
ADD COLUMN "replyReadAt" TIMESTAMP(3);

-- Requests logged before this change count as seen (no flood of old alerts).
UPDATE "CustomerRequest" SET "seenAt" = "requestedAt" WHERE "seenAt" IS NULL;

CREATE TABLE "RequestReply" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL,
    "message" TEXT NOT NULL,
    "expectedDate" DATE,
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestReply_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RequestReply_requestId_createdAt_idx" ON "RequestReply"("requestId", "createdAt");
CREATE INDEX "CustomerRequest_seenAt_idx" ON "CustomerRequest"("seenAt");
CREATE INDEX "CustomerRequest_loggedById_lastReplyAt_idx" ON "CustomerRequest"("loggedById", "lastReplyAt");

ALTER TABLE "RequestReply" ADD CONSTRAINT "RequestReply_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CustomerRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RequestReply" ADD CONSTRAINT "RequestReply_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
