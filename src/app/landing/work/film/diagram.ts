/** The diagram's geometry, worked out once: demand is steep, so buyers carry most of the tax. */
const demandAt = (y: number) => 442.2 + 0.42 * y;
const supplyAt = (x: number, tax = 0) => 640 - tax - 0.8 * (x - 180);
const cross = (tax: number) => {
  const y = (640 - tax + 144 - 0.8 * 442.2) / (1 + 0.8 * 0.42);
  return { x: demandAt(y), y };
};
export const TAX = 180;
export const E0 = cross(0);
export const E1 = cross(TAX);
/** What sellers keep at the new quantity. */
export const SELLERS = supplyAt(E1.x);
export const AXIS = { left: 110, top: 60, right: 930, bottom: 560 };

const at = (value: number) => value.toFixed(1);
export const LINE = {
  demand: `M${at(demandAt(80))} 80 L${at(demandAt(530))} 530`,
  supply: `M320 ${at(supplyAt(320))} L850 ${at(supplyAt(850))}`,
  taxed: `M240 ${at(supplyAt(240, TAX))} L650 ${at(supplyAt(650, TAX))}`,
  ends: {
    demand: [demandAt(530) + 12, 540] as const,
    supply: [862, supplyAt(850) + 6] as const,
    taxed: [128, supplyAt(240, TAX) + 36] as const,
  },
};
