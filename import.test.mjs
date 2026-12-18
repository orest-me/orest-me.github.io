import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importWeek } from './src/import.mjs';
import { journal, render } from './src/render.js';

process.env.TZ = 'Europe/Moscow';
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'study-log-'));
  const db = new DatabaseSync(':memory:');
  t.after(() => { db.close(); rmSync(dir, {recursive:true, force:true}); });
  db.exec('CREATE TABLE records (source TEXT, group_path TEXT, month TEXT, record TEXT)');
  const add = db.prepare('INSERT INTO records VALUES (?,?,?,?)');
  const save = (source, group, fields) => add.run(source, group, '2026-01', JSON.stringify({fields}));
  const week = {title:'Focus', hypothesis:'Prediction', method:'Log sessions',
    metrics:['time','changes'].map(key => ({key, values:Array(7).fill(null)}))};
  const log = {week:'2026-w02', sources:[
    {name:'Toggl', import:'toggl', project:'Education', prefix:'Study ', metric:'time', records:[]},
    {name:'Review', import:'review', metric:'changes', records:[]},
    {name:'Obsidian', import:'notes', summary:'count', records:[]},
    {name:'Sleep', import:'sleep', summary:'duration', records:[]}
  ]};
  const sync = () => importWeek(week, log, {db, dir, now:Date.parse('2026-01-08T12:00Z')});
  return {week, log, sync, save, note:(name, body) => writeFileSync(join(dir, name), body)};
}

test('sync takes the latest Toggl state, splits at local midnight and avoids double counting', t => {
  const {week, log, sync, save} = fixture(t);
  const add = (id, version, start, duration, description='Study A') => save('Toggl','live-1',{
    snapshot:{canonical_id:id, observed_at:version, kind:'state'},
    source_json:{project:{name:'Education'}, start, duration, description}
  });
  add('a',1,'2026-01-05T20:59:00Z',300);
  add('a',2,'2026-01-05T20:59:00Z',120);
  add('b',1,'2026-01-05T21:00:30Z',34);
  add('c',1,'2026-01-05T10:00:00Z',null);
  add('d',1,'2026-01-05T10:00:00Z',500,'Unrelated');
  add('e',1,'2026-01-05T11:00:00Z',70);
  add('e',2,'2026-01-05T11:00:00Z',70,'Reclassified');
  add('f',1,'2026-01-10T10:00:00Z',75);
  sync();
  assert.deepEqual(week.metrics[0].values, [60,64,null,null,null,null,null]);
  assert.deepEqual(log.sources[0].records.map(r => [r.day,r.time,r.durationSeconds]),
    [[1,'23:59',60],[2,'00:00',60],[2,'00:01',4]]);
  const first = structuredClone(log);
  sync();
  assert.deepEqual(log,first);
  assert.doesNotMatch(JSON.stringify(log), /Study A|Unrelated|Reclassified/);
});

test('sync scopes notes to their week, distinguishes missing and zero, and drops obsolete inferences', t => {
  const {week, log, note, sync} = fixture(t);
  note('202601050818.md','Observation');
  note('202601031550.md','Outside');
  note('202601091500.md','Future');
  note('notes.md','Unrelated');
  note('2026_02_1.md','No ideas today');
  note('2026_02_2.md','Task switches: 0');
  sync();
  assert.deepEqual(week.metrics[1].values,[null,0,null,null,null,null,null]);
  assert.equal(log.sources[2].records.length,1);
  assert.equal(log.sources[2].records[0].time,'08:18');
  log.sources[1].records[0].inferred=0;
  sync();
  assert.equal(week.metrics[1].values[0],0);
  note('2026_02_1.md','Edited note');
  sync();
  assert.equal(week.metrics[1].values[0],null);
  assert.doesNotMatch(JSON.stringify(log),/Outside|Unrelated|Future/);
});

test('daily summaries show all source details and keep wearable sleep separate from study', t => {
  const {week,log,save,note,sync} = fixture(t);
  for (const [hour,duration] of [[5,210],[5,240],[12,45]]) {
    const wake_up_time = Date.parse('2026-01-05T'+String(hour).padStart(2,'0')+':00:00+03:00')/1000;
    save('Mi Fitness','sleep_test',{record:{value:JSON.stringify({wake_up_time,duration})}});
  }
  note('202601050915.md','First note');
  note('202601051330.md','Second note');
  note('2026_02_1.md','No ideas today');
  sync();
  log.sources[1].records[0].inferred=0;
  sync();
  const book=journal({site:'https://example.org/', author:'A', email:'a@example.org', repository:'https://github.com/example/site',
    timeZone:'Europe/Moscow', days:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'], weeks:{[log.week]:week},
    measures:{time:{name:'Study',unit:'s',summary:'sum'}, changes:{name:'Switches',unit:'',summary:'sum'}}});
  const {article,post}=render(book,log.week,log);
  assert.equal(book.latest.metrics[0].value,null);
  assert.match(post,/<td>0 \(inferred\)<\/td><td>2<\/td><td>4h 45m<\/td>/);
  assert.match(article,/First note.*Second note/s);
  assert.match(article,/id="all-data"/);
  assert.equal(log.sources[3].records.length,2);
});
