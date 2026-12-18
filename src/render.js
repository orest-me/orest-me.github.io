// The builder and live view use the same validated records and calculations.
const minutesPerDay = 24 * 60;
const day = minutesPerDay * 60000;
const dates = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const numbers = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 21 });
const summaries = { sum: 'total', mean: 'daily avg', last: 'latest' };
const text = s => typeof s === 'string' && s.trim();
const scriptJSON = value => JSON.stringify(value).replaceAll('<', '\\u003c');
export const siteName = 'Open Source Life';
export const dataFile = (id, extension) => `${id}-data.${extension}`;
export const escape = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export function monday(id) {
  // ISO week 1 contains January 4. Thursday fixes the ISO year, including week 53.
  const year = Number(id.slice(0, 4));
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const start = +jan4 + (7 * (Number(id.slice(6)) - 1) - (jan4.getUTCDay() + 6) % 7) * day;
  if (!/^\d{4}-w(0[1-9]|[1-4]\d|5[0-3])$/.test(id) || new Date(start + 3 * day).getUTCFullYear() !== year)
    throw Error('Invalid ISO week ' + id);
  return start;
}

export function summarize(values, summary) {
  const readings = values.filter(Number.isFinite);
  if (!readings.length) return null;
  if (summary === 'last') return readings.at(-1);
  const sum = readings.reduce((a, b) => a + b, 0);
  if (summary === 'sum') return Number(sum.toPrecision(14));
  const mean = sum / readings.length;
  return Number(readings.every(Number.isInteger) ? mean.toFixed(1) : mean.toPrecision(8));
}

// Goal scores count positive targets only. Totals always use the original readings.
function dailyScores(values, goals) {
  return values.map((value, i) => value == null || goals[i] === 0 ? null : Number(value >= goals[i]));
}

function measure(data, metric, id) {
  const {key, values, target, baseline} = metric;
  const dailyTarget = Number.isFinite(metric.dailyTarget) ? data.days.map(() => metric.dailyTarget) : metric.dailyTarget;
  const definition = data.measures[key];
  const validSeries = series => Array.isArray(series) && series.length === data.days.length &&
    series.every(v => v === null || (Number.isFinite(v) &&
      (definition.unit !== 's' || (Number.isInteger(v) && v >= 0))));
  if (!text(key) || !text(definition?.name) || typeof definition.unit !== 'string' ||
      !Object.hasOwn(summaries, definition.summary) || !['bar', 'line'].includes(definition.chart ?? 'bar') ||
      !validSeries(values) ||
      (baseline != null && (dailyTarget == null || !Array.isArray(baseline) || !baseline.length || !baseline.every(validSeries))) ||
      (dailyTarget != null && (target != null || !validSeries(dailyTarget) ||
        !dailyTarget.every(v => Number.isFinite(v) && v >= 0) || !dailyTarget.some(v => v > 0))) ||
      (target != null && !Number.isFinite(target))) throw Error('Check metric ' + key + ' in ' + id);
  const value = summarize(values, definition.summary);
  if (value !== null && !Number.isFinite(value)) throw Error('Invalid result for ' + key + ' in ' + id);
  const result = {...definition, key, values, target, value, baseline};
  if (dailyTarget != null) {
    result.dailyTarget = dailyTarget;
    result.daysMet = summarize(dailyScores(values, dailyTarget), 'sum');
    const goals = dailyTarget.filter(v => v > 0);
    result.goalDays = goals.length;
    if (new Set(goals).size === 1) result.goal = goals[0];
  }
  return result;
}

export function journal(data, now = new Date()) {
  const {site, repository, days, timeZone, updatedAt} = data;
  if (!/^https:\/\/[^?#]+\/$/.test(site) || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repository))
    throw Error('Check site (HTTPS with trailing slash) and repository (https://github.com/owner/repo)');
  if (![data.author, data.email, timeZone].every(text) || !Array.isArray(days) || days.length !== 7 || !days.every(text))
    throw Error('Provide author, email, timeZone and seven day labels');
  if (updatedAt != null && (!/T.*(Z|[+-]\d\d:\d\d)$/.test(updatedAt) || !Number.isFinite(Date.parse(updatedAt))))
    throw Error('updatedAt must include a time zone offset or be null');
  const baselinePages = new Map();
  const weeks = Object.keys(data.weeks).sort().reverse().map(id => {
    const week = data.weeks[id];
    const {title = week.question, hypothesis, method, discussion, metrics, observations} = week;
    if (observations != null && (!text(observations) || !/^assets\/(?:[\w-]+\/)*[\w-]+\.json$/.test(observations)))
      throw Error('Check observations file in ' + id);
    if (![title, hypothesis, method].every(text) ||
        [week.background, week.measurement, week.reviewPlan, week.limitations].some(v => v != null && !text(v)) ||
        (discussion != null && typeof discussion !== 'string') ||
        !Array.isArray(metrics) || !metrics.length || new Set(metrics.map(m => m.key)).size !== metrics.length)
      throw Error('Check title, hypothesis, method, discussion and unique metrics in ' + id);
    const start = monday(id);
    const measured = metrics.map(m => measure(data, m, id));
    const {key, baseline} = measured[0];
    const rows = baseline?.map((values, i) => {
      const first = start - (baseline.length - i) * 7 * day;
      const row = {id:weekId(first), start:first, values};
      // Only published hypotheses belong in the archive. Other weeks still need working URLs.
      if (!Object.hasOwn(data.weeks, row.id) && !baselinePages.has(row.id))
        baselinePages.set(row.id, {...row, metric:measure(data, {key, values}, row.id)});
      return row;
    });
    return {...week, title, id, url: site + id + '/', start, metrics:measured, baseline:rows};
  });
  if (!weeks.length) throw Error('Add at least one experiment');
  const parts = new Intl.DateTimeFormat('en', {timeZone}).formatToParts(now);
  const local = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const today = Date.UTC(local.year, local.month - 1, local.day);
  const latest = weeks.find(week => week.start <= today) ?? weeks.at(-1);
  const label = today < latest.start ? 'Upcoming hypothesis' :
    today < latest.start + 7 * day ? 'This week’s hypothesis' : 'Latest hypothesis';
  return {data, weeks, latest, label, baselinePages, today};
}

export const icon = name => `<svg class="symbol" aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
function format(n, {unit = ''} = {}) {
  if (n == null) return '—';
  if (unit === 's' && n >= 0) {
    const duration = formatDuration(Math.floor(n / 60));
    const seconds = n % 60;
    return [duration, seconds && numbers.format(seconds) + 's'].filter(Boolean).join(' ') || '0s';
  }
  return numbers.format(n) + (unit.trim().length > 1 ? ' ' : '') + escape(unit.trim());
}

// A record may reference the same attachment in more than one place.
export function mediaFiles(records) {
  const files = new Map();
  for (const source of records?.sources ?? []) {
    for (const record of source.records) {
      for (const {path, type} of record.media ?? []) {
        if (!['image', 'audio', 'video'].includes(type) || !/^assets\/(?:[\w-]+\/)*[\w-]+\.\w+$/.test(path))
          throw Error('Invalid attachment');
        files.set(path, type);
      }
    }
  }
  return files;
}

function attachment({type, path, alt}) {
  const label = escape(alt || type);
  return type === 'image' ? `<img data-media="${path}" alt="${label}">` :
    `<${type} controls playsinline preload="metadata" data-media="${path}" aria-label="${label}"></${type}>`;
}

function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours && hours + 'h', rest && numbers.format(rest) + 'm'].filter(Boolean).join(' ');
}

function record(entry, metric) {
  const {title, text, media = [], value, unit, duration, time, end} = entry;
  const details = duration || (Number.isFinite(value) && format(value, metric ?? {unit}));
  const when = time ?? (end && 'Ended ' + end);
  const meta = [when, details, entry.inferred != null && 'Inferred from this note'].filter(Boolean).join(' · ');
  return `<div class="observation">
    <strong>${escape(title)}</strong>${meta ? `<small>${meta}</small>` : ''}
    ${text ? `<p>${escape(text)}</p>` : ''}${media.map(attachment).join('')}
  </div>`;
}

function downloadData(id, compact = false) {
  const file = dataFile(id, 'zip');
  const label = 'Download this week’s data';
  const attributes = compact ? 'class="tonal"' : 'class="primary" id="download"';
  return `<a ${attributes} href="../${file}" download="${file}" aria-label="${label} (${id})">
    ${icon('download')}<span>${compact ? 'This week’s data' : label}</span></a>`;
}

function sourceTable(id, title, axis, headers, rows, control = '', layout = '') {
  const contents = `<thead><tr><th scope="col">${axis}</th>${headers}</tr></thead><tbody${layout ? ' tabindex="0"' : ''}>${rows}</tbody>`;
  if (id === 'post') return `<table>${contents}</table>`;
  const heading = id === 'all-data' ? 'h2' : 'h3';
  return `<figure id="${id}">
    <figcaption><${heading} id="${id}-title">${title}</${heading}>${control}</figcaption>
    <div class="source-grid" ${layout ? '' : 'tabindex="0"'} role="region" aria-labelledby="${id}-title">
      <table aria-labelledby="${id}-title"${layout}>${contents}</table>
    </div>
  </figure>`;
}

function minutes(time) {
  if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('Invalid local time ' + time);
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

// Convert a clock span back to whole seconds only for display.
const formatSpan = span => format(Math.round(span * 60), {unit:'s'});

// A measured duration may be anchored at either end. A lone timestamp is a point.
function observation(entry) {
  const {day, time, end, durationSeconds} = entry;
  if (durationSeconds != null && (!Number.isInteger(durationSeconds) || durationSeconds < 0 || entry.durationMinutes != null))
    throw Error('Invalid duration in seconds');
  const durationMinutes = durationSeconds == null ? entry.durationMinutes : durationSeconds / 60;
  if (!time && !end) return {...entry, duration:''};
  const at = minutes(time || end);
  if (durationMinutes != null && (!Number.isFinite(durationMinutes) || durationMinutes < 0 || (time && end)))
    throw Error('Provide a duration with one timestamp');
  const span = time && end
    ? (minutes(end) - at + minutesPerDay) % minutesPerDay
    : durationMinutes ?? 0;
  const start = (day - 1) * minutesPerDay + at - (time ? 0 : span);
  const duration = span ? formatSpan(span) : '';
  return {...entry, start, span, duration};
}

function summaryCell({id, name, date, entries, metric, reading, summary}, compact = false) {
  if (!entries.length) return reading ? `<td>${reading}</td>` : '<td class="empty" aria-label="No records">—</td>';
  if (!metric && summary === 'count') reading = numbers.format(entries.length);
  if (!metric && summary === 'duration' && entries.every(e => e.span != null))
    reading = formatSpan(entries.reduce((sum, e) => sum + e.span, 0));
  if (reading && entries.some(e => e.inferred != null)) reading += ' (inferred)';
  const more = !reading && entries.length > 1 ? `<small>+${entries.length-1}</small>` : '';
  const first = entries[0];
  const label = reading ?? [escape(first.title), first.duration].filter(Boolean).join(' · ');
  if (compact) return `<td>${label}${more}</td>`;
  const media = entries.some(r => r.media?.length) ? icon('attach_file') : '';
  return `<td><button aria-haspopup="dialog" data-records="${id}">${media}<span>${label}</span>${more}</button>
    <template id="${id}" data-title="${name} · ${date}">${entries.map(entry => record(entry, metric)).join('')}</template></td>`;
}

// Each time card references one entry in the daily cell's original template.
function sourceTrack(cells) {
  const events = [], untimed = [];
  for (const {id, date, entries, reading} of cells) {
    if (!entries.length && reading) untimed.push(`<div>${date} · ${reading}</div>`);
    for (const [index, entry] of entries.entries()) {
      const ref = `aria-haspopup="dialog" data-records="${id}" data-index="${index}"`;
      const title = escape(entry.title);
      if (entry.start == null) {
        untimed.push(`<button ${ref}>${date} · ${title}</button>`);
        continue;
      }
      const {start, span, duration} = entry;
      const label = [date, title, duration].filter(Boolean).join(' · ');
      events.push({start, span, until:start + Math.max(tapMinutes, span), ref, title, label});
    }
  }
  return {events, untimed, width:packLanes(events)};
}

// Reserve space for labels and tap targets without stretching the measured bars.
const tapMinutes = 40;
function packLanes(events) {
  let lanes = [], width = 1;
  for (const event of events.sort((a, b) => a.start - b.start)) {
    if (lanes.every(end => end <= event.start)) lanes = [];
    const free = lanes.findIndex(end => end <= event.start);
    event.lane = free < 0 ? lanes.length : free;
    lanes[event.lane] = event.until;
    event.lanes = lanes;
    width = Math.max(width, lanes.length);
  }
  return width;
}

// Keep exact seconds in the accessible name and details, even in narrow lanes.
function sessionTime(span) {
  if (!span) return '';
  const iso = Number.isInteger(span) ? span + 'M' : Math.round(span * 60) + 'S';
  return `<time datetime="PT${iso}">${formatDuration(Math.floor(span)) || formatSpan(span)}</time>`;
}

function track({events}, first) {
  return `<td${first ? ' class="first-record"' : ''}>${events.map(({start, span, lanes, lane, ref, title, label}) =>
    `<button ${ref} aria-label="${label}" class="${span ? 'interval' : 'point'}" style="--start:${start};--span:${span};--lanes:${lanes.length};--lane:${lane}">
      <span class="event-label"><span>${title}</span>${sessionTime(span)}</span>
    </button>`).join('')}</td>`;
}

function allData(columns, calendar, week) {
  const tracks = columns.map(c => sourceTrack(c.cells.slice(0, calendar.length)));
  let first;
  // Keep overnight records and tap targets visible at both ends of the clock.
  let before = 0, after = 0;
  for (const track of tracks) for (const {start, until} of track.events) {
    if (!first || start < first.events[0].start) first = track;
    before = Math.max(before, -start);
    after = Math.max(after, until - calendar.length * minutesPerDay);
  }
  if (!first) return '';
  const widths = tracks.map(t => `max(8rem, ${t.width} * var(--lane-size))`);
  const sizes = widths.map(w => `minmax(${w}, 1fr)`).join(' ');
  const layout = ` style="--columns:${sizes};--minimum:calc(var(--rail) + ${widths.join(' + ')});--before:${before};--after:${after}"`;
  const headers = columns.map(c => `<th scope="col">${c.name ?? escape(c.metric.name)}</th>`).join('');
  const links = calendar.map(({label, date}, i) =>
    `<a href="#day-${i+1}" style="--minute:${before + i * minutesPerDay}">${label}, ${date}</a>`).join('');
  const picker = calendar.length < 2 ? '' : `<nav class="day-picker" aria-label="Jump to day">
    <button type="button" aria-label="Jump to day"><span>Jump to day</span>${icon('expand_more')}</button>
    <div>${links}</div>
  </nav>`;
  const hours = Array.from({length:24}, (_, h) => `<time>${String(h).padStart(2, '0')}:00</time>`).join('');
  const axis = calendar.map(({label, date}, i) => `<div id="day-${i+1}" tabindex="-1"><b>${label}<br>${date}</b>${hours}</div>`).join('');
  const rows = `<tr class="hours"><th scope="row" aria-label="Local time">${axis}</th>${tracks.map(t => track(t, t === first)).join('')}</tr>`;
  const untimed = tracks.some(c => c.untimed.length)
    ? `<tr><th scope="row">No time</th>${tracks.map(c => `<td>${c.untimed.join('')}</td>`).join('')}</tr>` : '';
  return sourceTable('all-data', 'All data', 'Time', headers, rows + untimed, downloadData(week, true) + picker, layout);
}

// Start with the highlighted measurements, then attach source records by metric key.
function timeline(week, {days}, records, today) {
  if (records && records.week !== week.id) throw Error('Check observations for ' + week.id);
  const columns = week.metrics.map(metric => ({metric, byDay:{}}));
  for (const {name, metric, records:entries, summary} of records?.sources ?? []) {
    if (!text(name) || entries.some(r => !Number.isInteger(r.day) || !days[r.day-1] || !text(r.title)))
      throw Error('Invalid record in ' + name);
    const source = {name:escape(name), summary, byDay:Object.groupBy(entries.map(observation), r => r.day)};
    const match = columns.find(c => !c.name && c.metric.key === metric);
    if (match) Object.assign(match, source);
    else columns.push(source);
  }
  const calendar = days.map((label, i) => ({
    label:escape(label), date:dates.format(week.start + i * day)
  }));
  for (const [j, column] of columns.entries()) {
    const {name, metric, byDay, summary} = column;
    column.cells = calendar.map(({date}, i) => ({
      id:`records-${i}-${j}`, name, metric, date, summary, entries:byDay[i+1] ?? [],
      reading:metric?.values[i] == null ? null : format(metric.values[i], metric)
    }));
  }
  // The summaries cover the full week. Only the hourly clock stops at today.
  const started = calendar.filter((_, i) => week.start + i * day <= today);
  return {
    highlights: highlights(columns, calendar, 'highlights'),
    post: highlights(columns, calendar, 'post'),
    full: allData(columns, started, week.id)
  };
}

// The PNG uses the same daily cells without dialogs, attachments or duplicate totals.
function highlights(columns, calendar, id) {
  const compact = id === 'post';
  const headers = columns.map(({name, metric}) => {
    if (!metric) return `<th scope="col">${name}</th>`;
    if (compact) return `<th scope="col" data-chart="${metric.chart ?? 'bar'}">${escape(metric.name)}</th>`;
    const summary = metric.value == null ? '' : format(metric.value, metric) + ' ' + summaries[metric.summary];
    return `<th scope="col">${escape(metric.name)}<small>${[name, summary].filter(Boolean).join(' · ')}</small></th>`;
  }).join('');
  const rows = calendar.map(({label, date}, i) => {
    const cells = columns.map(c => summaryCell(c.cells[i], compact)).join('');
    return `<tr><th scope="row">${label}<small>${date}</small></th>${cells}</tr>`;
  }).join('');
  return sourceTable(id, 'Highlighted data', 'Day', headers, rows);
}

const weekRange = start => dates.formatRange(start, start + 6 * day).replace(/\s*–\s*/g, '–');

// The Thursday determines the ISO year even when Monday falls in December.
function weekId(start) {
  const year = new Date(start + 3 * day).getUTCFullYear();
  const number = 1 + (start - monday(year + '-w01')) / (7 * day);
  return year + '-w' + String(number).padStart(2, '0');
}

function weekMeta({id, url, start}) {
  // A clickable row already supplies its own action.
  const number = url
    ? `<button class="week-id" data-copy-url="${escape(url)}" title="Copy link" aria-label="Copy link to hypothesis ${id}"><span>${id}${icon('content_copy')}</span></button>`
    : `<span class="week-id">${id}</span>`;
  return `<span class="week-meta">
    ${number}
    <time datetime="${id.toUpperCase()}">${weekRange(start)}</time>
  </span>`;
}

// Baseline rows precede the experiment. They never enter its results or archive.
function baselineFigure({baseline, metrics}, {days}) {
  const primary = metrics[0];
  const {dailyTarget, goalDays, goal, summary} = primary;
  if (!baseline?.length) return '';
  const rows = baseline.map(({id, start, values}) => {
    const scores = dailyScores(values, dailyTarget);
    const score = summarize(scores, 'sum');
    const amount = summarize(values, summary);
    const total = primary.unit === 's' && amount != null ? formatDuration(Math.round(amount / 60)) || '0m' : format(amount, primary);
    const marks = days.map((name, j) => {
      const v = values[j];
      const state = v == null ? 'missing' : scores[j] ? 'met' : 'recorded';
      const label = dayLabel(name, v, primary, j);
      return `<i class="${state}" role="img" aria-label="${label}" title="${label}"></i>`;
    }).join('');
    return `<li><a href="../${id}/">${weekMeta({id, start})}<span class="marks">${marks}</span><b>${format(score)}/${goalDays}</b><span>${total}</span></a></li>`;
  }).join('');
  return `<figure class="baseline">
    <figcaption>Baseline · Days reaching ${goal == null ? 'the daily goal' : format(goal, primary)}</figcaption>
    <ul>${rows}</ul>
  </figure>`;
}

// Short axis labels leave the original values in the markup, tooltip and daily table.
const compactNumbers = new Intl.NumberFormat('en', {notation:'compact', maximumSignificantDigits:2});
function compactLabel(value, unit) {
  if (unit === 's') return Math.floor(value / 3600) + ':' + String(Math.floor(value / 60) % 60).padStart(2, '0');
  return compactNumbers.format(value);
}

function dayLabel(name, value, metric, i) {
  const goal = metric.dailyTarget?.[i];
  return escape(name) + ' · ' + (value == null ? 'No reading' : format(value, metric)) +
    (goal == null ? '' : ' · Goal ' + format(goal, metric));
}

function card(metric, prior, days) {
  const {values, name, summary, unit, value, target, dailyTarget, daysMet, goalDays} = metric;
  const comparison = dailyTarget ? metric.goal : target ?? (prior?.values.every(Number.isFinite) ? prior.value : null);
  const comparisonLabel = dailyTarget != null ? 'Daily goal' : target != null ? 'Target' : 'Last week';
  const chart = metric.chart ?? 'bar';
  const line = chart === 'line';
  const reference = Math.max(unit === '%' ? 100 : 0, ...(dailyTarget ?? []));
  const low = Math.min(0, ...values);
  const range = Math.max(reference, ...values) - low || 1;
  // Give over-goal bars room to grow. For larger peaks shrink the whole scale together.
  const scale = !line && reference > 0 ? Math.min(1.25, range / reference) : 1;
  let path = '';
  const readings = values.map((v, i) => {
    const label = format(v, metric);
    const point = v ?? dailyTarget?.[i] ?? (reference || null);
    const height = point == null ? 1 : (point - low) / range;
    const showMark = line ? v != null : point !== 0;
    if (line && v != null) path += (values[i-1] == null ? 'M' : 'L') + i + ',' + (1 - height);
    const state = v == null ? ' unrecorded' : v < 0 ? ' negative' : '';
    const short = label.length > 4 ? ` data-short="${compactLabel(v, unit)}"` : '';
    return `<div class="day${state}" style="--v:${height}" title="${dayLabel(days[i], v, metric, i)}">${escape(days[i])} <b${short}>${label}</b>${showMark ? '<i></i>' : ''}</div>`;
  });
  const plot = path ? `<svg class="plot" viewBox="0 0 ${days.length-1} 1" preserveAspectRatio="none" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>` : '';
  return `<figure class="card" data-chart="${chart}">
    <figcaption>
      <span class="card-title">${escape(name)}</span>
      <div class="metric">${dailyTarget != null
        ? `<strong class="result">${format(daysMet)}/${goalDays}</strong> days`
        : `<strong class="result">${format(value, metric)}</strong> ${summaries[summary]}`}</div>
      ${comparison == null ? '' : `<div class="target"><span>${comparisonLabel}</span><strong>${format(comparison,metric)}</strong></div>`}
      ${dailyTarget != null && value != null ? `<span class="aggregate">${format(value, metric)} ${summaries[summary]}</span>` : ''}
    </figcaption>
    <div class="chart" style="--zero:${-low / range};--scale:${scale}">${plot}${readings.join('')}</div>
  </figure>`;
}

// A shared link identifies one week, even on a preview host or a project subpath.
export function archiveQuery(value) {
  const query = value.trim().toLowerCase().replace(/\s+/g, ' ');
  const path = query.split(/[?#]/, 1)[0];
  const id = path.match(/(?:^|\/)(\d{4}-w\d{2})\/?$/)?.[1];
  return {query, id};
}

// A blank line separates paragraphs. Single line breaks stay within the paragraph.
function paragraphs(value, id) {
  return value.trim().split(/\r?\n\s*\n/).map((part, i) =>
    `<p${id && !i ? ` id="${id}"` : ''}>${escape(part)}</p>`).join('');
}

function archiveRow(week) {
  const {id, title, hypothesis, background, method, measurement, reviewPlan, limitations, discussion, metrics} = week;
  const keywords = ['Week ' + Number(id.slice(6)), hypothesis, background, method, measurement,
    reviewPlan, limitations, discussion, ...metrics.map(m => m.name)].join(' ');
  return `<div class="archive-row" data-search="${escape(keywords)}">
    ${weekMeta(week)}
    <a href="${id}/">${escape(title)}</a>
    ${icon('arrow_forward')}
  </div>`;
}

export function render({weeks, latest, label, data, baselinePages, today}, requested, records) {
  const {site, repository, author, note, days} = data;
  if (baselinePages.has(requested)) {
    const row = baselinePages.get(requested);
    const description = 'No hypothesis was published for this week.';
    const article = `<div class="period">${weekMeta(row)}</div>
      <h1 id="heading">Baseline</h1>
      <p class="prediction">${description}</p>
      <div class="cards">${card(row.metric, null, days)}</div>`;
    return {article, title:'Baseline — ' + requested + ' — ' + new URL(site).hostname, description,
      canonical:site + requested + '/', imageUrl:site + 'assets/avatar.png', issue:repository + '/issues/new'};
  }
  const week = requested ? weeks.find(w => w.id === requested) : latest;
  if (!week) throw Error('Missing week ' + requested);
  const {id, start, title, hypothesis, background, method, measurement, reviewPlan,
    limitations, discussion, metrics} = week;
  const index = weeks.indexOf(week);
  const previous = weeks[index+1], next = weeks[index-1];
  const prior = previous?.start === start - 7 * day ? previous.metrics : [];
  const issue = new URL(repository + '/issues/new');
  issue.searchParams.set('title', 'Suggested edit for ' + id);
  issue.searchParams.set('body', [title.slice(0, 200), week.url, 'What I noticed', 'Suggested change'].join('\n\n'));
  const image = `posts/${id}.png`;
  const imageUrl = site + image;
  const canonical = requested ? week.url : site;
  const description = requested ? hypothesis : author + '’s weekly hypotheses, daily measurements and the ideas behind ' + siteName + '.';
  const schema = requested ? {
    '@type': 'BlogPosting', headline: title, description, image: imageUrl,
    author: {'@type': 'Person', name: author}
  } : {'@type': 'WebSite', name: siteName};
  const snapshot = {author, site, repository, note, days, timeZone:data.timeZone, id, ...data.weeks[id], metrics};
  const headline = `
  <div class="period"><strong id="week-label">${requested ? 'Hypothesis' : label}</strong>${weekMeta(week)}</div>
  <h1 id="heading"${title.length > 96 ? ' class="long"' : ''}>${escape(title)}</h1>
  <p class="prediction">${escape(hypothesis)}</p>`;
  const cards = `<div class="cards" role="group" aria-label="Daily measurements">
    ${metrics.map(m => card(m, prior.find(p => p.key === m.key), days)).join('\n')}
  </div>`;
  const media = mediaFiles(records);
  const tables = requested && timeline(week, data, records, today);
  const discussionTitle = reviewPlan && !discussion ? 'Planned review' : 'Discussion';
  const content = requested ? `
  <div class="study-actions">
    <button id="fork" class="primary js" title="Copy an AI prompt with this experiment and the public archive">
      ${icon('content_copy')} Copy for AI
    </button>
    <a id="post" href="../${image}" download="${id}-summary.png" aria-haspopup="dialog" aria-label="Preview image" title="Preview image">
      ${icon('image')}<span>Preview image</span>
    </a>
    <button id="share" class="js" aria-label="Share" title="Share">
      ${icon('share')}<span>Share</span>
    </button>
  </div>
  <script type="application/json" id="experiment">${scriptJSON(snapshot)}</script>
  ${background ? `<div class="paper-row">
    <section class="reading"><h2>Background</h2>${paragraphs(background)}</section>
    ${baselineFigure(week, data)}
  </div>` : ''}
  <div class="paper-row">
    <section class="reading"><h2>Method</h2>${paragraphs(method, 'method')}</section>
    ${measurement ? `<section class="reading"><h2>Measures</h2>${paragraphs(measurement)}</section>` : ''}
  </div>
  <div class="results-heading"><h2 id="results">Results</h2>${downloadData(id, true)}</div>
  ${metrics.every(m => m.value == null) ? '<p class="awaiting">No readings recorded yet.</p>' : ''}
  ${cards}
  <div id="observations">
    <button class="skip js" data-scroll="discussion-heading">Skip to ${discussionTitle.toLowerCase()}</button>
    ${tables.highlights}
    <div class="paper-row">
      <section class="reading">
        <h2 id="discussion-heading" tabindex="-1">${discussionTitle}</h2>
        ${paragraphs(discussion || reviewPlan || 'Review pending.', 'discussion')}
        ${discussion && reviewPlan ? `<details><summary>Original review plan ${icon('expand_more')}</summary>${paragraphs(reviewPlan)}</details>` : ''}
      </section>
      ${limitations ? `<section class="reading"><h2>Limitations</h2>${paragraphs(limitations)}</section>` : ''}
    </div>
    ${tables.full && '<button class="skip js" data-scroll="download">Skip to download</button>'}
    ${tables.full}
    ${downloadData(id)}
  </div>
  ${previous || next ? `<nav class="status" aria-label="Other weeks">
    ${previous ? `<a id="previous" href="../${previous.id}/">${icon('arrow_back')} Previous week</a>` : ''}
    ${next ? `<a id="next" href="../${next.id}/">Next week ${icon('arrow_forward')}</a>` : ''}
  </nav>` : ''}` : `
  ${cards}
  <div class="study-actions">
    <a id="details-link" class="primary" href="${id}/">View details ${icon('arrow_forward')}</a>
    <button data-scroll="history" class="js">${weeks.length === 1 ? 'All hypotheses' : `All ${weeks.length} hypotheses`} ${icon('arrow_downward')}</button>
  </div>`;
  const article = `${headline}${content}
  <script type="application/ld+json">${scriptJSON({'@context':'https://schema.org', url:canonical, ...schema})}</script>`;
  const post = `<header>${headline}</header>${cards}${requested ? tables.post : ''}`;
  return {article, image, imageUrl, canonical, description, post, media,
    archive: requested ? '' : weeks.map(archiveRow).join('\n'), issue: issue.href,
    title: (requested ? title + ' — ' + id : siteName) + ' — ' + new URL(site).hostname};
}
