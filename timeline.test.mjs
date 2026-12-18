import test from 'node:test';
import assert from 'node:assert/strict';
import { journal, render } from './src/render.js';

const week = '2026-w51';
const data = {
  site:'https://example.org/', repository:'https://github.com/example/site',
  author:'Test', email:'test@example.org', timeZone:'Europe/Moscow',
  days:['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  measures:{count:{name:'Count', unit:'', summary:'sum'}},
  weeks:{[week]:{
    title:'Sessions', hypothesis:'Count increases.', method:'Log sessions.',
    metrics:[{key:'count', values:[1, null, null, null, null, null, null]}]
  }}
};
const records = {week, sources:[{name:'Log', metric:'count', records:[
  {day:1, time:'23:40', end:'00:40', title:'Overnight session'}
]}]};

test('timers, measured minutes and time ranges produce the same session block', () => {
  const book = journal(data, new Date('2026-12-14T17:00Z'));
  const entries = [
    {time:'11:41', durationSeconds:1521},
    {time:'12:14', durationSeconds:1020},
    {end:'12:31', durationMinutes:17},
    {time:'12:14', end:'12:31'},
    {time:'16:07', durationSeconds:4},
    {time:'17:08'}
  ].map(entry => ({day:1, title:'Entry', ...entry}));
  const {article} = render(book, week, {week, sources:[{name:'Log', records:entries}]});
  const clock = article.split('<figure id="all-data">')[1];
  const blocks = [...clock.matchAll(/class="(interval|point)" style="--start:([^;]+);--span:([^;]+);/g)];
  assert.deepEqual(blocks.map(([,kind,start,span]) => [kind, Number(start), Number(span)]), [
    ['interval',701,25.35], ...Array(3).fill(['interval',734,17]), ['interval',967,4/60], ['point',1028,0]
  ]);
  assert.match(clock, /aria-label="Dec 14 · Entry · 25m 21s"/);
  assert.match(clock, /<time datetime="PT1521S">25m<\/time>/);
});

for (const [now, days] of [
  ['2026-12-14T20:59:59Z', 1], // Monday, just before midnight in Moscow
  ['2026-12-14T21:00:00Z', 2],
  ['2026-12-21T12:00:00Z', 7]
]) {
  test(`All data spans ${days * 24} hours at ${now} and keeps the full weekly summary`, () => {
    const {article, post} = render(journal(data, new Date(now)), week, records);
    const [summary, clock] = article.split('<figure id="all-data">');
    for (const html of [summary, post]) assert.equal(html.match(/scope="row"/g).length, 7);
    assert.equal(clock.match(/<time>\d\d:00<\/time>/g).length, days * 24);
    const ids = Array.from({length:days}, (_, i) => 'day-' + (i + 1));
    assert.deepEqual([...clock.matchAll(/id="(day-\d+)"/g)].map(m => m[1]), ids);
    assert.deepEqual([...clock.matchAll(/href="#(day-\d+)"/g)].map(m => m[1]), days === 1 ? [] : ids);
    if (days === 1) assert.doesNotMatch(clock, /Jump to day/);
    assert.match(clock, /--start:1420;--span:60;/);
    assert.equal(Number(clock.match(/--after:(\d+)/)[1]), days === 1 ? 40 : 0);
  });
}
