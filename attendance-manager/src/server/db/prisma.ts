// Fails the build if a Client Component imports this (directly or via a service).
import 'server-only';
import { PrismaClient } from '@/generated/prisma';
import type { ITXClientDenyList } from '@/generated/prisma/runtime/library';

function createPrismaClient() {
  return new PrismaClient({
    omit: {
      meeting: { checkInCode: true, checkInCodeExpiresAt: true },
    },
  });
}

const globalForPrisma = globalThis as unknown as {
  prisma: ReturnType<typeof createPrismaClient> | undefined;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

export type PrismaTransactionClient = Omit<typeof prisma, ITXClientDenyList>;

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
