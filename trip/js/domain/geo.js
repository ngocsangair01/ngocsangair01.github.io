import {
  TRAVEL_BUFFER_MIN,
  SPEED_KMH,
  ROAD_FACTOR,
  NO_COORDS_TRAVEL_MIN,
} from "./config.js";

const EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Extract coordinates from a Google Maps URL. Prefers the last !3d<lat>!4d<lng>, falls back to @<lat>,<lng>. */
export function parseLatLng(url) {
  if (!url) return null;
  const pairs = [...url.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)];
  if (pairs.length) {
    const m = pairs[pairs.length - 1];
    return { lat: Number(m[1]), lng: Number(m[2]) };
  }
  const at = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  return at ? { lat: Number(at[1]), lng: Number(at[2]) } : null;
}

function haversineKm(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Estimated travel minutes between two points (road-factored straight line plus buffer, rounded up). */
export function travelMinutes(a, b) {
  if (!a || !b) return { minutes: NO_COORDS_TRAVEL_MIN, estimated: false };
  const minutes = Math.ceil(
    (haversineKm(a, b) * ROAD_FACTOR) / SPEED_KMH * 60 + TRAVEL_BUFFER_MIN,
  );
  return { minutes, estimated: true };
}
