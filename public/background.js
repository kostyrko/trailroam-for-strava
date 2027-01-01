var DEBUG = false;
function log(msg, data) {
  if (DEBUG) console.log('[Trailroam:bg]', msg, data !== undefined ? data : '');
}

// Older versions saved the Strava heatmap cookies in this dynamic rule, which stays on
// disk. The app now uses a session rule, so remove the saved one on install or update.
var LEGACY_HEATMAP_RULE_ID = 1;

chrome.runtime.onInstalled.addListener(function (details) {
  chrome.declarativeNetRequest
    .updateDynamicRules({ removeRuleIds: [LEGACY_HEATMAP_RULE_ID] })
    .catch(function (error) {
      console.error('Could not remove the saved heatmap rule', error);
    });

  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  }
});

// The app sets this alarm when the user turns on the backup reminder. The badge shows that a
// backup is due while the app is closed. The app removes it once the user has answered.
var BACKUP_ALARM = 'trailroam-backup-reminder';
chrome.alarms.onAlarm.addListener(function (alarm) {
  if (alarm.name === BACKUP_ALARM) chrome.action.setBadgeText({ text: '!' });
});

var STORE_ACTIVITIES_TYPE = 'TRAILROAM_STORE_ACTIVITIES';

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || !message.type) return true;

  if (message.type === 'TRAILROAM_GET_SYNCED_IDS') {
    var appMsg = { type: 'TRAILROAM_GET_SYNCED_IDS', payload: {} };
    chrome.runtime.sendMessage(appMsg).then(function (response) {
      sendResponse(response || { syncedIds: [] });
    }).catch(function () {
      sendResponse({ syncedIds: [] });
    });
    return true;
  }

  if (message.type === 'TRAILROAM_GET_MISSING_ACTIVITIES') {
    var appMessage = { type: 'TRAILROAM_GET_MISSING_ACTIVITIES', payload: {} };
    chrome.runtime.sendMessage(appMessage).then(function (response) {
      sendResponse(response || { activityIds: [] });
    }).catch(function () {
      sendResponse({ activityIds: [] });
    });
    return true;
  }

  if (message.type === 'TRAILROAM_IMPORT') {
    var activities = message.activities || [];
    var routes = message.routes || [];
    log('Received TRAILROAM_IMPORT: ' + activities.length + ' activities, ' + routes.length + ' route results');

    var payload = {
      activities: activities,
      routes: routes,
      isFirstBatch: message.isFirstBatch !== false,
      isFinalBatch: message.isFinalBatch !== false,
      pause: message.pause,
      rateLimited: message.rateLimited,
      resumeList: message.resumeList
    };
    chrome.runtime.sendMessage({ type: STORE_ACTIVITIES_TYPE, payload: payload })
      .then(function (response) { sendResponse(response || { ok: false }); })
      .catch(function () { sendResponse({ ok: false }); });
    return true;
  }

  return true;
});
