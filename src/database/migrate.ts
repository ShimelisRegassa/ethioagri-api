import { DbService } from './db.service';

async function main() {
  const db = new DbService();
  await db.init();
  console.log(`[migrate] Migrations and reference catalog seeds applied successfully (mode=${db.mode}).`);
  await db.onModuleDestroy();
}

main().catch((err) => {
  console.error('[migrate] Failed:', err);
  process.exit(1);
});
