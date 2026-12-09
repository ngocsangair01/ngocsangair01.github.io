// setup.migrate: idempotent one-off sheet migration. Never overwrites a non-empty cell.

function setupMigrate_() {
  return withScriptLock_(function () {
    var sheet = placesSheet_();
    var before = readTable_(sheet);
    var addHeaders = migrationPlan_(before.headers, before.rows).addHeaders;
    if (addHeaders.length) {
      var startCol = sheet.getLastColumn() + 1;
      var extra = startCol + addHeaders.length - 1 - sheet.getMaxColumns();
      if (extra > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), extra);
      sheet.getRange(1, startCol, 1, addHeaders.length).setValues([addHeaders]);
    }

    var idsFilled = fillMissingIds_(sheet);

    var after = readTable_(sheet);
    var statusCol = after.headers.indexOf(PLACES_HEADER_STATUS);
    var updates = migrationPlan_(after.headers, after.rows).statusUpdates;
    for (var i = 0; i < updates.length; i++) {
      sheet.getRange(updates[i].row + 2, statusCol + 1).setValue(updates[i].value);
    }

    var ss = spreadsheet_();
    var createdTabs = [];
    if (ensureTab_(ss, TRIPS_SHEET, TRIPS_HEADERS)) createdTabs.push(TRIPS_SHEET);
    if (ensureTab_(ss, TRIP_STOPS_SHEET, TRIP_STOPS_HEADERS)) createdTabs.push(TRIP_STOPS_SHEET);

    return { addedHeaders: addHeaders, idsFilled: idsFilled, statusSet: updates.length, createdTabs: createdTabs };
  });
}

/** Creates the tab with its header row if missing (text-formatted columns). Returns true if created. */
function ensureTab_(ss, name, headers) {
  if (ss.getSheetByName(name)) return false;
  var sheet = ss.insertSheet(name);
  sheet.getRange(1, 1, sheet.getMaxRows(), headers.length).setNumberFormat('@');
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.setFrozenRows(1);
  return true;
}
