// SYS-09 — execution of an APPROVED data erasure request, at application level.
//
// The request table (data_request_private.requests) only accepts execution_state = 'not_started' and
// is not writable from here, so the execution is recorded in the immutable platform journal:
// platform_audit, action `account_erasure_executed`, target = the request's support ticket, details =
// { request_id, account_id, steps, kept }. A request is « executed » when such a row exists.
//
// Roles covered: « particulier », artisan and manager. An administrator account is never erased from
// the application. What is erased or anonymised:
//   profile identity and phone · saved addresses, archived ones included · free text written by the account (dossier
//   descriptions and addresses of dossiers without any payment, messages, support messages and
//   subjects, review text, warranty descriptions) · booking drafts · notifications and preferences ·
//   photos and files of dossiers without payment · the sign-in identity (e-mail replaced, account
//   disabled, sessions revoked).
// An artisan also loses approval, availability, planning, the files of the credentials and — when no
// accepted quote names the company — the company details. A manager leaves the organisations they
// do not own (an owner must transfer ownership first).
// What is KEPT, because accounting and tax rules require it: payments, invoices and credit notes,
// accepted quotes, and the dossiers that gave rise to a payment (with their documents). The audit
// journals are kept too (they hold identifiers and action codes, no free text).
//
// Every step is attempted independently and reported: a step that the database refuses is listed as
// « non effectué » with its reason, never silently skipped. The sign-in identity is disabled last.
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const ERASURE_ACTION = "account_erasure_executed";
export const ERASURE_TARGET_KIND = "support_ticket";
export const ERASED_TEXT = "Contenu effacé à la demande du titulaire du compte.";
export const ERASED_NAME = "Compte effacé";
export const CONFIRMATION_WORD = "EFFACER";
/** Dossier statuses that are closed for good: an erasure never runs over work in progress. */
const TERMINAL_STATUSES = ["paid", "cancelled"];

export type StepStatus = "done" | "kept" | "failed" | "none";
export type ErasureStep = { key: string; label: string; status: StepStatus; count: number; detail?: string };
export type ErasureExecution = { request_id: string; executed_at: string; executed_by: string | null; steps: ErasureStep[] };
export type ErasurePlan = {
  account_role: string;
  eligible: boolean;
  /** Why the execution is refused for now (empty when eligible). */
  blockers: string[];
  counts: { addresses: number; interventions_open: number; interventions_kept: number; interventions_erasable: number };
};

type Db = SupabaseClient;
const count = (value: number | null | undefined) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0);

/** Executions already recorded for these tickets, keyed by request id. Throws when the journal is unreadable. */
export async function readExecutions(admin: Db, ticketIds: string[]): Promise<Map<string, ErasureExecution>> {
  const found = new Map<string, ErasureExecution>();
  if (!ticketIds.length) return found;
  const result = await admin.from("platform_audit").select("actor_id,target_id,details,created_at")
    .eq("action", ERASURE_ACTION).eq("target_kind", ERASURE_TARGET_KIND).in("target_id", ticketIds).order("id", { ascending: true }).limit(1000);
  if (result.error || !Array.isArray(result.data)) throw new Error("erasure journal unavailable");
  for (const row of result.data) {
    const details = (row.details ?? {}) as { request_id?: unknown; steps?: unknown };
    if (typeof details.request_id !== "string" || found.has(details.request_id)) continue;
    found.set(details.request_id, { request_id: details.request_id, executed_at: row.created_at as string, executed_by: (row.actor_id as string | null) ?? null, steps: Array.isArray(details.steps) ? (details.steps as ErasureStep[]) : [] });
  }
  return found;
}

/** Dossiers of the account that carry a financial record (kept) — any payment, or any quote that was
 *  accepted one day: closing a dossier rejects its accepted quote, which stays a commercial record. */
async function financialInterventionIds(admin: Db, interventionIds: string[]): Promise<Set<string>> {
  const kept = new Set<string>();
  if (!interventionIds.length) return kept;
  const quotes = await admin.from("quotes").select("id,intervention_id,status,accepted_at").in("intervention_id", interventionIds).limit(5000);
  if (quotes.error) throw new Error("quotes unavailable");
  const quoteToIntervention = new Map<string, string>();
  for (const quote of quotes.data ?? []) {
    quoteToIntervention.set(quote.id as string, quote.intervention_id as string);
    if (quote.status === "accepted" || quote.accepted_at) kept.add(quote.intervention_id as string);
  }
  if (quoteToIntervention.size) {
    const payments = await admin.from("payments").select("quote_id").in("quote_id", [...quoteToIntervention.keys()]).limit(5000);
    if (payments.error) throw new Error("payments unavailable");
    for (const payment of payments.data ?? []) { const id = quoteToIntervention.get(payment.quote_id as string); if (id) kept.add(id); }
  }
  const invoices = await admin.from("platform_invoices").select("intervention_id").in("intervention_id", interventionIds).limit(5000);
  if (invoices.error) throw new Error("invoices unavailable");
  for (const invoice of invoices.data ?? []) if (typeof invoice.intervention_id === "string") kept.add(invoice.intervention_id);
  return kept;
}

/** Facts read by public.account_erasure_scope (private schemas, cross-table counts). */
type Facts = { payment_customer: boolean; connected_account: boolean; owned_organizations: string[]; memberships: number; artisan_open_missions: number; artisan_financial_records: boolean; team_members: number };
type Scope = { role: string; interventions: { id: string; status: string; site_id: string | null }[]; kept: Set<string>; addresses: number; facts: Facts };
async function readScope(admin: Db, accountId: string): Promise<Scope | null> {
  const profile = await admin.from("profiles").select("id,role").eq("id", accountId).maybeSingle();
  if (profile.error) throw new Error("profile unavailable");
  if (!profile.data) return null;
  const [interventions, addresses, facts] = await Promise.all([
    admin.from("interventions").select("id,status,site_id").eq("client_id", accountId).limit(5000),
    admin.from("client_addresses").select("id").eq("user_id", accountId).limit(500),
    admin.rpc("account_erasure_scope", { p_account: accountId }),
  ]);
  if (interventions.error || addresses.error || facts.error || !facts.data) throw new Error("account scope unavailable");
  const rows = (interventions.data ?? []) as { id: string; status: string; site_id: string | null }[];
  const read = facts.data as Partial<Facts>;
  return {
    role: profile.data.role as string,
    interventions: rows,
    kept: await financialInterventionIds(admin, rows.map(row => row.id)),
    addresses: (addresses.data ?? []).length,
    facts: {
      payment_customer: read.payment_customer === true, connected_account: read.connected_account === true,
      owned_organizations: Array.isArray(read.owned_organizations) ? read.owned_organizations.filter((name): name is string => typeof name === "string") : [],
      memberships: count(read.memberships), artisan_open_missions: count(read.artisan_open_missions),
      artisan_financial_records: read.artisan_financial_records === true, team_members: count(read.team_members),
    },
  };
}

function planOf(scope: Scope, accountId: string, actorId: string): ErasurePlan {
  const open = scope.interventions.filter(row => !TERMINAL_STATUSES.includes(row.status));
  const blockers: string[] = [];
  if (accountId === actorId) blockers.push("Vous ne pouvez pas exécuter l’effacement de votre propre compte.");
  if (!["client", "artisan", "manager"].includes(scope.role)) blockers.push("Le compte d’un administrateur ne s’efface pas depuis l’application : retirez d’abord son rôle d’administration.");
  if (open.length) blockers.push(`${open.length} dossier${open.length > 1 ? "s" : ""} de ce compte ${open.length > 1 ? "sont" : "est"} encore en cours ou non réglé${open.length > 1 ? "s" : ""} : clôturez ou annulez d’abord ${open.length > 1 ? "ces dossiers" : "ce dossier"} (un administrateur peut clôturer un dossier avec un motif).`);
  const { facts } = scope;
  if (scope.role === "artisan" && facts.artisan_open_missions) blockers.push(`${facts.artisan_open_missions} mission${facts.artisan_open_missions > 1 ? "s" : ""} attribuée${facts.artisan_open_missions > 1 ? "s" : ""} à cet artisan ${facts.artisan_open_missions > 1 ? "sont" : "est"} encore en cours ou non réglée${facts.artisan_open_missions > 1 ? "s" : ""} : terminez ou clôturez d’abord ${facts.artisan_open_missions > 1 ? "ces missions" : "cette mission"}.`);
  if (scope.role === "artisan" && facts.team_members) blockers.push(`Cet artisan dirige une équipe qui compte encore ${facts.team_members} membre${facts.team_members > 1 ? "s" : ""} : retirez-les d’abord de l’équipe.`);
  if (facts.owned_organizations.length) blockers.push(`Ce compte est propriétaire de l’organisation « ${facts.owned_organizations.join(" », « ")} » : la propriété doit d’abord être transférée à un autre membre.`);
  const kept = scope.interventions.filter(row => scope.kept.has(row.id)).length;
  return { account_role: scope.role, eligible: blockers.length === 0, blockers, counts: { addresses: scope.addresses, interventions_open: open.length, interventions_kept: kept, interventions_erasable: scope.interventions.filter(row => !scope.kept.has(row.id) && !row.site_id && TERMINAL_STATUSES.includes(row.status)).length } };
}

export async function erasurePlan(admin: Db, accountId: string, actorId: string): Promise<ErasurePlan | null> {
  const scope = await readScope(admin, accountId);
  return scope ? planOf(scope, accountId, actorId) : null;
}

/** A short-lived session of the account itself, obtained by the server from the auth administration
 *  API. It exists only to revoke every session of the account. */
async function accountSession(admin: Db, accountId: string): Promise<Db | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const account = await admin.auth.admin.getUserById(accountId);
  const email = account.data.user?.email;
  if (account.error || !email) return null;
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const token = link.data?.properties?.hashed_token;
  if (link.error || !token) return null;
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const session = await client.auth.verifyOtp({ token_hash: token, type: "magiclink" });
  if (session.error || !session.data.session) return null;
  return client;
}

export type ExecutionOutcome =
  | { kind: "executed"; execution: ErasureExecution; replayed: boolean }
  | { kind: "refused"; status: 404 | 409; message: string; blockers?: string[] };

export async function executeErasure(admin: Db, input: { requestId: string; ticketId: string; accountId: string; actorId: string }): Promise<ExecutionOutcome> {
  const already = (await readExecutions(admin, [input.ticketId])).get(input.requestId);
  if (already) return { kind: "executed", execution: already, replayed: true };
  const scope = await readScope(admin, input.accountId);
  if (!scope) return { kind: "refused", status: 404, message: "Le compte visé par cette demande est introuvable." };
  const plan = planOf(scope, input.accountId, input.actorId);
  if (!plan.eligible) return { kind: "refused", status: 409, message: plan.blockers[0], blockers: plan.blockers };

  const steps: ErasureStep[] = [];
  const run = async (key: string, label: string, work: () => Promise<{ count: number; status?: StepStatus; detail?: string }>) => {
    try {
      const result = await work();
      steps.push({ key, label, count: result.count, status: result.status ?? (result.count > 0 ? "done" : "none"), ...(result.detail ? { detail: result.detail } : {}) });
    } catch (error) {
      steps.push({ key, label, count: 0, status: "failed", detail: error instanceof Error ? error.message.slice(0, 200) : "refus de la base" });
    }
  };
  const must = <T extends { error: { message?: string } | null }>(result: T): T => { if (result.error) throw new Error(result.error.message ?? "refus de la base"); return result; };
  // A dossier opened for a site belongs to its organisation: its text is not the account's to erase.
  const erasable = scope.interventions.filter(row => !scope.kept.has(row.id) && !row.site_id).map(row => row.id);
  const keptIds = scope.interventions.filter(row => scope.kept.has(row.id)).map(row => row.id);

  // 1. Saved addresses, archived ones included: erased by a command reserved to the server.
  await run("addresses", "Adresses enregistrées (y compris celles déjà supprimées par le titulaire)", async () => {
    if (!scope.addresses) return { count: 0 };
    const erased = must(await admin.rpc("erase_client_addresses", { p_account: input.accountId }));
    return { count: count(erased.data as number) };
  });

  // Name and address recorded for the invoices; those printed on issued invoices are kept with them.
  await run("billing_contact", "Coordonnées de facturation", async () => {
    const erased = (must(await admin.rpc("erase_billing_contact", { p_account: input.accountId })).data ?? {}) as { erased?: number | null; kept?: unknown };
    if (erased.kept === true) return { count: 0, status: "kept", detail: "conservées : un dossier réglé de ce compte attend encore sa facture" };
    return { count: count(erased.erased) };
  });

  // 1 bis. Professional side of the account, before the notifications are removed.
  let credentialFiles: string[] = [];
  let credentialDocuments = new Set<string>();
  if (scope.role === "artisan") {
    const linked = await admin.from("artisan_credentials").select("document_id").eq("user_id", input.accountId).limit(500);
    if (!linked.error) credentialDocuments = new Set((linked.data ?? []).map(row => row.document_id as string));
    await run("artisan_profile", "Fiche professionnelle (approbation et disponibilité retirées, planning supprimé)", async () => {
      const erased = must(await admin.rpc("erase_artisan_account", { p_account: input.accountId, p_keep_company: scope.facts.artisan_financial_records }));
      const result = (erased.data ?? {}) as { company_kept?: boolean; credential_files?: unknown };
      credentialFiles = Array.isArray(result.credential_files) ? result.credential_files.filter((path): path is string => typeof path === "string" && path.length > 0) : [];
      return { count: 1, status: "done", detail: result.company_kept ? "raison sociale, SIRET et adresse de l’entreprise conservés : ils figurent sur des devis acceptés" : "raison sociale, SIRET et adresse de l’entreprise effacés" };
    });
    await run("artisan_credentials", "Fichiers des justificatifs professionnels", async () => {
      if (!credentialFiles.length) return { count: 0 };
      const purged = await admin.storage.from("intervention-documents").remove(credentialFiles);
      if (purged.error) throw new Error("le stockage a refusé la suppression des fichiers des justificatifs");
      return { count: credentialFiles.length, detail: "fichiers supprimés ; l’historique des contrôles garde leur référence, sans le fichier" };
    });
  }
  if (scope.role === "manager") await run("memberships", "Appartenance aux organisations", async () => {
    if (!scope.facts.memberships) return { count: 0 };
    const left = must(await admin.rpc("remove_account_memberships", { p_account: input.accountId }));
    return { count: count(left.data as number) };
  });

  // 2. Free text written by the account.
  await run("interventions", "Descriptions et adresses des dossiers sans paiement", async () => {
    if (!erasable.length) return { count: 0 };
    const updated = must(await admin.from("interventions").update({ description: ERASED_TEXT, address: "Adresse effacée" }).in("id", erasable).select("id"));
    return { count: updated.data?.length ?? 0 };
  });
  await run("messages", "Messages écrits dans les dossiers", async () => {
    const updated = must(await admin.from("messages").update({ body: ERASED_TEXT }).eq("author_id", input.accountId).select("id"));
    // Originals of the messages removed by the administration.
    must(await admin.from("message_removals").update({ body: ERASED_TEXT }).eq("author_id", input.accountId).select("message_id"));
    return { count: updated.data?.length ?? 0 };
  });
  await run("support_messages", "Messages adressés à l’assistance", async () => {
    const updated = must(await admin.from("support_messages").update({ body: ERASED_TEXT }).eq("author_id", input.accountId).select("id"));
    return { count: updated.data?.length ?? 0 };
  });
  await run("support_tickets", "Sujets des demandes d’assistance", async () => {
    const updated = must(await admin.from("support_tickets").update({ subject: "Demande d’un compte effacé" }).eq("creator_id", input.accountId).neq("id", input.ticketId).select("id"));
    return { count: updated.data?.length ?? 0 };
  });
  await run("reviews", "Texte des avis déposés", async () => {
    const updated = must(await admin.from("reviews").update({ body: ERASED_TEXT }).eq("author_id", input.accountId).select("id"));
    return { count: updated.data?.length ?? 0 };
  });
  await run("warranty_cases", "Descriptions des demandes de garantie", async () => {
    const updated = must(await admin.from("warranty_cases").update({ description: ERASED_TEXT }).eq("client_id", input.accountId).select("id"));
    return { count: updated.data?.length ?? 0 };
  });

  // 3. Booking drafts and precise locations.
  await run("booking_locations", "Positions et consignes d’accès des réservations", async () => {
    const removed = must(await admin.from("booking_locations").delete().eq("actor_id", input.accountId).select("request_id"));
    return { count: removed.data?.length ?? 0 };
  });
  await run("request_keys", "Brouillons de demandes conservés par le serveur", async () => {
    const updated = must(await admin.from("intervention_request_keys").update({ payload: {} }).eq("actor_id", input.accountId).select("request_id"));
    return { count: updated.data?.length ?? 0 };
  });
  await run("phone_bookings", "Demandes de réservation par téléphone (coordonnées)", async () => {
    const updated = must(await admin.from("phone_booking_requests").update({ payload: {}, contact: {} }).eq("actor_id", input.accountId).select("request_id"));
    return { count: updated.data?.length ?? 0 };
  });

  // 4. Notifications, preferences, reminders.
  await run("notifications", "Notifications reçues", async () => {
    const removed = must(await admin.from("notifications").delete().eq("recipient_id", input.accountId).select("id"));
    return { count: removed.data?.length ?? 0 };
  });
  await run("notification_preferences", "Préférences de notification", async () => {
    const removed = must(await admin.from("notification_preferences").delete().eq("user_id", input.accountId).select("user_id"));
    return { count: removed.data?.length ?? 0 };
  });

  // 5. Files: those of dossiers without payment, and files attached to no dossier.
  await run("documents", "Photos et fichiers des dossiers sans paiement", async () => {
    const owned = must(await admin.from("documents").select("id,path,intervention_id").eq("owner_id", input.accountId).limit(2000));
    // Credential documents keep their row (review history); their files were removed above.
    // Only the account's own dossiers are erased: the photos an artisan or a manager added to someone
    // else's dossier (work report, amendment evidence) belong to that dossier and stay there.
    const ownDossiers = new Set(erasable);
    const targets = ((owned.data ?? []) as { id: string; path: string; intervention_id: string | null }[]).filter(doc => !credentialDocuments.has(doc.id) && (!doc.intervention_id || ownDossiers.has(doc.intervention_id)));
    if (!targets.length) return { count: 0 };
    const removed = must(await admin.from("documents").delete().in("id", targets.map(doc => doc.id)).select("id"));
    const removedIds = new Set((removed.data ?? []).map(doc => doc.id as string));
    const paths = targets.filter(doc => removedIds.has(doc.id)).map(doc => doc.path).filter(path => typeof path === "string" && path.length > 0);
    if (paths.length) {
      const purged = await admin.storage.from("intervention-documents").remove(paths);
      if (purged.error) throw new Error(`${removedIds.size} référence(s) supprimée(s), mais le stockage a refusé la suppression des fichiers`);
    }
    if (removedIds.size < targets.length) throw new Error(`${targets.length - removedIds.size} fichier(s) non supprimé(s) par la base`);
    return { count: removedIds.size };
  });

  // 6. What is kept, stated as such.
  steps.push({ key: "kept_financial", label: "Dossiers ayant donné lieu à un devis accepté, un paiement ou une facture (conservés avec leurs documents)", status: "kept", count: keptIds.length });

  // The payment provider keeps its own records: nothing is deleted there from here, and it is said.
  if (scope.facts.payment_customer) steps.push({ key: "payment_customer", label: "Fiche client chez le prestataire de paiement", status: "kept", count: 1, detail: "à supprimer chez le prestataire de paiement : aucune suppression automatique" });
  if (scope.facts.connected_account) steps.push({ key: "connected_account", label: "Compte de versement chez le prestataire de paiement", status: "kept", count: 1, detail: "à clôturer chez le prestataire de paiement : aucune suppression automatique" });

  // 7. Profile identity, then the sign-in identity (last: nothing else can fail after it).
  await run("profile", "Identité et téléphone du profil", async () => {
    const updated = must(await admin.from("profiles").update({ full_name: ERASED_NAME, first_name: null, last_name: null, phone: "" }).eq("id", input.accountId).select("id"));
    return { count: updated.data?.length ?? 0 };
  });
  await run("sessions", "Sessions ouvertes du compte", async () => {
    const session = await accountSession(admin, input.accountId).catch(() => null);
    if (!session) throw new Error("session du compte indisponible : les sessions expirent d’elles-mêmes, la connexion est désactivée");
    const out = await session.auth.signOut({ scope: "global" });
    if (out.error) throw new Error(out.error.message);
    return { count: 1 };
  });
  await run("sign_in", "Identité de connexion (adresse e-mail remplacée, compte désactivé)", async () => {
    // The sign-up metadata repeats the name: an empty object would be ignored by the auth service,
    // so every existing key is explicitly blanked.
    const current = await admin.auth.admin.getUserById(input.accountId);
    if (current.error || !current.data.user) throw new Error(current.error?.message ?? "compte de connexion introuvable");
    const blanked = Object.fromEntries(Object.keys(current.data.user.user_metadata ?? {}).map(key => [key, null]));
    const updated = await admin.auth.admin.updateUserById(input.accountId, {
      email: `compte-efface-${input.accountId}@effacement.invalid`, email_confirm: true, phone: "", password: randomBytes(32).toString("base64url"),
      user_metadata: blanked, ban_duration: "876000h",
    });
    if (updated.error) throw new Error(updated.error.message);
    const left = Object.values(updated.data.user?.user_metadata ?? {}).filter(value => value !== null && value !== "" && typeof value !== "boolean").length;
    if (left) throw new Error("connexion désactivée, mais les métadonnées d’inscription n’ont pas pu être vidées");
    return { count: 1 };
  });

  // A second administrator may have finished in the meantime: one journal row per request.
  const concurrent = (await readExecutions(admin, [input.ticketId])).get(input.requestId);
  if (concurrent) return { kind: "executed", execution: concurrent, replayed: true };
  const written = await admin.from("platform_audit").insert({ actor_id: input.actorId, action: ERASURE_ACTION, target_kind: ERASURE_TARGET_KIND, target_id: input.ticketId, details: { request_id: input.requestId, account_id: input.accountId, steps } }).select("created_at").single();
  if (written.error) throw new Error("erasure journal write failed");
  return { kind: "executed", execution: { request_id: input.requestId, executed_at: written.data.created_at as string, executed_by: input.actorId, steps }, replayed: false };
}
