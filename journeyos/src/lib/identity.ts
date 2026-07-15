import { db } from "./db";
import { verifyJourneyToken } from "./token";
import { normalizeEmail, normalizePhone } from "./normalize";

/**
 * Deterministic identity resolution — spec §6.
 * Rule order:
 *  1. Signed journey token → link automatically
 *  2. Existing linked source ID → link automatically
 *  3. Normalized email exact match → link unless conflict
 *  4. Phone exact match → link unless conflict
 * Prohibited: IP, UA, name similarity, geography. Conflicts logged, never merged.
 */

export interface IdentitySignals {
  journeyToken?: string | null;
  email?: string | null;
  phone?: string | null;
  ghlContactId?: string | null;
  stripeCustomerId?: string | null;
  anonymousId?: string | null;
  isTest?: boolean;
  rawEventRef?: number | null;
}

async function personByIdentity(kind: string, value: string): Promise<string | null> {
  const r = await db().query(
    `SELECT person_id FROM identities WHERE kind=$1 AND value=$2`,
    [kind, value]
  );
  return r.rows[0]?.person_id ?? null;
}

async function linkIdentity(
  personId: string,
  kind: string,
  value: string,
  rule: string,
  evidence?: unknown
) {
  await db().query(
    `INSERT INTO identities (person_id, kind, value, link_rule, link_evidence)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (kind, value) DO NOTHING`,
    [personId, kind, value, rule, evidence ? JSON.stringify(evidence) : null]
  );
}

async function createPerson(email: string | null, phone: string | null, isTest: boolean): Promise<string> {
  // Guard against races on the partial unique email index.
  if (email) {
    const existing = await db().query(`SELECT id FROM people WHERE primary_email=$1`, [email]);
    if (existing.rows[0]) return existing.rows[0].id;
  }
  const r = await db().query(
    `INSERT INTO people (primary_email, primary_phone, is_test) VALUES ($1,$2,$3)
     ON CONFLICT DO NOTHING RETURNING id`,
    [email, phone, isTest]
  );
  if (r.rows[0]) return r.rows[0].id;
  const retry = email
    ? await db().query(`SELECT id FROM people WHERE primary_email=$1`, [email])
    : null;
  if (retry?.rows[0]) return retry.rows[0].id;
  throw new Error("createPerson: insert returned no row and no email to retry on");
}

async function logConflict(description: string, candidates: unknown) {
  await db().query(
    `INSERT INTO identity_conflicts (description, candidates) VALUES ($1,$2)`,
    [description, JSON.stringify(candidates)]
  );
}

/**
 * Resolve (and create/link if needed) the canonical person for a set of signals.
 * Returns person_id, or null when signals are insufficient or conflicted.
 */
export async function resolvePerson(s: IdentitySignals): Promise<string | null> {
  const email = normalizeEmail(s.email);
  const phone = normalizePhone(s.phone, process.env.DEFAULT_PHONE_PREFIX);
  const isTest = s.isTest ?? false;

  // Rule 1: signed journey token → the anonymous journey it names
  let tokenAnonId: string | null = null;
  if (s.journeyToken) {
    const t = verifyJourneyToken(s.journeyToken);
    if (t) tokenAnonId = t.anonymousId;
  }
  const anonId = tokenAnonId ?? s.anonymousId ?? null;

  // Rule 2: existing linked source IDs
  const bySource =
    (s.ghlContactId && (await personByIdentity("ghl_contact_id", s.ghlContactId))) ||
    (s.stripeCustomerId && (await personByIdentity("stripe_customer_id", s.stripeCustomerId))) ||
    (anonId && (await personByIdentity("anonymous_id", anonId))) ||
    null;

  // Rule 3/4: email / phone
  const byEmail = email ? await personByIdentity("email", email) : null;
  const byPhone = phone ? await personByIdentity("phone", phone) : null;

  // Conflict check: distinct people implied by different keys → log, do NOT merge (spec §6.3)
  const candidates = new Set([bySource, byEmail, byPhone].filter(Boolean) as string[]);
  if (candidates.size > 1) {
    await logConflict("identity keys point at multiple people", {
      by_source: bySource,
      by_email: byEmail,
      by_phone: byPhone,
      email,
      phone,
      ghl_contact_id: s.ghlContactId,
      stripe_customer_id: s.stripeCustomerId,
      anonymous_id: anonId,
      raw_event_ref: s.rawEventRef ?? null,
    });
    // Prefer the strongest existing link for read-consistency, but add NO new links.
    return bySource ?? byEmail ?? byPhone;
  }

  let personId = candidates.size === 1 ? [...candidates][0] : null;

  // Create person if unknown and we have at least a durable key
  if (!personId) {
    if (!email && !phone && !s.ghlContactId && !s.stripeCustomerId) return null; // anonymous only — no person yet
    personId = await createPerson(email, phone, isTest);
  }

  // Link every verified signal to the person (idempotent)
  const rule = tokenAnonId ? "journey_token" : bySource ? "source_id" : byEmail ? "email" : byPhone ? "phone" : "created";
  if (email) await linkIdentity(personId, "email", email, rule, { raw: s.rawEventRef });
  if (phone) await linkIdentity(personId, "phone", phone, rule, { raw: s.rawEventRef });
  if (s.ghlContactId) await linkIdentity(personId, "ghl_contact_id", s.ghlContactId, rule, { raw: s.rawEventRef });
  if (s.stripeCustomerId) await linkIdentity(personId, "stripe_customer_id", s.stripeCustomerId, rule, { raw: s.rawEventRef });
  if (anonId) await linkIdentity(personId, "anonymous_id", anonId, tokenAnonId ? "journey_token" : rule, { raw: s.rawEventRef });

  // Back-fill person_id onto this journey's prior anonymous events & touches
  if (anonId) {
    await db().query(
      `UPDATE events SET person_id=$1 WHERE anonymous_id=$2 AND person_id IS NULL`,
      [personId, anonId]
    );
    await db().query(
      `UPDATE touches SET person_id=$1 WHERE anonymous_id=$2 AND person_id IS NULL`,
      [personId, anonId]
    );
  }

  return personId;
}
