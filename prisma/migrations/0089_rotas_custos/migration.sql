-- v1.66.0: MCK ROTAS — custos por rota (combustível, pedágio, outros) para o lucro (frete − custos). Só aditiva (ADD COLUMN, sem DROP).
-- AlterTable
ALTER TABLE "FrotaRota" ADD COLUMN     "combustivelCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "outrosCustosCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "outrosCustosDescricao" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "pedagioCents" INTEGER NOT NULL DEFAULT 0;
