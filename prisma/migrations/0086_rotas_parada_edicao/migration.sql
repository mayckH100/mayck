-- v1.63.1: MCK ROTAS — editar parada com a rota em andamento: cidade, UF, CEP e observação na parada. Só aditiva (ADD COLUMN, sem DROP).
-- AlterTable
ALTER TABLE "FrotaParada" ADD COLUMN     "cep" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "cidade" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "observacao" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "uf" TEXT NOT NULL DEFAULT '';
