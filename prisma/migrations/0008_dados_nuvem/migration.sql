-- CreateTable
CREATE TABLE "DadosNuvem" (
    "userId" TEXT NOT NULL,
    "rev" INTEGER NOT NULL DEFAULT 1,
    "payload" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "deviceName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DadosNuvem_pkey" PRIMARY KEY ("userId")
);
