import process from "node:process";

import { z } from 'zod';
import { authenticatedClient, ApiError, dbError } from '@/lib/supabase/server';
import { logUnexpected } from '@/lib/server-log';
import { comparePostgresTime } from '@/lib/shared/postgres-time-order';

const uuid = z.uuid().transform(v => v.toLowerCase());
const time = z.iso.datetime({ offset: true }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/);
const rowSchema = z.object({
  id: uuid, intervention_id: uuid, client_id: uuid, description: z.string().min(10).max(4000),
  status: z.enum(['submitted', 'reviewing', 'resolved', 'declined']), resolution: z.string().max(4000),
  created_at: time, updated_at: time, terms_version: z.number().int().positive().nullable(),
});
const partySchema = z.object({
  case_id: uuid, intervention_id: uuid, reference: z.string().regex(/^INT-[0-9A-F]{6}$/), client_id: uuid.nullable(), client_name: z.string().nullable(),
  requested_by_name: z.string().nullable(), artisan_id: uuid.nullable(), artisan_name: z.string().nullable(),
});
const availabilitySchema = z.object({ state: z.enum(['not_completed', 'awaiting_payment', 'open', 'expired']), open_until: time.nullable(), requests_enabled: z.boolean() });
const fields = 'id,intervention_id,client_id,description,status,resolution,created_at,updated_at,terms_version';
const cursorSchema = z.object({ v: z.literal(1), actor: uuid, intervention: uuid.nullable(), at: time, id: uuid }).strict();
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

export async function GET(request: Request) {
  try {
    const { db, user } = await authenticatedClient(request);
    const actor = uuid.parse(user.id), params = new URL(request.url).searchParams;
    const parsed = uuid.nullable().safeParse(params.get('intervention_id'));
    if (request.url.length > 2048 || !parsed.success || [...params.keys()].some(k => !['intervention_id', 'cursor'].includes(k) || params.getAll(k).length !== 1)) {
      throw new ApiError(422, 'Paramètres invalides.');
    }
    const intervention = parsed.data;
    let cursor: z.infer<typeof cursorSchema> | null = null;
    if (params.has('cursor')) {
      try {
        const raw = params.get('cursor')!;
        if (!/^[A-Za-z0-9_-]{1,600}$/.test(raw)) throw Error();
        const bytes = Buffer.from(raw, 'base64url');
        if (bytes.toString('base64url') !== raw) throw Error();
        cursor = cursorSchema.parse(JSON.parse(bytes.toString('utf8')));
        if (cursor.actor !== actor || cursor.intervention !== intervention) throw Error();
      } catch { throw new ApiError(422, 'Curseur invalide. Rechargez le suivi.'); }
    }
    async function access(ids: string[]) {
      if (!ids.length) return;
      const result = await db.from('interventions').select('id').in('id', ids).limit(101);
      dbError(result.error);
      const rows = z.array(z.object({ id: uuid })).max(101).parse(result.data);
      if (rows.length !== ids.length || new Set(rows.map(r => r.id)).size !== ids.length || rows.some(r => !ids.includes(r.id))) {
        throw new ApiError(404, 'Dossier introuvable.');
      }
    }
    if (intervention) await access([intervention]);
    let query = db.from('warranty_cases').select(fields);
    if (intervention) query = query.eq('intervention_id', intervention);
    if (cursor) query = query.or(`created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id})`);
    const result = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(101);
    dbError(result.error);
    const rows = z.array(rowSchema).max(101).parse(result.data);
    let previous = cursor ? { at: cursor.at, id: cursor.id } : null;
    for (const row of rows) {
      if (intervention && row.intervention_id !== intervention) throw Error('Inconsistent dossier');
      if (previous) {
        const order = comparePostgresTime(row.created_at, previous.at);
        if (order > 0 || (order === 0 && row.id >= previous.id)) throw Error('Inconsistent order');
      }
      previous = { at: row.created_at, id: row.id };
    }
    let hasActive: boolean | null = null;
    if (intervention) {
      const active = await db.from('warranty_cases').select('id,intervention_id,status').eq('intervention_id', intervention).in('status', ['submitted', 'reviewing']).limit(2);
      dbError(active.error);
      const activeRows = z.array(z.object({ id: uuid, intervention_id: uuid, status: z.enum(['submitted', 'reviewing']) })).max(1).parse(active.data);
      if (activeRows.some(r => r.intervention_id !== intervention)) throw Error('Inconsistent active dossier');
      hasActive = activeRows.length === 1;
    }
    const gate = await db.rpc('warranty_requests_enabled');
    dbError(gate.error);
    const enabled = z.boolean().parse(gate.data);
    await access([...new Set([...(intervention ? [intervention] : []), ...rows.map(r => r.intervention_id)])]);
    const page = rows.slice(0, 100), last = page.at(-1);
    // p6.3 — for the administration only: which dossier, which client, which artisan. The command
    // answers an empty list to anyone else. A convenience: unreadable, the cases come without it.
    const parties = new Map<string, z.infer<typeof partySchema>>();
    if (page.length) {
      const read = await db.rpc('admin_warranty_parties', { p_case_ids: page.map(r => r.id) });
      const parsed = read.error ? null : z.array(partySchema).max(100).safeParse(read.data);
      if (parsed?.success) for (const party of parsed.data) parties.set(party.case_id, party);
    }
    const cases = page.map(row => {
      const party = parties.get(row.id);
      return party && party.intervention_id === row.intervention_id
        ? { ...row, intervention_reference: party.reference, client_name: party.client_name, requested_by_name: party.requested_by_name, artisan_id: party.artisan_id, artisan_name: party.artisan_name }
        : row;
    });
    // p6.9 — where the warranty of this dossier stands: not finished, awaiting the settlement, open
    // until a date, over. Same rule as the request itself; unreadable, the history comes without it.
    let availability: z.infer<typeof availabilitySchema> | null = null;
    if (intervention) {
      const read = await db.rpc('warranty_availability', { p_intervention_id: intervention });
      const parsed = read.error ? null : availabilitySchema.safeParse(read.data);
      if (parsed?.success) availability = parsed.data;
    }
    const next = rows.length > 100 && last ? Buffer.from(JSON.stringify({ v: 1, actor, intervention, at: last.created_at, id: last.id })).toString('base64url') : null;
    return Response.json({ cases, enabled: process.env.WARRANTY_REQUESTS_ENABLED === 'true' && enabled, next_cursor: next, has_active: hasActive, ...(availability ? { availability } : {}) }, { headers });
  } catch (error) {
    logUnexpected(error);
    const status = error instanceof ApiError ? error.status : 503;
    return Response.json({ error: error instanceof ApiError ? error.message : 'Le suivi n’a pas pu être vérifié. Réessayez.' }, { status, headers: { ...headers, ...(status === 503 ? { 'Retry-After': '2' } : {}) } });
  }
}
