/**
 * Make, check or restore a full encrypted backup.
 *
 *   BACKUP_URI=… BACKUP_PASSWORD=… node scripts/backup.js make file.dcbk
 *   BACKUP_PASSWORD=…              node scripts/backup.js check file.dcbk
 *   RESTORE_URI=… BACKUP_PASSWORD=… node scripts/backup.js restore file.dcbk [--missing-only]
 *
 * Addresses and passwords are only read from the environment and never printed.
 */
import { open, readDatabase, readFile, restoreInto, seal, totalsOf, withDb, writeFile } from './backup-lib.js';

const [, , command, file, flag] = process.argv;
const password = process.env.BACKUP_PASSWORD;
const say = (t) => `${t.users} users, ${t.counters} counters, ${t.days} days, ${t.counted} counted`;

async function main() {
  if (!file || !['make', 'check', 'restore'].includes(command)) throw new Error('Usage: backup.js make|check|restore <file>');

  if (command === 'make') {
    const docs = await withDb(process.env.BACKUP_URI, readDatabase);
    if (docs.users.length === 0) {
      // An address without the database name connects fine but finds nothing.
      throw new Error('No users found, so nothing was backed up. Check that BACKUP_URI has the database name: …mongodb.net/daily-counter?…');
    }
    await writeFile(file, await seal(docs, password));
    const { totals } = await open(await readFile(file), password); // prove it opens
    console.log(`Backup made and re-opened: ${say(totals)}`);
    return;
  }

  const { at, docs, totals } = await open(await readFile(file), password);
  console.log(`Backup from ${at}: ${say(totals)}`);
  if (command === 'restore') {
    await withDb(process.env.RESTORE_URI, async (db) => {
      const added = await restoreInto(db, docs, { missingOnly: flag === '--missing-only' });
      console.log(`Added ${added.users} users, ${added.counters} counters, ${added.dailycounts} days.`);
      const now = totalsOf(await readDatabase(db));
      console.log(`Database now has ${say(now)}`);
      if (flag !== '--missing-only' && JSON.stringify(now) !== JSON.stringify(totals)) throw new Error('The restored data does not match the backup.');
    });
  }
}

main().catch((err) => {
  console.error(`FAILED: ${String(err.message).replace(/mongodb(\+srv)?:\/\/\S+/g, '[database address]')}`);
  process.exit(1);
});
