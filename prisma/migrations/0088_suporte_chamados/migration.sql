-- v1.65.0: Suporte — chamados das empresas com chat e relatório de atendimento; canal WhatsApp e e-mails extras do suporte no Master. Só aditiva (ADD COLUMN, CREATE TABLE/INDEX, sem DROP).
-- AlterTable
ALTER TABLE "PlatformSettings" ADD COLUMN     "suporteChannelId" TEXT,
ADD COLUMN     "suporteEmailsExtras" TEXT NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "SuporteChamado" (
    "id" TEXT NOT NULL,
    "protocolo" INTEGER NOT NULL,
    "orgId" TEXT NOT NULL,
    "abertoPorUserId" TEXT,
    "solicitanteNome" TEXT NOT NULL,
    "solicitanteWhatsapp" TEXT NOT NULL DEFAULT '',
    "solicitanteEmail" TEXT NOT NULL DEFAULT '',
    "motivo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ABERTO',
    "abertoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "primeiraRespostaEm" TIMESTAMP(3),
    "concluidoEm" TIMESTAMP(3),
    "concluidoPorUserId" TEXT,
    "slaMinutos" INTEGER,
    "descricaoIncidente" TEXT NOT NULL DEFAULT '',
    "diagnostico" TEXT NOT NULL DEFAULT '',
    "acoesCorretivas" TEXT NOT NULL DEFAULT '[]',
    "relatorio" TEXT,
    "envioChat" TEXT,
    "envioWhatsapp" TEXT,
    "envioEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuporteChamado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuporteMensagem" (
    "id" TEXT NOT NULL,
    "chamadoId" TEXT NOT NULL,
    "autor" TEXT NOT NULL,
    "userId" TEXT,
    "autorNome" TEXT NOT NULL DEFAULT '',
    "texto" TEXT NOT NULL,
    "relatorio" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuporteMensagem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SuporteChamado_protocolo_key" ON "SuporteChamado"("protocolo");

-- CreateIndex
CREATE INDEX "SuporteChamado_orgId_abertoEm_idx" ON "SuporteChamado"("orgId", "abertoEm");

-- CreateIndex
CREATE INDEX "SuporteChamado_status_abertoEm_idx" ON "SuporteChamado"("status", "abertoEm");

-- CreateIndex
CREATE INDEX "SuporteMensagem_chamadoId_createdAt_idx" ON "SuporteMensagem"("chamadoId", "createdAt");

-- AddForeignKey
ALTER TABLE "SuporteChamado" ADD CONSTRAINT "SuporteChamado_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuporteMensagem" ADD CONSTRAINT "SuporteMensagem_chamadoId_fkey" FOREIGN KEY ("chamadoId") REFERENCES "SuporteChamado"("id") ON DELETE CASCADE ON UPDATE CASCADE;

