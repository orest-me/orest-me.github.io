import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataFile, mediaFiles } from './render.js';

export function writeWeekZip(directory, data, id, records) {
  const week = data.weeks[id];
  const measures = Object.fromEntries(week.metrics.map(({key}) => [key, data.measures[key]]));
  const weekly = {...data, measures, weeks:{[id]:week}};
  const json = dataFile(id, 'json');
  const files = new Set([json]);
  if (week.observations) {
    files.add(week.observations);
    for (const path of mediaFiles(records).keys()) files.add(path);
  }

  writeFileSync(join(directory, json), JSON.stringify(weekly, null, 2) + '\n');
  try {
    execFileSync('zip', ['-q', '-X', '-MM', dataFile(id, 'zip'), '-@'], {
      cwd:directory, input:[...files].join('\n') + '\n'
    });
  } finally {
    rmSync(join(directory, json));
  }
}
