-- v1.62.0: MCK ROTAS (veículos, motoristas com salário, locais, rotas e paradas). Só aditiva.
-- CreateTable
CREATE TABLE "FrotaVeiculo" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "placa" TEXT NOT NULL,
    "marca" TEXT NOT NULL DEFAULT '',
    "modelo" TEXT NOT NULL DEFAULT '',
    "ano" INTEGER,
    "tipo" TEXT NOT NULL DEFAULT 'CARRO',
    "capacidade" TEXT NOT NULL DEFAULT '',
    "combustivel" TEXT NOT NULL DEFAULT 'FLEX',
    "hodometro" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ATIVO',
    "licenciamentoVence" TEXT,
    "seguroVence" TEXT,
    "observacao" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FrotaVeiculo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FrotaMotorista" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "telefone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "cnhNumero" TEXT NOT NULL DEFAULT '',
    "cnhCategoria" TEXT NOT NULL DEFAULT '',
    "cnhVence" TEXT,
    "userId" TEXT,
    "veiculoId" TEXT,
    "salarioCents" INTEGER,
    "dependentes" INTEGER NOT NULL DEFAULT 0,
    "outrosDescontosCents" INTEGER NOT NULL DEFAULT 0,
    "pagamentoDia" INTEGER,
    "adiantamentoDia" INTEGER,
    "adiantamentoPct" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ATIVO',
    "observacao" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FrotaMotorista_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FrotaLocal" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "papel" TEXT NOT NULL DEFAULT 'AMBOS',
    "cnpj" TEXT NOT NULL DEFAULT '',
    "endereco" TEXT NOT NULL DEFAULT '',
    "cidade" TEXT NOT NULL DEFAULT '',
    "uf" TEXT NOT NULL DEFAULT '',
    "cep" TEXT NOT NULL DEFAULT '',
    "contato" TEXT NOT NULL DEFAULT '',
    "telefone" TEXT NOT NULL DEFAULT '',
    "instrucoes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FrotaLocal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FrotaRota" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "data" TEXT NOT NULL,
    "horaPrevista" TEXT NOT NULL DEFAULT '',
    "veiculoId" TEXT,
    "motoristaId" TEXT,
    "contratante" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PLANEJADA',
    "kmPrevisto" INTEGER,
    "kmLimite" INTEGER,
    "hodometroInicial" INTEGER,
    "hodometroFinal" INTEGER,
    "freteCents" INTEGER NOT NULL DEFAULT 0,
    "inicioEm" TIMESTAMP(3),
    "fimEm" TIMESTAMP(3),
    "observacao" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FrotaRota_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FrotaParada" (
    "id" TEXT NOT NULL,
    "rotaId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "localId" TEXT,
    "nome" TEXT NOT NULL DEFAULT '',
    "endereco" TEXT NOT NULL DEFAULT '',
    "quantidade" INTEGER,
    "unidade" TEXT NOT NULL DEFAULT '',
    "notaFiscal" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "quantidadeFeita" INTEGER,
    "recebedor" TEXT NOT NULL DEFAULT '',
    "ocorrencia" TEXT NOT NULL DEFAULT '',
    "feitaEm" TIMESTAMP(3),
    "hodometro" INTEGER,

    CONSTRAINT "FrotaParada_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FrotaVeiculo_orgId_idx" ON "FrotaVeiculo"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "FrotaVeiculo_orgId_placa_key" ON "FrotaVeiculo"("orgId", "placa");

-- CreateIndex
CREATE INDEX "FrotaMotorista_orgId_idx" ON "FrotaMotorista"("orgId");

-- CreateIndex
CREATE INDEX "FrotaLocal_orgId_idx" ON "FrotaLocal"("orgId");

-- CreateIndex
CREATE INDEX "FrotaRota_orgId_data_idx" ON "FrotaRota"("orgId", "data");

-- CreateIndex
CREATE UNIQUE INDEX "FrotaRota_orgId_numero_key" ON "FrotaRota"("orgId", "numero");

-- CreateIndex
CREATE INDEX "FrotaParada_rotaId_idx" ON "FrotaParada"("rotaId");

-- AddForeignKey
ALTER TABLE "FrotaParada" ADD CONSTRAINT "FrotaParada_rotaId_fkey" FOREIGN KEY ("rotaId") REFERENCES "FrotaRota"("id") ON DELETE CASCADE ON UPDATE CASCADE;

