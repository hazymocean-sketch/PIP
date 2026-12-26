import { sql } from "drizzle-orm";
import { MIN_SCORE } from "./curate";

/** AI finds from before the stricter checks that would not pass them today. `d` is the discoveries alias. */
export const weakSql = sql`d.status = 'new' and d.ai_generated and d.brief is not null and not d.is_demo and (
  coalesce(d.score, 0) < ${MIN_SCORE}
  or case when jsonb_typeof(d.brief->'entryPoints') = 'array' then jsonb_array_length(d.brief->'entryPoints') = 0 else true end
  or (coalesce(d.brief->>'stage', 'unknown') = 'unknown' and coalesce(d.brief->>'opening', '') = '')
  or d.brief->>'stage' = 'completed'
  or coalesce(d.brief->>'why', '') = ''
  or d.brief->>'why' ~* '\\m(no|not|without|lacks?|missing|unclear|unknown|unspecified|limited)\\M[^.]{0,60}\\m(information|details?|mention(ed)?|available|specified|stated|disclosed|provided|scope|handover|project type|interiors?|furniture)\\M')`;
