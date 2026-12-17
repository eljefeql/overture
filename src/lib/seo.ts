/**
 * Server-side SEO helpers — lean Supabase REST reads for generateMetadata,
 * sitemap.ts, and robots.ts. Deliberately does NOT import supabase-js:
 * metadata runs on the server and only ever needs a couple of public columns
 * (show title / org name), so a plain fetch against the REST endpoint with
 * the anon key keeps it dependency-light. All public data, anon-readable
 * under existing RLS (orgs: all; shows: status != 'setup').
 *
 * Every helper degrades to null / [] when Supabase isn't configured (mock
 * mode) or on any error — callers fall back to generic strings.
 */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://overturestage.com";

const isConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

async function restFetch<T>(query: string): Promise<T | null> {
  if (!isConfigured) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${query}`, {
      headers: {
        apikey: SUPABASE_ANON_KEY!,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      // Metadata freshness: revalidate every 5 minutes.
      next: { revalidate: 300 },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

// ── Per-page metadata reads ─────────────────────────────────────────────

export async function getShowSeo(
  showId: string
): Promise<{ title: string; orgName: string | null; city: string | null; state: string | null } | null> {
  const rows = await restFetch<
    Array<{
      title: string;
      city: string | null;
      state: string | null;
      orgs: { name: string } | null;
    }>
  >(
    `shows?id=eq.${encodeURIComponent(showId)}&select=title,city,state,orgs(name)&limit=1`
  );
  const row = rows?.[0];
  if (!row) return null;
  return {
    title: row.title,
    orgName: row.orgs?.name ?? null,
    city: row.city,
    state: row.state,
  };
}

export async function getOrgSeo(
  orgId: string
): Promise<{ name: string; city: string | null; state: string | null } | null> {
  const rows = await restFetch<
    Array<{ name: string; city: string | null; state: string | null }>
  >(`orgs?id=eq.${encodeURIComponent(orgId)}&select=name,city,state&limit=1`);
  return rows?.[0] ?? null;
}

// ── Landing page reads ──────────────────────────────────────────────────

export type OpenAuditionCard = {
  id: string;
  title: string;
  showType: "musical" | "play" | "revue";
  auditionStart: string | null; // 'YYYY-MM-DD'
  city: string | null;
  state: string | null;
  orgName: string | null;
};

/**
 * Up to 4 open-audition shows for the landing-page strip, soonest audition
 * first. Same lean anon REST pattern as restFetch, plus a hard 3s timeout —
 * the landing page must never hang on this. Mock mode or ANY failure → []
 * (the section simply doesn't render).
 */
function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export async function getOpenAuditionCards(): Promise<OpenAuditionCard[]> {
  if (!isConfigured) return [];
  try {
    // Richer select carries the org's archived flag (migration 021) so
    // archived theatres never surface on the landing strip; pre-021 the
    // column doesn't exist, so fall back to the original select.
    const fetchCards = (select: string) =>
      fetch(
        // Only shows whose audition window hasn't passed (or has no dates
        // yet) — QA 2026-12-17: the strip was four eight-month-old shows.
        `${SUPABASE_URL}/rest/v1/shows?status=eq.auditions_open&select=${select}&or=(audition_end.gte.${yesterday()},and(audition_end.is.null,audition_start.gte.${yesterday()}),and(audition_end.is.null,audition_start.is.null))&order=audition_start.asc.nullslast&limit=4`,
        {
          headers: {
            apikey: SUPABASE_ANON_KEY!,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          },
          signal: AbortSignal.timeout(3000),
          next: { revalidate: 300 },
        }
      );
    let res = await fetchCards(
      "id,title,show_type,audition_start,city,state,orgs(name,is_archived)"
    );
    if (!res.ok) {
      res = await fetchCards(
        "id,title,show_type,audition_start,city,state,orgs(name)"
      );
    }
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{
      id: string;
      title: string;
      show_type: "musical" | "play" | "revue";
      audition_start: string | null;
      city: string | null;
      state: string | null;
      orgs: { name: string; is_archived?: boolean } | null;
    }>;
    if (!Array.isArray(rows)) return [];
    return rows.filter((r) => !r.orgs?.is_archived).map((r) => ({
      id: r.id,
      title: r.title,
      showType: r.show_type,
      auditionStart: r.audition_start,
      city: r.city,
      state: r.state,
      orgName: r.orgs?.name ?? null,
    }));
  } catch {
    return [];
  }
}

// ── Sitemap reads ───────────────────────────────────────────────────────

/** Shows with open auditions — the public audition pages worth indexing. */
export async function getOpenShowIds(): Promise<string[]> {
  const rows = await restFetch<Array<{ id: string }>>(
    `shows?status=eq.auditions_open&select=id&limit=500`
  );
  return rows?.map((r) => r.id) ?? [];
}

/** All theatre orgs — public theatre pages are anon-viewable. Archived
 *  theatres (migration 021) stay out of the sitemap; pre-021 the column
 *  doesn't exist, so fall back to the unfiltered read. */
export async function getOrgIds(): Promise<string[]> {
  const rows =
    (await restFetch<Array<{ id: string }>>(
      `orgs?select=id&is_archived=not.is.true&limit=500`
    )) ??
    (await restFetch<Array<{ id: string }>>(`orgs?select=id&limit=500`));
  return rows?.map((r) => r.id) ?? [];
}
