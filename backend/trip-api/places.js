// places.list: raw Places rows for the frontend mapper, with the Map column resolved to its URL.

function placesList_() {
  var sheet = placesSheet_();

  // Fill missing ids under the lock; skip taking the lock when nothing is missing.
  var first = readTable_(sheet);
  if (rowsMissingId_(first.headers, first.rows).length) {
    withScriptLock_(function () { fillMissingIds_(sheet); });
  }

  if (sheet.getLastRow() === 0) return { headers: [], rows: [], rev: rev_([[], []]) };
  var range = sheet.getDataRange();
  var display = range.getDisplayValues();
  var headers = display[0];
  var data = display.slice(1);

  var mapCol = headers.indexOf(PLACES_HEADER_MAP);
  var links = null;
  var formulas = null;
  if (mapCol !== -1 && data.length) {
    var mapRange = sheet.getRange(2, mapCol + 1, data.length, 1);
    links = mapRange.getRichTextValues();
    formulas = mapRange.getFormulas();
  }

  var rows = [];
  for (var i = 0; i < data.length; i++) {
    if (isBlankRow_(data[i])) continue;
    var row = data[i].slice();
    if (links) {
      var rich = links[i][0];
      row[mapCol] = pickMapValue_(rich ? rich.getLinkUrl() : null, formulas[i][0], row[mapCol]);
    }
    rows.push(row);
  }
  return { headers: headers, rows: rows, rev: rev_([headers, rows]) };
}

// Content digest: changes whenever any returned cell changes.
function rev_(content) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(content), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes);
}
