var syncId = Math.random().toString(36).slice(2, 8);
var DEBUG = false;

function log(msg, data) {
  if (DEBUG) console.log('[Trailroam:cs:' + syncId + ']', msg, data !== undefined ? data : '');
}

var urlParam = getUrlParam('trailroamSync') === 'true' ? 'sync' : getUrlParam('trailroamSyncMissing') === 'true' ? 'missing' : null;
if (urlParam) {
  var started = sessionStorage.getItem('trailroam_sync_active');
  log('urlParam=' + urlParam + ', sessionStorage started=' + started);
  if (started) {
    log('Aborting — sync already started by another context');
  } else {
    sessionStorage.setItem('trailroam_sync_active', '1');
    startSync();
  }
}

function startSync() {
  var isMissing = getUrlParam('trailroamSyncMissing') === 'true';
  if (isMissing) {
    document.title = 'Trailroam Sync';
    document.body.innerHTML =
      '<div style="font-family: system-ui, sans-serif; padding: 40px; text-align: center;">' +
      '<h1>Syncing missing routes to Trailroam</h1>' +
      '<p id="trailroam-sync-status">Getting list of activities needing routes...</p>' +
      '</div>';
    runMissingRoutesSync();
  } else {
    document.title = 'Trailroam Sync';
    document.body.innerHTML =
      '<div style="font-family: system-ui, sans-serif; padding: 40px; text-align: center;">' +
      '<h1>Syncing to Trailroam</h1>' +
      '<p id="trailroam-sync-status">Starting...</p>' +
      '</div>';
    runSync();
  }
}

function getUrlParam(name) {
  const params = new URLSearchParams(window.location.search);
  return params.get(name);
}

async function fetchActivityList(page, perPage) {
  var url = '/athlete/training_activities?new_activity_only=false&per_page=' + perPage + '&page=' + page;
  var response = await fetch(url, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
  if (response.status === 429) return rateLimit(response);
  if (!response.ok) return null;
  try {
    var data = await response.json();
    if (data && Array.isArray(data.models)) return data;
    if (Array.isArray(data)) return { models: data };
    return null;
  } catch { return null; }
}

async function fetchActivityRoute(activityId) {
  var url = '/api/v3/activities/' + activityId + '/streams?keys=latlng,altitude,distance,heartrate,velocity_smooth,temp,time&key_by_type=true';
  var response = await fetch(url);
  if (response.status === 429) return rateLimit(response);
  if (!response.ok) return null;
  return response.json();
}

function rateLimit(response) {
  var retry = response.headers.get('Retry-After');
  var time = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
  return { limited: true, retryAt: time > Date.now() && time <= 8640000000000000 ? time : 0 };
}

function pauseMessage(limit, action) {
  var when = limit.retryAt ? 'after ' + new Date(limit.retryAt).toLocaleString() : 'later';
  return 'Strava temporarily limited requests. Try “' + action + '” ' + when + '.';
}

async function runSync() {
  reportProgress('Fetching your activities from Strava...');
  try {
    var meta = await new Promise(function (resolve) {
      chrome.runtime.sendMessage({ type: 'TRAILROAM_GET_SYNCED_IDS' }, function (response) {
        resolve(response || {});
      });
    });
    var syncedIds = new Set(meta.syncedIds || []);
    var activities = [];
    var seen = 0;
    var total = Infinity;
    var perPage = 20;
    for (var page = 1; seen < total; page++) {
      var result = await fetchActivityList(page, perPage);
      if (result && result.limited) {
        await sendImport(activities, [], { pause: pauseMessage(result, 'Sync activities') + ' Then run “Sync missing routes”.', resumeList: true, rateLimited: true });
        return;
      }
      if (!result || !result.models.length) {
        if (!result || Number.isFinite(total)) {
          await sendImport(activities, [], { pause: 'Strava returned an incomplete activity list. Try “Sync activities” later, then run “Sync missing routes”.', resumeList: true });
          return;
        }
        break;
      }
      if (result.total != null) total = Number(result.total);
      seen += result.models.length;
      for (var activity of result.models) {
        if (!syncedIds.has(String(activity.id))) activities.push(activity);
      }
      // A partial import can have a synced first page but still lack older activities.
      if (!meta.resumeList && activities.length < seen &&
          (!Number.isFinite(total) || syncedIds.size + activities.length >= total)) break;
      reportProgress('Checking Strava activities (' + seen + (Number.isFinite(total) ? '/' + total : '') + ')...', seen, total);
    }
    await importRoutes(activities, activities.map(function (a) { return a.id; }));
  } catch (err) {
    syncFailed(err);
  }
}

async function runMissingRoutesSync() {
  reportProgress('Getting the list of activities that need routes...');
  try {
    var ids = await new Promise(function (resolve) {
      chrome.runtime.sendMessage({ type: 'TRAILROAM_GET_MISSING_ACTIVITIES' }, function (response) {
        resolve((response && response.activityIds) || []);
      });
    });
    await importRoutes([], ids);
  } catch (err) {
    syncFailed(err);
  }
}

async function importRoutes(activities, ids) {
  var routes = [];
  var concurrency = 3;
  var sent = 0;
  var routeCount = 0;
  if (ids.length) reportProgress('Downloading routes (0/' + ids.length + ')...', 0, ids.length);
  for (var k = 0; k < ids.length; k += concurrency) {
    var batch = ids.slice(k, k + concurrency);
    var results = await Promise.all(batch.map(fetchActivityRoute));
    var limit = null;
    for (var i = 0; i < results.length; i++) {
      var data = results[i];
      if (data && data.limited) {
        if (!limit || data.retryAt > limit.retryAt) limit = data;
        continue;
      }
      var hasGps = data && data.latlng && Array.isArray(data.latlng.data) && data.latlng.data.length;
      if (hasGps) routeCount++;
      routes.push({ activityId: batch[i], routeData: hasGps ? data : null });
    }
    if (limit || k + concurrency >= ids.length) {
      var paused = await sendImport(sent ? [] : activities, routes, {
        isFirstBatch: !sent,
        pause: limit ? pauseMessage(limit, 'Sync missing routes') : undefined,
        rateLimited: !!limit
      });
      if (!paused) {
        setStatus('Sync complete! ' + activities.length + ' new activities, ' + routeCount + ' routes. You can close this tab.');
      }
      return;
    }
    // Bound the size of the message to the background worker, even for long histories.
    if (routes.length >= 15) {
      await sendImport(sent ? [] : activities, routes, { isFirstBatch: !sent, isFinalBatch: false });
      sent += routes.length;
      routes = [];
    }
    var done = sent + routes.length;
    reportProgress('Downloading routes (' + done + '/' + ids.length + ')...', done, ids.length);
  }
  if (!await sendImport(activities, [], {})) setStatus('Nothing new to sync. You can close this tab.');
}

async function sendImport(activities, routes, options) {
  reportProgress('Sending data to TrailRoam...');
  var response = await chrome.runtime.sendMessage({
    type: 'TRAILROAM_IMPORT',
    activities: activities,
    routes: routes,
    isFirstBatch: true,
    isFinalBatch: true,
    ...options
  });
  if (options.isFinalBatch !== false) lastProgress = null;
  if (!response || !response.ok) throw new Error('Keep TrailRoam open and try again.');
  var pause = response.pause || options.pause;
  if (pause) setStatus(pause + ' Keep your local data.');
  return pause;
}

function syncFailed(err) {
  lastProgress = null;
  setStatus('Sync error: ' + err.message);
  // Let the app stop waiting. It may be closed, which is fine.
  chrome.runtime.sendMessage({ type: 'TRAILROAM_SYNC_DONE', payload: { message: err.message } }).catch(function () {});
}

/** The running step, for a TrailRoam page opened during the sync. Null once the sync has ended. */
var lastProgress = null;

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (message && message.type === 'TRAILROAM_GET_SYNC_PROGRESS') sendResponse(lastProgress);
});

/** Shows a running step here and in the app. Final messages use setStatus: the app knows the result. */
function reportProgress(label, done, total) {
  setStatus(label);
  var payload = { label: label };
  lastProgress = payload;
  if (total > 0 && Number.isFinite(total)) { payload.done = done; payload.total = total; }
  // The app may be closed; importing reports that on its own.
  Promise.resolve(chrome.runtime.sendMessage({ type: 'TRAILROAM_SYNC_PROGRESS', payload: payload })).catch(function () {});
}

function setStatus(msg) {
  var el = document.getElementById('trailroam-sync-status');
  if (el) el.textContent = msg;
}

