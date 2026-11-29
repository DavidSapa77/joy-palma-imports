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
