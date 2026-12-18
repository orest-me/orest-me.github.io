import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journal, render } from './src/render.js';
import { importWeek } from './src/import.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const data = read('data.json');
const book = journal(data);
const id = process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? book.latest.id;
const week = data.weeks[id];
if (!week?.observations) throw Error('No observation file configured for ' + id);
const log = read(week.observations);
if (log.week !== id) throw Error('Check observation week ' + id);
process.env.TZ = data.timeZone;
const dir = process.env.HYPOTHESIS_LOG ?? join(homedir(), 'o_data', 'Current Hypothesis Log');
const archive = process.env.OOS_DB ?? join(homedir(), 'Library/Application Support/o-OS/archive/Data/Records.sqlite');
const before = JSON.stringify([week, log]);
const needsArchive = log.sources.some(s => s.import === 'toggl' || s.import === 'sleep');
const db = needsArchive ? new DatabaseSync(archive, {readOnly:true}) : null;
try {
  importWeek(week, log, {db, dir});
} finally {
  db?.close();
}

// Validate the new readings with the site renderer before replacing either source.
if (before !== JSON.stringify([week, log])) {
  data.updatedAt = new Date().toISOString();
  render(journal(data), id, log);
  const save = (path, value) => {
    const json = JSON.stringify(value, null, 2).replace(/\[\n[\s\d,.nul-]+\]/g,
      list => '[' + JSON.parse(list).map(String).join(', ') + ']');
    writeFileSync(path + '.tmp', json + '\n');
    renameSync(path + '.tmp', path);
  };
  save(week.observations, log);
  save('data.json', data);
}
for (const source of log.sources) console.log(id, source.name, source.records.length);
const current = file => existsSync('dist/' + file) && readFileSync(file).equals(readFileSync('dist/' + file));
if (!process.argv.includes('--data-only') &&
    (!current('data.json') || !current(week.observations) || !existsSync('dist/posts/' + id + '.png')))
  await import('./build.mjs');
