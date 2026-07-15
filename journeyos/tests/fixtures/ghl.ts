/**
 * GHL contact-create webhook body factory — shape matched to what
 * src/app/api/webhooks/ghl/route.ts reads:
 *   body.webhookId (source_event_id), body.type, body.timestamp,
 *   body.contact.{id,email,phone,customFields[]} where customFields
 *   carries the journey token as {key:"aj_token", value:<token>}.
 */

let seq = 0;
const uid = (prefix: string) =>
  `${prefix}_t${(++seq).toString().padStart(4, "0")}${Math.random().toString(36).slice(2, 8)}`;

export interface GhlCustomField {
  id?: string;
  key: string;
  value: string;
}

export interface GhlContactCreateOverrides {
  webhookId?: string;
  type?: string;
  timestamp?: string;
  contactId?: string;
  email?: string | null;
  phone?: string | null;
  firstName?: string;
  lastName?: string;
  source?: string;
  /** Journey token — placed in customFields as {key:"aj_token", value}. Omit for token-less registration. */
  token?: string | null;
  extraCustomFields?: GhlCustomField[];
  /** Merged into the top-level body last. */
  body?: Record<string, unknown>;
}

export function ghlContactCreate(o: GhlContactCreateOverrides = {}) {
  const customFields: GhlCustomField[] = [
    ...(o.token != null ? [{ id: uid("cf"), key: "aj_token", value: o.token }] : []),
    ...(o.extraCustomFields ?? []),
  ];
  return {
    type: o.type ?? "ContactCreate",
    webhookId: o.webhookId ?? uid("wh"),
    timestamp: o.timestamp ?? new Date().toISOString(),
    locationId: "loc_test",
    contact: {
      id: o.contactId ?? uid("ghl"),
      email: o.email === undefined ? "lead@example.com" : o.email,
      phone: o.phone === undefined ? "+15551234567" : o.phone,
      firstName: o.firstName ?? "Test",
      lastName: o.lastName ?? "Lead",
      source: o.source ?? "webinar registration form",
      customFields,
    },
    ...o.body,
  };
}
