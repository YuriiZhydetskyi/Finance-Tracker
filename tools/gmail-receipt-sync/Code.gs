/**
 * Finance Tracker: automatic import of receipts from Gmail and Google Drive.
 *
 * Runs in YOUR Google account, as a project you create at script.google.com.
 * It reads the messages under GMAIL_LABEL (plus, optionally, those matching
 * GMAIL_EXTRA_QUERY) and the files of up to two Drive folders, and posts each new
 * one to your Finance Tracker ingest endpoint, authenticated with your personal
 * token. The permissions it asks for are read-only and never leave Google.
 *
 * Nothing here is secret. Everything of yours lives in Script properties
 * (Project Settings -> Script properties), never in this file:
 *   INGEST_URL                https://<project-ref>.supabase.co/functions/v1/ingest-email-receipts
 *   INGEST_TOKEN              fte_... (created on the «Масовий імпорт» page of Finance Tracker)
 *   GMAIL_LABEL               the label to read, «Різні чеки» when not set
 *   GMAIL_EXTRA_QUERY         optional Gmail search for receipts the label misses,
 *                             for example: from:rewe.de has:attachment
 *   DRIVE_RECEIPTS_FOLDER_ID  optional folder with scanned receipts (id or link)
 *   DRIVE_PRODUCTS_FOLDER_ID  optional folder with photos of product labels (id or link)
 *   START_DATE                optional YYYY-MM-DD; older messages and files are never sent
 *
 * Run install() once, and again after changing this file or a property: it asks
 * for the permissions, creates the 5-minute trigger and performs a first sync.
 * uninstall() removes the trigger.
 *
 * Consumer accounts get 90 minutes of trigger runtime a day, which is 18 seconds
 * for each of the 288 runs. A run with nothing new only lists messages and files
 * (a few Google calls) and does not contact Finance Tracker at all.
 */

var TRIGGER_MINUTES = 5;
var MAX_DOCUMENTS_PER_RUN = 20;
var MAX_LISTED_MESSAGES = 200;
var MAX_LISTED_FILES = 500;
// Google stops a run after 6 minutes; the last document may take a while.
var MAX_RUN_MS = 4 * 60 * 1000;
// Remembered as handled this long. The limit is what makes «Повторити» in Finance
// Tracker work: after it the server is asked again about everything listed.
var KNOWN_MS = 60 * 60 * 1000;
var RETRY_FAILED_MS = 15 * 60 * 1000;
var LIMIT_PAUSE_MS = 60 * 60 * 1000;
// A file changed more recently than this may still be uploading.
var SETTLE_MS = 60 * 1000;
var MAX_FILE_BYTES = { receipts: 10 * 1024 * 1024, products: 15 * 1024 * 1024 };

var SOURCE_NAMES = ['gmail', 'drive-receipts', 'drive-products'];
var INGEST_URL_PATTERN =
  /^https:\/\/[a-z0-9]+\.supabase\.co\/functions\/v1\/ingest-email-receipts$/;
var TOKEN_PATTERN = /^fte_[A-Za-z0-9_-]{43}$/;
var FOLDER_ID_PATTERN = /^[A-Za-z0-9_-]{10,128}$/;

function syncReceipts() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    console.log('The previous run is still working.');
    return;
  }
  try {
    var config = readConfig_();
    var deadline = Date.now() + MAX_RUN_MS;
    var errors = [];
    // One broken source, such as a renamed label, must not stop the others.
    configuredSources_(config).forEach(function (source) {
      try {
        syncSource_(source, deadline);
      } catch (error) {
        errors.push(source.name + ': ' + error.message);
      }
    });
    if (errors.length > 0) throw new Error(errors.join('\n'));
  } finally {
    lock.releaseLock();
  }
}

function install() {
  readConfig_();
  uninstall();
  CacheService.getScriptCache().removeAll(SOURCE_NAMES.map(memoryKey_));
  ScriptApp.newTrigger('syncReceipts').timeBased().everyMinutes(TRIGGER_MINUTES).create();
  syncReceipts();
}

function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'syncReceipts') ScriptApp.deleteTrigger(trigger);
  });
}

function configuredSources_(config) {
  var sources = [gmailSource_(config)];
  if (config.receiptsFolderId) {
    sources.push(driveSource_(config, 'receipts', config.receiptsFolderId, 'ingest_drive_receipt'));
  }
  if (config.productsFolderId) {
    sources.push(driveSource_(config, 'products', config.productsFolderId, 'ingest_drive_product'));
  }
  return sources;
}

/**
 * A source lists items ({ id, key }), asks the server which of them are wanted
 * and sends one of them. `key` names one version of an item.
 */
function syncSource_(source, deadline) {
  var now = Date.now();
  var memory = loadMemory_(source.name);
  if (memory.pausedUntil > now) {
    console.log(source.name + ': paused until ' + new Date(memory.pausedUntil).toISOString());
    return;
  }

  var items = source.list();
  var hasNews = items.some(function (item) {
    return !(memory.failed[item.key] > now) && !(memory.knownUntil > now && memory.known[item.key]);
  });
  if (!hasNews) return;

  // Asking about everything costs the same single request as asking about the news.
  var wantedIds = {};
  try {
    source.findWanted(items).forEach(function (id) {
      wantedIds[id] = true;
    });
  } catch (error) {
    // A request that times out every 5 minutes would use up the daily runtime.
    memory.pausedUntil = now + RETRY_FAILED_MS;
    saveMemory_(source.name, memory);
    throw error;
  }
  memory.knownUntil = now + KNOWN_MS;
  memory.known = {};
  items.forEach(function (item) {
    if (!wantedIds[item.id]) memory.known[item.key] = 1;
  });
  var wanted = items.filter(function (item) {
    return wantedIds[item.id] && !(memory.failed[item.key] > now);
  });

  var sent = 0;
  try {
    while (sent < wanted.length && sent < MAX_DOCUMENTS_PER_RUN && Date.now() < deadline) {
      var item = wanted[sent];
      sent += 1;
      try {
        var result = source.send(item);
        memory.known[item.key] = 1;
        console.log(
          source.name +
            ' ' +
            item.id +
            ': ' +
            result.status +
            (result.reason ? ' (' + result.reason + ')' : ''),
        );
      } catch (error) {
        if (error.status === 401) throw error;
        if (error.status === 429) {
          memory.pausedUntil = Date.now() + LIMIT_PAUSE_MS;
          console.warn(source.name + ': ' + error.message + ' The rest waits.');
          return;
        }
        memory.failed[item.key] = Date.now() + RETRY_FAILED_MS;
        console.error(source.name + ' ' + item.id + ': ' + error.message);
      }
    }
  } finally {
    saveMemory_(source.name, memory);
  }
  if (sent < wanted.length) {
    console.log(source.name + ': ' + (wanted.length - sent) + ' more wait for the next run.');
  }
}

// ── What was already handled ────────────────────────────────────────────────
// CacheService may drop an entry at any time. That costs one extra request.

function memoryKey_(sourceName) {
  return 'handled:' + sourceName;
}

function loadMemory_(sourceName) {
  var stored = CacheService.getScriptCache().get(memoryKey_(sourceName));
  var memory = stored
    ? JSON.parse(stored)
    : { known: {}, failed: {}, knownUntil: 0, pausedUntil: 0 };
  var now = Date.now();
  Object.keys(memory.failed).forEach(function (key) {
    if (memory.failed[key] <= now) delete memory.failed[key];
  });
  return memory;
}

function saveMemory_(sourceName, memory) {
  try {
    CacheService.getScriptCache().put(memoryKey_(sourceName), JSON.stringify(memory), 21600);
  } catch (error) {
    console.warn('Could not remember handled items: ' + error.message);
  }
}

// ── Gmail ───────────────────────────────────────────────────────────────────

function gmailSource_(config) {
  return {
    name: 'gmail',
    list: function () {
      return listMessageIds_(config).map(function (id) {
        return { id: id, key: id };
      });
    },
    findWanted: function (items) {
      var ids = items.map(function (item) {
        return item.id;
      });
      return callIngest_(config, { op: 'pending', message_ids: ids }).wanted || [];
    },
    send: function (item) {
      var message = Gmail.Users.Messages.get('me', item.id, { format: 'raw' });
      // The advanced service returns `raw` already decoded into bytes.
      var raw =
        typeof message.raw === 'string' ? message.raw : Utilities.base64EncodeWebSafe(message.raw);
      return callIngest_(config, {
        op: 'ingest',
        message_id: item.id,
        internal_date: Number(message.internalDate),
        raw: raw,
      });
    },
  };
}

function listMessageIds_(config) {
  var after = config.startDate ? 'after:' + config.startDate.replace(/-/g, '/') : '';
  var ids = listMessagePages_({ labelIds: [findLabelId_(config.label)] }, after);
  if (config.extraQuery) {
    var extra = listMessagePages_({}, ('(' + config.extraQuery + ') ' + after).trim());
    ids = ids.concat(extra);
  }
  return ids.filter(function (id, index) {
    return ids.indexOf(id) === index;
  });
}

function listMessagePages_(filter, query) {
  var ids = [];
  var pageToken;
  do {
    var options = { maxResults: 100 };
    if (filter.labelIds) options.labelIds = filter.labelIds;
    if (query) options.q = query;
    if (pageToken) options.pageToken = pageToken;
    var page = Gmail.Users.Messages.list('me', options);
    (page.messages || []).forEach(function (message) {
      ids.push(message.id);
    });
    pageToken = page.nextPageToken;
  } while (pageToken && ids.length < MAX_LISTED_MESSAGES);
  return ids.slice(0, MAX_LISTED_MESSAGES);
}

function findLabelId_(name) {
  var labels = Gmail.Users.Labels.list('me').labels || [];
  for (var index = 0; index < labels.length; index += 1) {
    if (labels[index].name === name) return labels[index].id;
  }
  throw new Error('Gmail label not found: ' + name);
}

// ── Google Drive ────────────────────────────────────────────────────────────

function driveSource_(config, folder, folderId, ingestOp) {
  return {
    name: 'drive-' + folder,
    list: function () {
      return listDriveFiles_(folderId, config.startDate);
    },
    findWanted: function (items) {
      var files = items.map(function (item) {
        return { id: item.id, revision: item.revision, created_at: item.createdAt };
      });
      var answer = callIngest_(config, { op: 'drive_pending', folder: folder, files: files });
      if (answer.before_import_after > 0) {
        console.log(
          'drive-' +
            folder +
            ': not sent, created before the start date of the connection: ' +
            answer.before_import_after,
        );
      }
      return answer.wanted || [];
    },
    send: function (item) {
      var body = {
        op: ingestOp,
        file_id: item.id,
        revision: item.revision,
        name: item.name,
        created_at: item.createdAt,
        byte_size: item.size,
      };
      // Without content the server records the file as too large and stops asking.
      if (item.size <= MAX_FILE_BYTES[folder]) {
        var bytes = DriveApp.getFileById(item.id).getBlob().getBytes();
        if (bytes.length !== item.size)
          throw new Error('The file changed while it was being read.');
        body.content = Utilities.base64Encode(bytes);
      }
      return callIngest_(config, body);
    },
  };
}

/**
 * The newest MAX_LISTED_FILES files of a folder, oldest first: photos of one
 * product are neighbours, and Claude reads them in the order they were taken.
 */
function listDriveFiles_(folderId, startDate) {
  var query = "'" + folderId + "' in parents and trashed = false";
  if (startDate) query += " and createdTime >= '" + startDate + "T00:00:00'";
  var listed = [];
  var pageToken;
  do {
    var options = {
      q: query,
      orderBy: 'createdTime desc',
      pageSize: MAX_LISTED_FILES,
      fields:
        'nextPageToken,files(id,name,size,createdTime,modifiedTime,sha256Checksum,md5Checksum)',
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    };
    if (pageToken) options.pageToken = pageToken;
    var page = Drive.Files.list(options);
    listed = listed.concat(page.files || []);
    pageToken = page.nextPageToken;
  } while (pageToken && listed.length < MAX_LISTED_FILES);
  var settledBefore = Date.now() - SETTLE_MS;
  return listed
    .slice(0, MAX_LISTED_FILES)
    .map(function (file) {
      // The checksum identifies the content: it survives a rename and changes
      // when a new version replaces the file under the same id.
      var revision = file.sha256Checksum || file.md5Checksum || '';
      return {
        id: file.id,
        key: file.id + ':' + revision.slice(0, 16),
        revision: revision,
        name: file.name,
        size: Number(file.size || 0),
        createdAt: new Date(file.createdTime).getTime(),
        modifiedAt: new Date(file.modifiedTime).getTime(),
      };
    })
    .filter(function (file) {
      // Folders, shortcuts and Google Docs have no checksum; an upload that has
      // only started has no content.
      return file.revision && file.size > 0 && file.modifiedAt <= settledBefore;
    })
    .sort(function (a, b) {
      return a.createdAt - b.createdAt || compareText_(a.name, b.name) || compareText_(a.id, b.id);
    });
}

function compareText_(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ── Configuration and the ingest endpoint ───────────────────────────────────

function readConfig_() {
  var properties = PropertiesService.getScriptProperties();
  var read = function (name) {
    return (properties.getProperty(name) || '').trim();
  };
  var url = read('INGEST_URL');
  var token = read('INGEST_TOKEN');
  var startDate = read('START_DATE');
  if (!INGEST_URL_PATTERN.test(url)) {
    throw new Error(
      'INGEST_URL must be https://<project-ref>.supabase.co/functions/v1/ingest-email-receipts',
    );
  }
  if (!TOKEN_PATTERN.test(token)) {
    throw new Error('INGEST_TOKEN is missing or malformed. Create one in Finance Tracker.');
  }
  if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    throw new Error('START_DATE must look like 2026-10-26.');
  }
  return {
    url: url,
    token: token,
    label: read('GMAIL_LABEL') || 'Різні чеки',
    extraQuery: read('GMAIL_EXTRA_QUERY'),
    receiptsFolderId: readFolderId_('DRIVE_RECEIPTS_FOLDER_ID', read('DRIVE_RECEIPTS_FOLDER_ID')),
    productsFolderId: readFolderId_('DRIVE_PRODUCTS_FOLDER_ID', read('DRIVE_PRODUCTS_FOLDER_ID')),
    startDate: startDate,
  };
}

function readFolderId_(name, value) {
  if (!value) return '';
  var id = value.replace(/^.*\/folders\//, '').replace(/[/?#].*$/, '');
  if (!FOLDER_ID_PATTERN.test(id)) throw new Error(name + ' must be a Drive folder id or link.');
  return id;
}

function callIngest_(config, body) {
  var response = UrlFetchApp.fetch(config.url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + config.token },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
    followRedirects: false,
  });
  var status = response.getResponseCode();
  if (status !== 200) {
    var error = new Error(
      'Finance Tracker answered ' + status + ': ' + response.getContentText().slice(0, 200),
    );
    error.status = status;
    throw error;
  }
  return JSON.parse(response.getContentText());
}
