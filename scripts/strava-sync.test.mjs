import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../public/content-script.js', import.meta.url), 'utf8');

function simulate(fetch, metadata = {}) {
  const messages = [];
  const progress = [];
  const status = {};
  let listener;
  const context = {
    URLSearchParams, fetch,
    window: { location: { search: '' } },
    document: { getElementById: () => status },
    chrome: { runtime: { onMessage: { addListener(added) { listener = added; } }, sendMessage(message, callback) {
      if (callback) return callback(metadata);
      if (message.type === 'TRAILROAM_SYNC_PROGRESS') { progress.push(message.payload); return Promise.resolve(); }
      messages.push(message);
      return Promise.resolve({ ok: true });
    } } },
  };
  runInNewContext(script, context);
  const currentStep = () => {
    let answer;
    listener({ type: 'TRAILROAM_GET_SYNC_PROGRESS' }, {}, (value) => { answer = value; });
    return answer;
  };
  return { messages, progress, status, currentStep, ...context };
}

test('a list limit preserves the fetched page and postpones route requests', async () => {
  let calls = 0;
  const sync = simulate(async () => ++calls === 1
    ? Response.json({ models: [{ id: 1 }], total: 2 })
    : new Response(null, { status: 429 }));
  await sync.runSync();
  assert.equal(calls, 2);
  assert.equal(sync.messages[0].activities.length, 1);
  assert.equal(sync.messages[0].resumeList, true);
  assert.match(sync.status.textContent, /Sync activities.*later/);
});

test('older activities are imported beyond an already synced first page', async () => {
  const sync = simulate(async url => {
    if (url.includes('training_activities')) {
      return Response.json({ models: [{ id: url.endsWith('page=1') ? 2 : 1 }], total: 2 });
    }
    return Response.json({});
  }, { syncedIds: ['2'], resumeList: true });
  await sync.runSync();
  assert.equal(sync.messages[0].activities.length, 1);
  assert.equal(sync.messages[0].activities[0].id, 1);
});

test('a route limit keeps successful routes and stops after the current batch', async () => {
  let calls = 0;
  const sync = simulate(async () => ++calls === 16
    ? new Response(null, { status: 429, headers: { 'Retry-After': '3600' } })
    : Response.json({ latlng: { data: [[1, 2], [3, 4]] } }),
    { activityIds: Array.from({ length: 40 }, (_, i) => i) });
  await sync.runMissingRoutesSync();
  assert.equal(calls, 18);
  assert.equal(sync.messages[0].isFinalBatch, false);
  assert.equal(sync.messages[1].isFirstBatch, false);
  assert.equal(sync.messages[1].isFinalBatch, true);
  assert.equal(sync.messages[1].routes.length, 2);
  assert.equal(sync.messages[1].rateLimited, true);
  assert.match(sync.status.textContent, /Sync missing routes.*after/);
});

test('a sync can pass 3,000 activities when Strava continues serving data', async () => {
  const sync = simulate(async url => {
    if (!url.includes('training_activities')) return Response.json({});
    const start = (Number(new URL(url, 'https://www.strava.com').searchParams.get('page')) - 1) * 20;
    const models = Array.from({ length: Math.min(20, 3001 - start) }, (_, i) => ({ id: start + i }));
    return Response.json({ models, total: 3001 });
  });
  await sync.runSync();
  assert.equal(sync.messages.flatMap(m => m.activities).length, 3001);
  assert.equal(sync.messages.flatMap(m => m.routes).length, 3001);
  assert.equal(sync.messages.filter(m => m.isFinalBatch).length, 1);
  assert.match(sync.status.textContent, /Sync complete/);
});

test('a failed sync tells the app to stop waiting', async () => {
  const sync = simulate(async () => { throw new Error('offline'); });
  await sync.runSync();
  assert.equal(sync.messages[0].type, 'TRAILROAM_SYNC_DONE');
  assert.match(sync.messages[0].payload.message, /offline/);
  assert.match(sync.status.textContent, /offline/);
});

test('each stage is reported to the app with counts', async () => {
  const sync = simulate(async url => {
    if (!url.includes('training_activities')) return Response.json({});
    const page = Number(new URL(url, 'https://www.strava.com').searchParams.get('page'));
    return Response.json({ models: Array.from({ length: 5 }, (_, i) => ({ id: page * 5 + i })), total: 10 });
  });
  await sync.runSync();
  const labels = sync.progress.map(p => p.label);
  assert.match(labels[0], /Fetching your activities/);
  assert.ok(labels.includes('Checking Strava activities (5/10)...'));
  const routes = sync.progress.filter(p => p.label.startsWith('Downloading routes'));
  assert.deepEqual(routes.map(p => p.done), [0, 3, 6, 9]);
  assert.ok(routes.every(p => p.total === 10));
  // The app would show its banner again if the end of the sync were reported as progress.
  assert.ok(!labels.some(l => /complete/.test(l)));
});

test('a page opened during the sync can ask for the running step', async () => {
  const steps = [];
  const sync = simulate(async url => {
    if (url.includes('training_activities')) return Response.json({ models: [{ id: 1 }], total: 1 });
    steps.push(sync.currentStep());
    return Response.json({});
  });
  assert.equal(sync.currentStep(), null);
  await sync.runSync();
  assert.deepEqual({ ...steps[0] }, { label: 'Downloading routes (0/1)...', done: 0, total: 1 });
  assert.equal(sync.currentStep(), null);
});
