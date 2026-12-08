// Google Apps Script backend for Trumpet Sheet Music Reader
// Deploy as Web App with: Execute as "Me", Who has access "Anyone".
//
// The frontend sends POST bodies as text/plain (JSON string) to avoid CORS preflight,
// so every request body is parsed from e.postData.contents.

var LOG_SHEET = 'PracticeLog';
var LOG_HEADERS = ['id', 'date', 'timestamp', 'songId', 'title', 'transpose', 'notes'];
var ANNO_SHEET = 'Annotations';
var ANNO_HEADERS = [
  'songId',
  'transpose',
  'measuresPerRow',
  'fingeringNoteIds',
  'octaveDownNoteIds',
  'updatedAt',
];

/**
 * Get (or create) a sheet with a header row. All columns are formatted as plain text so
 * Sheets never converts "2026-12-08" into a Date or "2" into a number.
 */
function getOrCreateSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  sheet.getRange(1, 1, sheet.getMaxRows(), headers.length).setNumberFormat('@');
  return sheet;
}

function getSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    logSheet: getOrCreateSheet_(ss, LOG_SHEET, LOG_HEADERS),
    annoSheet: getOrCreateSheet_(ss, ANNO_SHEET, ANNO_HEADERS),
  };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/** Normalize a cell to string; Date cells (from older rows) are formatted back. */
function cellText_(value, kind) {
  if (value instanceof Date) {
    if (kind === 'date') {
      return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    }
    return value.toISOString();
  }
  return value === null || value === undefined ? '' : String(value);
}

function parseIdList_(value) {
  if (!value) return [];
  try {
    var parsed = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (err) {
    return [];
  }
}

/** Append a row of strings into a range explicitly formatted as plain text. */
function appendTextRow_(sheet, values) {
  var rowIndex = sheet.getLastRow() + 1;
  if (rowIndex > sheet.getMaxRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), 50);
  }
  sheet
    .getRange(rowIndex, 1, 1, values.length)
    .setNumberFormat('@')
    .setValues([values]);
}

/** Data rows (without header). Returns [] when the sheet only has a header. */
function dataRows_(sheet, width) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, 1, lastRow - 1, width).getValues();
}

/** 1-based sheet row index of the first row whose column A equals key, or -1. */
function findRow_(sheet, width, key) {
  var rows = dataRows_(sheet, width);
  for (var i = 0; i < rows.length; i++) {
    if (cellText_(rows[i][0]) === String(key)) return i + 2;
  }
  return -1;
}

/**
 * GET: return all practice logs and annotations
 */
function doGet() {
  try {
    var sheets = getSheets_();

    var practiceLog = dataRows_(sheets.logSheet, LOG_HEADERS.length)
      .map(function (row) {
        return {
          id: cellText_(row[0]),
          date: cellText_(row[1], 'date'),
          timestamp: cellText_(row[2]),
          songId: cellText_(row[3]),
          title: cellText_(row[4]),
          transpose: Number(row[5]) || 0,
          notes: cellText_(row[6]),
        };
      })
      .filter(function (entry) {
        return entry.id;
      });

    var annotations = {};
    dataRows_(sheets.annoSheet, ANNO_HEADERS.length).forEach(function (row) {
      var songId = cellText_(row[0]);
      if (!songId) return;
      annotations[songId] = {
        transpose: Number(row[1]) || 0,
        measuresPerRow: cellText_(row[2]) || 'Auto',
        fingeringNoteIds: parseIdList_(row[3]),
        octaveDownNoteIds: parseIdList_(row[4]),
        updatedAt: cellText_(row[5]),
      };
    });

    return json_({ ok: true, practiceLog: practiceLog, annotations: annotations });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/**
 * POST: addLog | deleteLog | saveAnnotations
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json_({ ok: false, error: 'Empty request body' });
    }
    var payload = JSON.parse(e.postData.contents);
    var action = payload.action;

    lock.waitLock(20000);
    var sheets = getSheets_();

    if (action === 'addLog') {
      var entry = payload.entry;
      if (!entry || !entry.id || !entry.songId || !entry.date) {
        return json_({ ok: false, error: 'Invalid entry' });
      }
      // Idempotent: a retried upload must not create a duplicate row
      if (findRow_(sheets.logSheet, LOG_HEADERS.length, entry.id) === -1) {
        appendTextRow_(sheets.logSheet, [
          String(entry.id),
          String(entry.date),
          String(entry.timestamp || ''),
          String(entry.songId),
          String(entry.title || ''),
          String(Number(entry.transpose) || 0),
          String(entry.notes || '').slice(0, 200),
        ]);
      }
      return json_({ ok: true });
    }

    if (action === 'deleteLog') {
      if (!payload.id) {
        return json_({ ok: false, error: 'Missing id' });
      }
      var row = findRow_(sheets.logSheet, LOG_HEADERS.length, payload.id);
      if (row !== -1) {
        sheets.logSheet.deleteRow(row);
      }
      // Deleting something already gone is still a success
      return json_({ ok: true });
    }

    if (action === 'saveAnnotations') {
      var songId = payload.songId;
      var anno = payload.annotations;
      if (!songId || !anno) {
        return json_({ ok: false, error: 'Invalid data' });
      }
      var values = [
        String(songId),
        String(Number(anno.transpose) || 0),
        String(anno.measuresPerRow || 'Auto'),
        JSON.stringify(Array.isArray(anno.fingeringNoteIds) ? anno.fingeringNoteIds : []),
        JSON.stringify(Array.isArray(anno.octaveDownNoteIds) ? anno.octaveDownNoteIds : []),
        String(anno.updatedAt || new Date().toISOString()),
      ];
      var annoRow = findRow_(sheets.annoSheet, ANNO_HEADERS.length, songId);
      if (annoRow !== -1) {
        // Newer edit wins: ignore a delayed upload that is older than what is stored
        var stored = sheets.annoSheet.getRange(annoRow, 6).getValues()[0][0];
        var storedTime = new Date(cellText_(stored)).getTime();
        var incomingTime = new Date(values[5]).getTime();
        if (!isNaN(storedTime) && !isNaN(incomingTime) && storedTime > incomingTime) {
          return json_({ ok: true, skipped: 'older' });
        }
      }
      if (annoRow === -1) {
        appendTextRow_(sheets.annoSheet, values);
      } else {
        sheets.annoSheet
          .getRange(annoRow, 1, 1, values.length)
          .setNumberFormat('@')
          .setValues([values]);
      }
      return json_({ ok: true });
    }

    return json_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (ignore) {
      // lock was never acquired
    }
  }
}
