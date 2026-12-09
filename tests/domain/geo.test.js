import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLatLng, travelMinutes } from "../../trip/js/domain/geo.js";

const URL_172 =
  "https://www.google.com/maps/place/B%C3%A1nh+m%C3%AC+cay+H%E1%BA%A3i+Ph%C3%B2ng+-+Kh%C3%A1nh+N%E1%BA%A1p+(Nh%C3%A0+C%E1%BB%95)/@20.8480032,106.6854579,17z/data=!4m10!1m2!2m1!1zYsOhbmggbcOsIHF1ZSAxNzIgSMOgbmcgS8OqbmggSOG6o2kgUGjDsm5n!3m6!1s0x314a7bcd57a4cb41:0x684ce7b8397c8167!8m2!3d20.8481149!4d106.6852667!15sCipiw6FuaCBtw6wgcXVlIDE3MiBIw6BuZyBLw6puaCBI4bqjaSBQaMOybmdaLCIqYsOhbmggbcOsIHF1ZSAxNzIgaMOgbmcga8OqbmggaOG6o2kgcGjDsm5nkgENc2FuZHdpY2hfc2hvcJoBRENpOURRVWxSUVVOdlpFTm9kSGxqUmpsdlQyMUpORkpyYUZKTldFWmhWVEJzTTJWRk9YZFdSamswVVd0amQxTkdSUkFC4AEA-gEECAAQOw!16s%2Fg%2F11fngz15q3";

test("parseLatLng prefers !3d!4d over @", () => {
  assert.deepEqual(parseLatLng(URL_172), { lat: 20.8481149, lng: 106.6852667 });
});

test("parseLatLng takes the last !3d!4d pair", () => {
  assert.deepEqual(parseLatLng("x/data=!3d1.5!4d2.5!8m2!3d3.5!4d4.5"), { lat: 3.5, lng: 4.5 });
});

test("parseLatLng falls back to @ when no !3d!4d", () => {
  assert.deepEqual(parseLatLng("https://www.google.com/maps/@21.0285,105.8542,15z"), {
    lat: 21.0285,
    lng: 105.8542,
  });
});

test("parseLatLng returns null for null, empty, or no coordinates", () => {
  assert.equal(parseLatLng(null), null);
  assert.equal(parseLatLng(""), null);
  assert.equal(parseLatLng("https://example.com"), null);
});

test("travelMinutes: same point is just the buffer", () => {
  const p = { lat: 20.8, lng: 106.6 };
  assert.deepEqual(travelMinutes(p, p), { minutes: 10, estimated: true });
});

test("travelMinutes: a 1.0 km pair is 14 minutes", () => {
  const a = { lat: 20, lng: 106 };
  const b = { lat: 20 + 1 / 111.195, lng: 106 };
  assert.deepEqual(travelMinutes(a, b), { minutes: 14, estimated: true });
});

test("travelMinutes: null side uses the default and is not estimated", () => {
  const p = { lat: 20, lng: 106 };
  assert.deepEqual(travelMinutes(null, p), { minutes: 20, estimated: false });
  assert.deepEqual(travelMinutes(p, null), { minutes: 20, estimated: false });
  assert.deepEqual(travelMinutes(null, null), { minutes: 20, estimated: false });
});
