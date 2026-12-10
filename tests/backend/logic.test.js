import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

// logic.js is an Apps Script file: plain globals, no Google services. Load it into a vm context.
const src = readFileSync(new URL('../../backend/trip-api/logic.js', import.meta.url), 'utf8');
const ctx = vm.createContext({});
vm.runInContext(src, ctx);
const L = ctx;

// Values created inside the vm context have foreign prototypes; normalise before deepEqual.
const plain = (x) => JSON.parse(JSON.stringify(x));

// The 7 headers of the live sheet (spec 5.3), before migration.
const REAL_HEADERS = ['Danh mục', 'Địa chỉ', 'Must try', 'Thời gian (mở đóng cửa hàng ngày)', 'Map', 'Note', 'Thiệt hại (2 người)'];
const MIGRATED_HEADERS = REAL_HEADERS.concat(['id', 'Ở lại (phút)', 'Trạng thái', 'Kiểu']);
const NOTE = REAL_HEADERS.indexOf('Note');

function realRow(address, note) {
  const r = REAL_HEADERS.map(() => '');
  r[1] = address;
  r[2] = 'món';
  r[NOTE] = note;
  return r;
}

// Note texts are representative of the rows named in the plan; the exact live wording is unverified.
const ROWS = [
  realRow('39A Đinh Tiên Hoàng', '[Maps] Maps ghi số 39, không phải 39A'),
  realRow('26A An Đà', 'Bị đóng vĩnh viễn'),
  realRow('15 Trần Nhật Duật', 'chưa chắc đúng quán'),
  realRow('1 Lê Lợi', 'Maps không tìm thấy'),
  realRow('2 Lê Lợi', 'Maps chỉ tới chỗ không phải quán'),
  realRow('3 Lê Lợi', ''),
];

// ---------- migrationPlan_ ----------

test('migrationPlan_ treats the extra unverified note phrases as unverified, case-insensitively', () => {
  const notes = ['Maps KHÔNG TÌM ĐƯỢC', 'Chưa xác minh địa chỉ', 'chưa Xác Nhận', 'Không có quán ở đây', 'Không Tìm Thấy'];
  const plan = plain(L.migrationPlan_(REAL_HEADERS, notes.map((n, i) => realRow(String(i), n))));
  assert.deepEqual(plan.statusUpdates, notes.map((_, row) => ({ row, value: 'unverified' })));
});

test('migrationPlan_ adds exactly the 4 missing columns on the real headers', () => {
  const plan = plain(L.migrationPlan_(REAL_HEADERS, ROWS));
  assert.deepEqual(plan.addHeaders, ['id', 'Ở lại (phút)', 'Trạng thái', 'Kiểu']);
});

test('migrationPlan_ adds nothing on already-migrated headers', () => {
  const rows = ROWS.map((r) => r.concat(['x', '', '', '']));
  assert.deepEqual(plain(L.migrationPlan_(MIGRATED_HEADERS, rows)).addHeaders, []);
});

test('migrationPlan_ only adds the columns that are missing', () => {
  const headers = REAL_HEADERS.concat(['id']);
  assert.deepEqual(plain(L.migrationPlan_(headers, [])).addHeaders, ['Ở lại (phút)', 'Trạng thái', 'Kiểu']);
});

test('migrationPlan_ adds only Kiểu to a v1-migrated sheet (v2, spec 2026-12-10)', () => {
  const headers = REAL_HEADERS.concat(['id', 'Ở lại (phút)', 'Trạng thái']);
  assert.deepEqual(plain(L.migrationPlan_(headers, [])).addHeaders, ['Kiểu']);
});

test('migrationPlan_ sets closed_permanently on An Đà and unverified on 15 Trần Nhật Duật', () => {
  const plan = plain(L.migrationPlan_(REAL_HEADERS, ROWS));
  assert.deepEqual(plan.statusUpdates, [
    { row: 1, value: 'closed_permanently' },
    { row: 2, value: 'unverified' },
    { row: 3, value: 'unverified' },
    { row: 4, value: 'unverified' },
  ]);
});

test('migrationPlan_ does not touch a row whose status is already set', () => {
  const rows = ROWS.map((r) => r.concat(['id', '', '']));
  const ST = MIGRATED_HEADERS.indexOf('Trạng thái');
  rows[1][ST] = 'active';
  rows[2][ST] = 'closed_permanently';
  const plan = plain(L.migrationPlan_(MIGRATED_HEADERS, rows));
  assert.deepEqual(plan.statusUpdates, [
    { row: 3, value: 'unverified' },
    { row: 4, value: 'unverified' },
  ]);
});

test('migrationPlan_ matches notes case-insensitively and across Unicode normalisation', () => {
  const rows = [realRow('a', 'BỊ ĐÓNG VĨNH VIỄN'), realRow('b', 'Chưa chắc'.normalize('NFD'))];
  assert.deepEqual(plain(L.migrationPlan_(REAL_HEADERS, rows)).statusUpdates, [
    { row: 0, value: 'closed_permanently' },
    { row: 1, value: 'unverified' },
  ]);
});

test('migrationPlan_ with no Note column plans no status updates', () => {
  assert.deepEqual(plain(L.migrationPlan_(['Map'], [['x']])).statusUpdates, []);
});

// ---------- extractHyperlinkUrl_ ----------

test('extractHyperlinkUrl_ reads the url from a ; separated formula', () => {
  assert.equal(L.extractHyperlinkUrl_('=HYPERLINK("https://x/y";"Xem bản đồ")'), 'https://x/y');
});

test('extractHyperlinkUrl_ reads the url from a , separated formula with spaces and lower case', () => {
  assert.equal(L.extractHyperlinkUrl_('=hyperlink( "https://x/y?a=1&b=2" , "Xem")'), 'https://x/y?a=1&b=2');
});

test('extractHyperlinkUrl_ unescapes doubled quotes inside the url', () => {
  assert.equal(L.extractHyperlinkUrl_('=HYPERLINK("https://x/""q""";"Xem")'), 'https://x/"q"');
});

test('extractHyperlinkUrl_ handles a single-argument formula', () => {
  assert.equal(L.extractHyperlinkUrl_('=HYPERLINK("https://x/y")'), 'https://x/y');
});

test('extractHyperlinkUrl_ returns null for non-hyperlink input', () => {
  assert.equal(L.extractHyperlinkUrl_(''), null);
  assert.equal(L.extractHyperlinkUrl_(null), null);
  assert.equal(L.extractHyperlinkUrl_('=SUM(A1:A2)'), null);
  assert.equal(L.extractHyperlinkUrl_('https://x/y'), null);
});

// ---------- pickMapValue_ ----------

test('pickMapValue_ prefers the rich-text link, then the formula url, then the raw value', () => {
  const f = '=HYPERLINK("https://f/";"Xem bản đồ")';
  assert.equal(L.pickMapValue_('https://link/', f, 'Xem bản đồ'), 'https://link/');
  assert.equal(L.pickMapValue_(null, f, 'Xem bản đồ'), 'https://f/');
  assert.equal(L.pickMapValue_('', '', 'https://raw/'), 'https://raw/');
  assert.equal(L.pickMapValue_(null, '', ''), '');
});

// ---------- isStaleTrip_ ----------

test('isStaleTrip_ is true for any status other than active', () => {
  assert.equal(L.isStaleTrip_({ status: 'abandoned' }), true);
  assert.equal(L.isStaleTrip_({ status: 'done' }), true);
  assert.equal(L.isStaleTrip_({ status: '' }), true);
  assert.equal(L.isStaleTrip_({ status: 'active' }), false);
});

// ---------- isoOk_ ----------

test('isoOk_ accepts ISO 8601 date-times with an offset', () => {
  assert.equal(L.isoOk_('2026-12-09T10:00:00+07:00'), true);
  assert.equal(L.isoOk_('2026-12-09T10:00+07:00'), true);
  assert.equal(L.isoOk_('2026-12-09T03:00:00.000Z'), true);
});

test('isoOk_ rejects non-strings, missing offsets and impossible dates', () => {
  assert.equal(L.isoOk_(''), false);
  assert.equal(L.isoOk_(null), false);
  assert.equal(L.isoOk_(1733713200000), false);
  assert.equal(L.isoOk_('2026-12-09'), false);
  assert.equal(L.isoOk_('2026-12-09T10:00:00'), false);
  assert.equal(L.isoOk_('2026-13-40T10:00:00+07:00'), false);
  assert.equal(L.isoOk_('hôm nay'), false);
});

// ---------- validateStopInput_ ----------

const STOP = { placeId: 'p-1', plannedArrive: '2026-12-09T10:00:00+07:00', plannedLeave: '2026-12-09T11:00:00+07:00' };

test('validateStopInput_ accepts a well-formed stop', () => {
  assert.equal(L.validateStopInput_(STOP), null);
});

test('validateStopInput_ rejects an empty placeId', () => {
  assert.equal(typeof L.validateStopInput_({ placeId: '' }), 'string');
  assert.equal(typeof L.validateStopInput_({ ...STOP, placeId: '' }), 'string');
});

test('validateStopInput_ rejects bad times and non-objects', () => {
  assert.equal(typeof L.validateStopInput_({ ...STOP, plannedArrive: 'x' }), 'string');
  assert.equal(typeof L.validateStopInput_({ ...STOP, plannedLeave: undefined }), 'string');
  assert.equal(typeof L.validateStopInput_(null), 'string');
  assert.equal(typeof L.validateStopInput_([]), 'string');
});

// ---------- payload validators ----------

test('validateCreatePayload_ accepts a valid create payload', () => {
  const p = { startAt: '2026-12-09T09:00:00+07:00', endAt: '2026-12-10T22:00:00+07:00', rest: { night: null }, stops: [STOP] };
  assert.equal(L.validateCreatePayload_(p), null);
});

test('validateCreatePayload_ rejects bad times, missing stops and a bad stop', () => {
  const ok = { startAt: '2026-12-09T09:00:00+07:00', endAt: '2026-12-10T22:00:00+07:00', rest: null, stops: [STOP] };
  assert.equal(typeof L.validateCreatePayload_({ ...ok, startAt: 'x' }), 'string');
  assert.equal(typeof L.validateCreatePayload_({ ...ok, endAt: '2026-12-09T08:00:00+07:00' }), 'string');
  assert.equal(typeof L.validateCreatePayload_({ ...ok, stops: [] }), 'string');
  assert.equal(typeof L.validateCreatePayload_({ ...ok, stops: [{ placeId: '' }] }), 'string');
  assert.equal(typeof L.validateCreatePayload_(null), 'string');
});

test('validateStopActionPayload_ checks tripId, seq, at and (for complete) cost', () => {
  const ok = { tripId: 't1', seq: 1, at: '2026-12-09T10:00:00+07:00' };
  assert.equal(L.validateStopActionPayload_(ok, false), null);
  assert.equal(L.validateStopActionPayload_({ ...ok, cost: null }, true), null);
  assert.equal(L.validateStopActionPayload_({ ...ok, cost: 120000 }, true), null);
  assert.equal(typeof L.validateStopActionPayload_({ ...ok, cost: -1 }, true), 'string');
  assert.equal(typeof L.validateStopActionPayload_({ ...ok, cost: '120k' }, true), 'string');
  assert.equal(typeof L.validateStopActionPayload_({ ...ok, tripId: '' }, false), 'string');
  assert.equal(typeof L.validateStopActionPayload_({ ...ok, seq: 0 }, false), 'string');
  assert.equal(typeof L.validateStopActionPayload_({ ...ok, seq: 1.5 }, false), 'string');
  assert.equal(typeof L.validateStopActionPayload_({ ...ok, at: '' }, false), 'string');
});

test('validateReplacePayload_ allows afterSeq 0 and an empty tail, rejects bad input', () => {
  assert.equal(L.validateReplacePayload_({ tripId: 't1', afterSeq: 0, stops: [] }), null);
  assert.equal(L.validateReplacePayload_({ tripId: 't1', afterSeq: 2, stops: [STOP] }), null);
  assert.equal(typeof L.validateReplacePayload_({ tripId: 't1', afterSeq: -1, stops: [] }), 'string');
  assert.equal(typeof L.validateReplacePayload_({ tripId: 't1', afterSeq: 1, stops: 'x' }), 'string');
  assert.equal(typeof L.validateReplacePayload_({ tripId: 't1', afterSeq: 1, stops: [{ placeId: '' }] }), 'string');
});

// ---------- rows helpers ----------

const STOP_HEADERS = ['tripId', 'seq', 'placeId', 'plannedArrive', 'plannedLeave', 'actualStartedAt', 'actualDoneAt', 'cost', 'source'];

test('rowsToObjects_ and objectToRow_ round-trip by header name', () => {
  const objs = plain(L.rowsToObjects_(['a', 'b'], [[1, 'x'], [2, 'y']]));
  assert.deepEqual(objs, [{ a: 1, b: 'x' }, { a: 2, b: 'y' }]);
  assert.deepEqual(plain(L.objectToRow_(['b', 'a', 'c'], { a: 1, b: 'x' })), ['x', 1, '']);
});

test('newStopRows_ numbers stops from startSeq and marks the first with firstSource', () => {
  const rows = plain(L.newStopRows_('t1', 3, [STOP, { ...STOP, placeId: 'p-2' }], 'user_override'));
  assert.deepEqual(rows, [
    { tripId: 't1', seq: 3, placeId: 'p-1', plannedArrive: STOP.plannedArrive, plannedLeave: STOP.plannedLeave, actualStartedAt: '', actualDoneAt: '', cost: '', source: 'user_override' },
    { tripId: 't1', seq: 4, placeId: 'p-2', plannedArrive: STOP.plannedArrive, plannedLeave: STOP.plannedLeave, actualStartedAt: '', actualDoneAt: '', cost: '', source: 'plan' },
  ]);
});

test('rowsMissingId_ lists non-blank rows without an id', () => {
  const headers = ['Must try', 'id'];
  const rows = [['a', 'p1'], ['b', ''], ['', ''], ['c', '  ']];
  assert.deepEqual(plain(L.rowsMissingId_(headers, rows)), [1, 3]);
  assert.deepEqual(plain(L.rowsMissingId_(['Must try'], rows)), []);
});

test('isBlankRow_ is true only when every cell is empty', () => {
  assert.equal(L.isBlankRow_(['', ' ', null]), true);
  assert.equal(L.isBlankRow_(['', 0]), false);
});

// ---------- rowsToDeleteForReplace_ ----------

test('rowsToDeleteForReplace_ selects this trip, seq > afterSeq, not yet done', () => {
  const rows = [
    { tripId: 't1', seq: 1, actualDoneAt: '2026-12-09T10:00:00+07:00' },
    { tripId: 't1', seq: 2, actualDoneAt: '' },
    { tripId: 't2', seq: 3, actualDoneAt: '' },
    { tripId: 't1', seq: '3', actualDoneAt: '' },
    { tripId: 't1', seq: 4, actualDoneAt: '2026-12-09T12:00:00+07:00' },
    { tripId: 't1', seq: 5, actualDoneAt: null },
  ];
  assert.deepEqual(plain(L.rowsToDeleteForReplace_(rows, 't1', 2)), [3, 5]);
  assert.deepEqual(plain(L.rowsToDeleteForReplace_(rows, 't1', 0)), [1, 3, 5]);
  assert.deepEqual(plain(L.rowsToDeleteForReplace_(rows, 'nope', 0)), []);
});

// ---------- lastCostByPlace_ ----------

test('lastCostByPlace_ takes the cost of the latest done stop per place, ignoring empty costs', () => {
  const rows = [
    { placeId: 'a', actualDoneAt: '2026-12-01T10:00:00+07:00', cost: 100000 },
    { placeId: 'a', actualDoneAt: '2026-12-05T10:00:00+07:00', cost: '150000' },
    { placeId: 'a', actualDoneAt: '2026-12-07T10:00:00+07:00', cost: '' },
    { placeId: 'b', actualDoneAt: '2026-12-02T10:00:00+07:00', cost: 0 },
    { placeId: 'c', actualDoneAt: '', cost: 50000 },
    { placeId: 'd', actualDoneAt: '2026-12-02T10:00:00+07:00', cost: null },
    // Offsets are compared as instants: 03:30Z is later than 10:00+07:00 (03:00Z).
    { placeId: 'e', actualDoneAt: '2026-12-02T10:00:00+07:00', cost: 1 },
    { placeId: 'e', actualDoneAt: '2026-12-02T03:30:00Z', cost: 2 },
  ];
  assert.deepEqual(plain(L.lastCostByPlace_(rows)), { a: 150000, b: 0, e: 2 });
});

// ---------- API shaping ----------

test('tripRowToApi_ parses restWindows JSON and tolerates junk', () => {
  const t = plain(L.tripRowToApi_({ tripId: 't1', restWindows: '{"night":null}', status: 'active' }));
  assert.deepEqual(t.restWindows, { night: null });
  assert.equal(plain(L.tripRowToApi_({ tripId: 't1', restWindows: 'not json' })).restWindows, null);
  assert.equal(plain(L.tripRowToApi_({ tripId: 't1', restWindows: '' })).restWindows, null);
});

test('stopRowToApi_ turns seq into a number and cost into number|null', () => {
  const s = plain(L.stopRowToApi_({ tripId: 't1', seq: '2', cost: '' }));
  assert.equal(s.seq, 2);
  assert.equal(s.cost, null);
  assert.equal(plain(L.stopRowToApi_({ tripId: 't1', seq: 1, cost: '120000' })).cost, 120000);
});
