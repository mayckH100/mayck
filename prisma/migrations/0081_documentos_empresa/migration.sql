-- v1.60.0: documentos da empresa com vencimento e aviso. Só aditiva.
CREATE TABLE "ErpDocumentoEmpresa" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "numero" TEXT NOT NULL DEFAULT '',
    "orgao" TEXT NOT NULL DEFAULT '',
    "emissao" TEXT,
    "vencimento" TEXT,
    "avisoDias" INTEGER NOT NULL DEFAULT 30,
    "observacao" TEXT NOT NULL DEFAULT '',
    "arquivo" TEXT,
    "arquivoNome" TEXT,
    "arquivoTipo" TEXT,
    "arquivoBytes" INTEGER,
    "ultimoAvisoFaixa" TEXT,
    "ultimoAvisoDia" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ErpDocumentoEmpresa_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ErpDocumentoEmpresa_orgId_idx" ON "ErpDocumentoEmpresa"("orgId");
