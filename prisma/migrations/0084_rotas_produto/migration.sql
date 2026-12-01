-- v1.62.0: MCK ROTAS como produto próprio (nome, preço por veículo, visível e dias de teste no Painel Master). Só aditiva.
-- AlterTable
ALTER TABLE "PlatformSettings" ADD COLUMN     "rotasJson" TEXT NOT NULL DEFAULT '{}';

