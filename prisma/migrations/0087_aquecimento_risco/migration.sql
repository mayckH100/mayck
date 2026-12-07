-- v1.64.1: aquecimento do número — opção "Aquecer mesmo em Risco (assumo o risco)". Só aditiva (ADD COLUMN, sem DROP).
-- AlterTable
ALTER TABLE "WarmupConfig" ADD COLUMN     "riskAccepted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "riskAcceptedAt" TIMESTAMP(3),
ADD COLUMN     "riskAcceptedBy" TEXT;
