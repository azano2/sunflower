import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const players = [
  { name: 'Alice Johnson', email: 'alice@example.com' },
  { name: 'Bob Smith', email: 'bob@example.com' },
  { name: 'Charlie Brown', email: 'charlie@example.com' },
  { name: 'Diana Prince', email: 'diana@example.com' },
  { name: 'Eve Williams', email: 'eve@example.com' },
];

async function main() {
  console.log('Seeding database...');

  for (const playerData of players) {
    const player = await prisma.player.create({
      data: {
        ...playerData,
        wallets: {
          create: [
            { balance: 1000.0, currency: 'SC' },
            { balance: 1000.0, currency: 'GC' },
          ],
        },
      },
      include: { wallets: true },
    });

    console.log(
      `Created player: ${player.name} (${player.id}) with ${player.wallets.length} wallets`,
    );
  }

  console.log('Seeding complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
