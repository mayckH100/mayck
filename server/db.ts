import { PrismaClient } from '@prisma/client';

/** Cliente Prisma único. Em produção usa DATABASE_URL (PostgreSQL); nos testes, o cliente SQLite gerado (SQLITE_URL). */
export const prisma = new PrismaClient();
