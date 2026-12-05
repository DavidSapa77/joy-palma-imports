import type { UnitOfMeasure } from "@prisma/client";

/** Display names for units of measure (DATABASE_MODEL §3). */
export const UNIT_LABELS: Readonly<Record<UnitOfMeasure, string>> = {
  PIECE: "Piece",
  PACK: "Pack",
  CARTON: "Carton",
  DOZEN: "Dozen",
  KG: "kg",
  LITRE: "Litre",
  METRE: "Metre",
  SET: "Set",
  PAIR: "Pair",
};

/** Every unit of measure, in the order the form lists them. */
export const UNITS = Object.keys(UNIT_LABELS) as [UnitOfMeasure, ...UnitOfMeasure[]];

const PLURALS: Readonly<Record<UnitOfMeasure, string>> = {
  PIECE: "pieces",
  PACK: "packs",
  CARTON: "cartons",
  DOZEN: "dozen",
  KG: "kg",
  LITRE: "litres",
  METRE: "metres",
  SET: "sets",
  PAIR: "pairs",
};

/** "0 pieces", "1 piece", "12 cartons", "3 kg". */
export function formatQuantity(quantity: number, unit: UnitOfMeasure): string {
  const word = quantity === 1 ? UNIT_LABELS[unit].toLowerCase() : PLURALS[unit];
  return `${quantity.toLocaleString("en-GB")} ${word}`;
}
