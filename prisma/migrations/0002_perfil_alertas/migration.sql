-- AlterTable
ALTER TABLE "User" ADD COLUMN     "avatarData" BYTEA,
ADD COLUMN     "avatarMime" TEXT,
ADD COLUMN     "avatarUpdatedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AlertSettings" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channelEmail" BOOLEAN NOT NULL DEFAULT true,
    "channelWhatsapp" BOOLEAN NOT NULL DEFAULT false,
    "alertDue" BOOLEAN NOT NULL DEFAULT true,
    "dueDaysBefore" INTEGER NOT NULL DEFAULT 3,
    "dueOnDay" BOOLEAN NOT NULL DEFAULT true,
    "alertNewBill" BOOLEAN NOT NULL DEFAULT true,
    "alertLimit" BOOLEAN NOT NULL DEFAULT true,
    "monthlyLimitCents" INTEGER,
    "categoryLimitsJson" TEXT NOT NULL DEFAULT '{}',
    "syncConsentAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "spentMonth" TEXT,
    "spentCents" INTEGER NOT NULL DEFAULT 0,
    "spentByCategoryJson" TEXT NOT NULL DEFAULT '{}',
    "waPhone" TEXT,
    "waVerifiedAt" TIMESTAMP(3),
    "waOptInAt" TIMESTAMP(3),
    "waPendingPhone" TEXT,
    "waCodeHash" TEXT,
    "waCodeExpiresAt" TIMESTAMP(3),
    "waAttempts" INTEGER NOT NULL DEFAULT 0,
    "waLastSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AlertSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncedBill" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "localId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "hasBoleto" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT,
    "createdLocalAt" TIMESTAMP(3) NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncedBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncedInstallment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "localId" TEXT NOT NULL,
    "billLocalId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "dueDate" TEXT NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT,

    CONSTRAINT "SyncedInstallment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ENVIANDO',
    "channels" TEXT NOT NULL DEFAULT '',
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlertLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AlertSettings_userId_key" ON "AlertSettings"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "SyncedBill_userId_localId_key" ON "SyncedBill"("userId", "localId");

-- CreateIndex
CREATE INDEX "SyncedInstallment_dueDate_paid_idx" ON "SyncedInstallment"("dueDate", "paid");

-- CreateIndex
CREATE UNIQUE INDEX "SyncedInstallment_userId_localId_key" ON "SyncedInstallment"("userId", "localId");

-- CreateIndex
CREATE INDEX "AlertLog_userId_createdAt_idx" ON "AlertLog"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AlertLog_userId_type_refId_day_key" ON "AlertLog"("userId", "type", "refId", "day");

-- AddForeignKey
ALTER TABLE "AlertSettings" ADD CONSTRAINT "AlertSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

