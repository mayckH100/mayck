-- AlterTable
ALTER TABLE "AlertSettings" ADD COLUMN "waPromptDismissedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "WaOptInToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaOptInToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WaOptInToken_code_key" ON "WaOptInToken"("code");

-- CreateIndex
CREATE INDEX "WaOptInToken_userId_idx" ON "WaOptInToken"("userId");
