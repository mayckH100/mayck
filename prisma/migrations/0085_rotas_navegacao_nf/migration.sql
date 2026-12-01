-- v1.63.0: MCK ROTAS — coordenadas, janela de recebimento por local e dados/fotos da NF e do canhoto na parada. Só aditiva (ADD COLUMN, sem DROP).
-- AlterTable
ALTER TABLE "FrotaLocal" ADD COLUMN     "geoEm" TIMESTAMP(3),
ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "lng" DOUBLE PRECISION,
ADD COLUMN     "recebeDias" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "recebeFim" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "recebeInicio" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "recebeObs" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "FrotaParada" ADD COLUMN     "canhotoAssinado" BOOLEAN,
ADD COLUMN     "canhotoDataHora" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "canhotoDocumento" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "canhotoRecebedor" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "fotoCanhoto" TEXT,
ADD COLUMN     "fotoNf" TEXT,
ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "lng" DOUBLE PRECISION,
ADD COLUMN     "nfChave" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nfDestinatarioCnpj" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nfDestinatarioNome" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nfEmitenteCnpj" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nfEmitenteNome" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nfNumero" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nfPesoKg" DOUBLE PRECISION,
ADD COLUMN     "nfSerie" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "nfValorCents" INTEGER,
ADD COLUMN     "nfVolumes" INTEGER;
