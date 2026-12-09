import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mapPlaces } from '../../trip/js/data/sheet-v1-mapper.js';
import { ROWS, row, NO_ID_ROW, EMPTY_ROW, BLANK_FIRST_CATEGORY_ROW, H_KEYS as H } from '../fixtures/sheet-v1-rows.js';

let warn;
const stubWarn = () => (warn = mock.method(console, 'warn', () => {}));
afterEach(() => mock.restoreAll());

const one = (partial) => mapPlaces([row({ [H.id]: 'x1', [H.mustTry]: 'm', ...partial })])[0];

test('maps real-shaped rows into Places with fill-down category', () => {
  stubWarn();
  const ps = mapPlaces(ROWS);
  assert.equal(ps.length, 6);
  assert.deepEqual(ps.map((p) => p.category), ['Bánh mì', 'Bánh mì', 'Bánh đa', 'Khác', 'Khác', 'Khác']);
  const p = ps[0];
  assert.equal(p.id, 'p-001');
  assert.equal(p.name, 'bánh mì que');
  assert.equal(p.address, '39A Đinh Tiên Hoàng');
  assert.equal(p.note, '[Maps] Maps ghi số 39, không phải 39A');
  assert.equal(p.lat, 20.8607482);
  assert.equal(p.lng, 106.6823278);
  assert.equal(p.hours.kind, 'weekly');
  assert.equal(p.cost, null);
  assert.equal(ps[1].cost, '120k');
  assert.equal(ps[5].status, 'closed_permanently');
  assert.equal(warn.mock.callCount(), 0);
});

test('missing map gives null mapUrl/lat/lng; unknown hours preserved', () => {
  stubWarn();
  const p = mapPlaces(ROWS)[3];
  assert.equal(p.mapUrl, null);
  assert.equal(p.lat, null);
  assert.equal(p.lng, null);
  assert.equal(p.hours.kind, 'unknown');
});

test('mapUrl is trimmed', () => {
  assert.equal(one({ [H.map]: '  https://x/@1.5,2.5  ' }).mapUrl, 'https://x/@1.5,2.5');
});

test('empty category inherits from prior rows, including dropped ones', () => {
  stubWarn();
  const ps = mapPlaces([
    row({ [H.category]: 'Bánh đa', [H.mustTry]: 'a', [H.id]: 'a1' }),
    row({ [H.category]: 'Kem', [H.mustTry]: 'dropped' }), // no id → dropped
    row({ [H.mustTry]: 'b', [H.id]: 'b1' }),
  ]);
  assert.deepEqual(ps.map((p) => p.category), ['Bánh đa', 'Kem']);
});

test('first row with empty category yields empty string, no throw', () => {
  stubWarn();
  const [p] = mapPlaces([BLANK_FIRST_CATEGORY_ROW]);
  assert.equal(p.category, '');
  assert.equal(warn.mock.callCount(), 0);
});

test('stayMinutes: default, parse, invalid, clamp', () => {
  stubWarn();
  assert.equal(one({ [H.stay]: '' }).stayMinutes, 60);
  assert.equal(one({ [H.stay]: '90' }).stayMinutes, 90);
  assert.equal(one({ [H.stay]: 'abc' }).stayMinutes, 60);
  assert.equal(one({ [H.stay]: '10' }).stayMinutes, 30);
  assert.equal(one({ [H.stay]: '300' }).stayMinutes, 120);
  assert.equal(warn.mock.callCount(), 0);
});

test('status: empty/known are accepted, trimmed and lowercased', () => {
  stubWarn();
  assert.equal(one({ [H.status]: '' }).status, 'active');
  assert.equal(one({ [H.status]: ' Unverified ' }).status, 'unverified');
  assert.equal(one({ [H.status]: 'CLOSED_PERMANENTLY' }).status, 'closed_permanently');
  assert.equal(warn.mock.callCount(), 0);
});

test('unknown status falls back to active with one warning', () => {
  stubWarn();
  assert.equal(one({ [H.status]: 'weird' }).status, 'active');
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /x1/);
});

test('diversity key/label', () => {
  stubWarn();
  const a = one({ [H.category]: 'Bánh đa', [H.mustTry]: 'bánh đa cua' });
  assert.equal(a.diversityKey, 'Bánh đa');
  assert.equal(a.diversityLabel, 'Bánh đa');
  const k = one({ [H.category]: 'Khác', [H.mustTry]: '  mực đêm ' });
  assert.equal(k.diversityKey, 'Khác/mực đêm');
  assert.equal(k.diversityLabel, 'mực đêm');
});

test('row without id is dropped with one warning', () => {
  stubWarn();
  assert.deepEqual(mapPlaces([NO_ID_ROW]), []);
  assert.equal(warn.mock.callCount(), 1);
});

test('all-empty rows are skipped silently', () => {
  stubWarn();
  assert.deepEqual(mapPlaces([EMPTY_ROW, row({ [H.id]: '   ' })]), []);
  assert.equal(warn.mock.callCount(), 0);
});

test('missing Note/cost keys tolerated', () => {
  stubWarn();
  const p = mapPlaces([{ id: 'z', 'Must try': 'q' }])[0];
  assert.equal(p.note, '');
  assert.equal(p.cost, null);
  assert.equal(p.category, '');
  assert.equal(warn.mock.callCount(), 0);
});
