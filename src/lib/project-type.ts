/** Which fields a project form shows, by type of project. Pure, shared by the form and tests. */
export type TypeProfile = { operator: boolean; units: string | null; size: string };

export function profileFor(sector: string | null | undefined, sub?: string | null): TypeProfile {
  const hotel = sector === "hotels-resorts" || sub === "branded-residences" || sub === "serviced-apartments";
  if (hotel) return { operator: true, units: sub === "branded-residences" ? "Residences" : "Rooms / keys", size: "Project size" };
  switch (sector) {
    case "residential": return { operator: false, units: sub === "villas" ? "Villas" : "Units", size: "Built-up area" };
    case "office-commercial": return { operator: false, units: null, size: "Office area" };
    case "fnb-retail-leisure": return { operator: false, units: null, size: "Unit area" };
    case "healthcare": return { operator: false, units: "Beds", size: "Built-up area" };
    default: return { operator: false, units: null, size: "Project size" };
  }
}

/** Stock projects are grouped by handover year. A year can sit in two neighbouring ranges (2028 is in both). */
export const STOCK_PERIODS = [
  { value: "2027-2028", label: "2027 – 2028", from: 2027, to: 2028 },
  { value: "2028-2029", label: "2028 – 2029", from: 2028, to: 2029 },
  { value: "2029-2030", label: "2029 – 2030", from: 2029, to: 2030 },
  { value: "2030", label: "2030 +", from: 2030, to: 9999 },
] as const;
export const STOCK_FROM_YEAR = 2027;

/** The handover year in a free-text date ("Q4 2027", "opening 2028"); the last one when there are several. */
export function handoverYear(text: string | null | undefined): number | null {
  const all = text?.match(/\b20\d\d\b/g);
  return all ? Math.max(...all.map(Number)) : null;
}
export function inPeriod(text: string | null | undefined, period: string): boolean {
  const y = handoverYear(text);
  if (period === "unknown") return y === null;
  const p = STOCK_PERIODS.find((x) => x.value === period);
  return !p || (y !== null && y >= p.from && y <= p.to);
}
