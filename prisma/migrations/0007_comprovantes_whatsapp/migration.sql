-- CreateTable
CREATE TABLE "ComprovanteLancamento" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'aguardando_confirmacao',
    "source" TEXT NOT NULL DEFAULT 'whatsapp',
    "phone" TEXT NOT NULL,
    "valorCents" INTEGER,
    "data" TEXT,
    "estabelecimento" TEXT,
    "descricao" TEXT,
    "categoria" TEXT,
    "pagamento" TEXT,
    "confidenceJson" TEXT NOT NULL DEFAULT '{}',
    "imageHash" TEXT NOT NULL,
    "semanticKey" TEXT,
    "imageData" BYTEA,
    "imageMime" TEXT,
    "expiresAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "importedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComprovanteLancamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ComprovanteLancamento_userId_status_idx" ON "ComprovanteLancamento"("userId", "status");

-- CreateIndex
CREATE INDEX "ComprovanteLancamento_userId_imageHash_idx" ON "ComprovanteLancamento"("userId", "imageHash");

-- CreateIndex
CREATE INDEX "ComprovanteLancamento_userId_semanticKey_idx" ON "ComprovanteLancamento"("userId", "semanticKey");
