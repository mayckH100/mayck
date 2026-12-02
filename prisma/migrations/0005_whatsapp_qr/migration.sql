-- CreateTable
CREATE TABLE "WaSession" (
    "id" TEXT NOT NULL DEFAULT 'principal',
    "status" TEXT NOT NULL DEFAULT 'NOT_CONNECTED',
    "phone" TEXT,
    "connectedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "useForAlerts" BOOLEAN NOT NULL DEFAULT true,
    "maxPerHour" INTEGER NOT NULL DEFAULT 60,
    "leaseOwner" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaAuthState" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "dataEnc" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaOptOut" (
    "phone" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaOptOut_pkey" PRIMARY KEY ("phone")
);

-- CreateIndex
CREATE INDEX "WaAuthState_sessionId_idx" ON "WaAuthState"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "WaAuthState_sessionId_type_keyId_key" ON "WaAuthState"("sessionId", "type", "keyId");

