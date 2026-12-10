// Place kinds (sheet column `Kiểu`): parsing, inference from `Danh mục`, and meal helpers.
import { FILLING_KINDS } from './config.js';

const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, '');

// Normalised sheet label -> internal code.
const LABELS = {
  [norm('Ăn sáng')]: 'breakfast',
  [norm('Bữa no')]: 'meal',
  [norm('Ăn vặt')]: 'snack',
  [norm('Đồ uống')]: 'drink',
  [norm('Vui chơi')]: 'fun',
  [norm('Ăn đêm')]: 'late',
};

// Normalised category -> kinds, used when `Kiểu` is empty. Other categories count as snacks.
const BY_CATEGORY = {
  [norm('Bún')]: ['meal'],
  [norm('Bánh đa')]: ['meal'],
  [norm('Nem')]: ['meal'],
  [norm('Bánh mì')]: ['breakfast', 'snack'],
  [norm('Nước')]: ['drink'],
  [norm('Bánh bèo')]: ['snack'],
  [norm('Khác')]: ['snack'],
};
const FALLBACK = ['snack'];

/** 'Ăn sáng, Ăn vặt' -> {kinds: ['breakfast', 'snack'], invalid: []}; unknown parts are returned in invalid. */
export function parseKinds(raw) {
  const kinds = [];
  const invalid = [];
  for (const part of String(raw ?? '').split(',')) {
    if (!norm(part)) continue;
    const code = LABELS[norm(part)];
    if (!code) invalid.push(part.trim());
    else if (!kinds.includes(code)) kinds.push(code);
  }
  return { kinds, invalid };
}

/** Kinds implied by a category when the sheet gives none. */
export const inferKinds = (category) => [...(BY_CATEGORY[norm(category)] ?? FALLBACK)];

/** A place's kinds; places mapped before v2 (no kinds) fall back to their category. */
export const kindsOf = (place) => (place?.kinds?.length ? place.kinds : inferKinds(place?.category));

/** First of `slotKinds` (preference order) the place offers: {kind, rank} or null. */
export function matchKind(place, slotKinds) {
  const own = kindsOf(place);
  const rank = slotKinds.findIndex((k) => own.includes(k));
  return rank === -1 ? null : { kind: slotKinds[rank], rank };
}

/** The place is usually a "bữa no" (primary kind breakfast / meal / late). */
export const isFillingPlace = (place) => FILLING_KINDS.includes(kindsOf(place)[0]);

/** The place offers nothing lighter than a full meal (no snack / drink / fun kind). */
export const isMealOnly = (place) => kindsOf(place).every((k) => FILLING_KINDS.includes(k));
