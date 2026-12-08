/**
 * Short lead time for a project in the Projects list:
 *  - it came from a discovery the AI flagged short-lead (construction ≥50% or opening within ~3 months), or
 *  - its expected completion is an exact month/date within the next ~3 months (vague dates like "Q1 2027" don't count).
 */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const SHORT_LEAD_WINDOW_DAYS = 92;

/** Parse "2027-01", "2027-01-15", "Jan 2027", "January 2027", "15 Jan 2027", "01/2027" → epoch ms (month-only = end of month). */
export function parseCompletion(text: string | null | undefined): number | null {
  if (!text) return null;
  const t = text.trim().toLowerCase();
  let m = t.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (m) return m[3] ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : Date.UTC(+m[1], +m[2], 0);
  m = t.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return Date.UTC(+m[2], +m[1], 0);
  m = t.match(/^(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/);
  if (m && MONTHS.includes(m[2])) {
    const mi = MONTHS.indexOf(m[2]);
    return m[1] ? Date.UTC(+m[3], mi, +m[1]) : Date.UTC(+m[3], mi + 1, 0);
  }
  return null;
}

export function projectShortLead(p: { fromDiscovery?: boolean | null; discoveryReason?: string | null; expectedCompletion?: string | null }, today = new Date()) {
  if (p.fromDiscovery) return { yes: true, reason: p.discoveryReason || "Flagged short lead time in Discover" };
  const when = parseCompletion(p.expectedCompletion);
  if (when !== null) {
    const days = (when - today.getTime()) / 864e5;
    if (days >= -15 && days <= SHORT_LEAD_WINDOW_DAYS) return { yes: true, reason: `Completion ${p.expectedCompletion} — within 3 months` };
  }
  return { yes: false, reason: null as string | null };
}
