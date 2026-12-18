import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { monday, summarize } from './render.js';

const pad = n => String(n).padStart(2, '0');
const clock = date => pad(date.getHours()) + ':' + pad(date.getMinutes());

// The local import process uses the journal's time zone. Calendar midnights can be 23 or 25 hours apart.
function calendar(id) {
  const first = monday(id);
  const dates = Array.from({length:8}, (_, i) => new Date(first + i * 86400000).toISOString().slice(0, 10));
  const edges = dates.map(date => Date.parse(date + 'T00:00:00'));
  return {dates, edges, index:ms => edges.findIndex((start, i) => start <= ms && ms < edges[i+1])};
}

// o-OS keeps snapshots, including many observations of the same running timer.
// Pick the latest revision before checking project, status or times.
function sessions(db, source, {edges}, now) {
  if (!source.project) throw Error('Specify the Toggl project to include');
  const rows = db.prepare(`
    WITH snapshots AS (
      SELECT json_extract(record,'$.fields.source_json') entry,
        json_extract(record,'$.fields.snapshot.kind') kind,
        row_number() OVER (PARTITION BY json_extract(record,'$.fields.snapshot.canonical_id')
          ORDER BY json_extract(record,'$.fields.snapshot.observed_at') DESC, rowid DESC) revision
      FROM records WHERE source='Toggl' AND group_path GLOB 'live-*' AND month >= ?
    )
    SELECT json_extract(entry,'$.start') start, json_extract(entry,'$.duration') seconds
    FROM snapshots WHERE revision=1 AND kind='state'
      AND json_extract(entry,'$.project.name')=?
      AND instr(lower(json_extract(entry,'$.description')),lower(?))=1
      AND NOT coalesce(json_extract(entry,'$.draft'),0)
      AND json_extract(entry,'$.deleted_at') IS NULL
      AND json_extract(entry,'$.duration') > 0
    ORDER BY julianday(start)`).all(new Date(edges[0]-86400000).toISOString().slice(0,7), source.project, source.prefix ?? '');
  const results = [];
  let previousEnd = edges[0];
  for (const {start, seconds} of rows) {
    const from = Math.floor(Date.parse(start)/1000)*1000;
    const end = from + seconds*1000;
    if (!Number.isInteger(seconds) || !Number.isFinite(from) || end > now) continue;
    // Split at local midnight and count overlapping tracked seconds once.
    for (let i=0; i<7; i++) {
      const a = Math.max(from, edges[i], previousEnd);
      const b = Math.min(end, edges[i+1]);
      if (b <= a) continue;
      results.push({day:i+1, time:clock(new Date(a)), title:source.title ?? 'Session', durationSeconds:(b-a)/1000});
      previousEnd = b;
    }
  }
  return results;
}

function sleep(db, {dates, index}, now) {
  const rows = db.prepare(`
    SELECT json_extract(record,'$.fields.record.value') AS value
    FROM records WHERE source='Mi Fitness' AND group_path GLOB 'sleep_*'
      AND month BETWEEN ? AND ? ORDER BY rowid`).all(dates[0].slice(0,7), dates[7].slice(0,7));
  const readings = new Map();
  for (const {value} of rows) {
    const {wake_up_time, duration, is_uncomplete} = JSON.parse(value);
    const wake = wake_up_time * 1000;
    const i = index(wake);
    if (i < 0 || wake > now || is_uncomplete || !(duration > 0)) continue;
    readings.set(wake, {day:i+1, end:clock(new Date(wake)), durationMinutes:duration, title:'Sleep',
      text:'Mi Fitness estimate from o-OS. The interval ends at the recorded wake time.'});
  }
  return [...readings.values()].sort((a,b) => a.day-b.day || a.end.localeCompare(b.end));
}

// Only the dedicated hypothesis folder, matching week and two known filename formats are in scope.
function notes(dir, id, {dates, index}, now, reviews) {
  const results = [];
  const prefix = id.replace('-w','_') + '_';
  for (const file of readdirSync(dir, {withFileTypes:true})) {
    if (!file.isFile()) continue;
    const stamp = file.name.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\.md$/);
    const daily = file.name.startsWith(prefix) && file.name.slice(prefix.length).match(/^([1-7])\.md$/);
    if (reviews ? !daily : !stamp) continue;
    const path = join(dir, file.name);
    const i = daily ? Number(daily[1])-1 : dates.indexOf(stamp.slice(1,4).join('-'));
    if (i < 0 || i > 6) continue;
    const at = daily ? statSync(path).birthtime : new Date(dates[i]+'T'+stamp[4]+':'+stamp[5]+':00');
    if (new Date(dates[i]+'T00:00:00') > now || (!daily && (!Number.isFinite(+at) || at > now))) continue;
    const text = readFileSync(path,'utf8').trim();
    if (!text) continue;
    const rec = {day:i+1, title:reviews ? 'Evening review' : 'Note', text};
    if (index(+at) === i && at <= now) rec.time = clock(at);
    results.push(rec);
  }
  return results.sort((a,b) => a.day-b.day || (a.time ?? '').localeCompare(b.time ?? ''));
}

export function importWeek(week, log, {db, dir, now=Date.now()}) {
  const cal = calendar(log.week);
  for (const source of log.sources) {
    if (!source.import) continue;
    const metric = week.metrics.find(m => m.key === source.metric);
    let records;
    switch (source.import) {
      case 'toggl': records = sessions(db, source, cal, now); break;
      case 'sleep': records = sleep(db, cal, now); break;
      case 'notes':
      case 'review': records = notes(dir, log.week, cal, now, source.import === 'review'); break;
      default: throw Error('Unknown import source ' + source.import);
    }
    // A rotating notes folder or a partial sync must not erase already published days.
    for (const [key, entries] of Object.entries(Object.groupBy(records, r => r.day))) {
      const day = Number(key);
      const old = source.records.filter(r => r.day === day);
      if (source.import === 'toggl') {
        if (!metric) throw Error('Missing time metric for ' + source.name);
        metric.values[day-1] = summarize(entries.map(r => r.durationSeconds), 'sum');
      }
      if (source.import === 'notes' || source.import === 'review') {
        for (const entry of entries) {
          const prior = old.find(r => r.time === entry.time && r.text === entry.text);
          if (prior?.title) entry.title = prior.title;
          if (prior?.inferred != null) entry.inferred = prior.inferred;
        }
      }
      if (source.import === 'review' && metric) {
        // Never turn a missing log into a zero or carry an inference over an edited note.
        const [review] = entries;
        const count = review.text.match(/^Task switches:[ \t]*(\d+)[ \t]*$/im);
        metric.values[day-1] = count ? Number(count[1]) : review.inferred ?? null;
      }
      source.records = source.records.filter(r => r.day !== day).concat(entries);
    }
    source.records.sort((a,b) => a.day-b.day);
  }
}
