import test from 'node:test';
import assert from 'node:assert/strict';
import { foldText, filterPlaces, pickablePlaces, categoriesOf, knownIds, mustBadge } from '../../trip/js/ui/must-visit.js';
import { PLACES, place } from '../fixtures/places.js';

const cua = place({ id: 'm-1', category: 'Bánh đa', name: 'Bánh Đa Cua', hours: '06:00–22:00' });
const dong = { ...place({ id: 'm-2', category: 'Khác', name: 'đồ đồng', hours: '08:00–20:00' }), address: 'Đường Lê Lợi' };
const gone = place({ id: 'm-3', category: 'Nem', name: 'nem cũ', hours: 'Mở cả ngày', status: 'closed_permanently' });
const LIST = [cua, dong, gone, ...PLACES];

test('foldText removes diacritics (đ too), case and extra spaces', () => {
  assert.equal(foldText('  Bánh  ĐA cua '), 'banh da cua');
  assert.equal(foldText('Đường Lê Lợi'), 'duong le loi');
  assert.equal(foldText(null), '');
});

test('search is diacritics- and case-insensitive over dish, address and category', () => {
  assert.deepEqual(filterPlaces([cua, dong], { query: 'banh da cua' }).map((p) => p.id), ['m-1']);
  assert.deepEqual(filterPlaces([cua, dong], { query: 'BÁNH ĐA' }).map((p) => p.id), ['m-1']);
  assert.deepEqual(filterPlaces([cua, dong], { query: 'le loi' }).map((p) => p.id), ['m-2']);
  assert.deepEqual(filterPlaces([cua, dong], { query: 'khac' }).map((p) => p.id), ['m-2']);
  assert.deepEqual(filterPlaces([cua, dong], { query: '' }).map((p) => p.id), ['m-1', 'm-2']);
});

test('category chip filter combines with the search', () => {
  const nuoc = filterPlaces(PLACES, { category: 'Nước' });
  assert.ok(nuoc.length > 0 && nuoc.every((p) => p.category === 'Nước'));
  assert.deepEqual(filterPlaces(PLACES, { category: 'Nước', query: 'trung' }).map((p) => p.id), ['f-07']);
  assert.equal(filterPlaces(PLACES, { category: null }).length, PLACES.length);
});

test('closed_permanently places are not pickable; categories are unique in sheet order', () => {
  assert.ok(!pickablePlaces(LIST).some((p) => p.id === 'm-3'));
  const cats = categoriesOf(pickablePlaces(LIST));
  assert.deepEqual(cats.slice(0, 2), ['Bánh đa', 'Khác']);
  assert.equal(new Set(cats).size, cats.length);
  assert.ok(!cats.includes(''));
});

test('knownIds drops stale and duplicate ids, keeps order', () => {
  assert.deepEqual(knownIds(['zzz', 'f-02', 'm-1', 'f-02', 'm-3'], LIST), ['f-02', 'm-1']);
  assert.deepEqual(knownIds(null, LIST), []);
});

test('mustBadge shows placed/total, or nothing without must-visit places', () => {
  assert.equal(mustBadge({ mustVisit: { placed: 3, total: 3 } }), '⭐ 3/3');
  assert.equal(mustBadge({ mustVisit: { placed: 2, total: 3 } }), '⭐ 2/3');
  assert.equal(mustBadge({ mustVisit: { placed: 0, total: 0 } }), null);
  assert.equal(mustBadge({}), null);
});
