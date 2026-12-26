import { z } from "zod";
import { PLATFORM_COMMISSION_BPS, PLATFORM_COMMISSION_PERCENT } from "./commercial-facts";

export const DUES_PATH = "/api/artisan-dues";
export const CASH_PATH = "/api/bookings/settlement/onsite";
export const MANDATE_NOTICE = "Le mandat de prélèvement SEPA est obligatoire avant d’accepter une mission. Il autorise DomDépannage à prélever les commissions sur les espèces et les frais réels de traitement des paiements par carte facturés par Stripe.";
export const feeNotice = () => `Commission de ${PLATFORM_COMMISSION_PERCENT} % sur le montant accepté, avenants acceptés compris. En espèces, elle est prélevée automatiquement après confirmation du client ou validation par l’administration. Par carte, elle est déduite du règlement et les frais réels de Stripe sont refacturés séparément par prélèvement SEPA.`;
export const duesHeading = (rows:Due[]) => rows.length>=250 ? "Sous-total à régler sur les 250 dernières lignes affichées, hors prélèvements en cours. L’historique peut être incomplet." : "À régler sur les lignes affichées, hors prélèvements en cours";
export const cashFee = (cents: number) => Math.round(cents * PLATFORM_COMMISSION_BPS / 10000);
export const cashAllowed = z.object({
  method:z.literal("on_site"), status:z.literal("due_on_site"), currency:z.literal("eur"),
  amount_cents:z.number().int().positive(), can_declare:z.literal(true), available:z.literal(true),
});
export const canDeclareCash = (raw: unknown) => cashAllowed.safeParse(raw).success;
export const cashDeclared = z.object({
  method:z.literal("on_site_declared"), status:z.literal("declared_received"), currency:z.literal("eur"),
  amount_cents:z.number().int().positive(), can_declare:z.literal(false), available:z.literal(false),
});
const sepaFee = z.number().int().min(0).max(2147483647);
const row = z.object({
  id:z.uuid(), intervention_id:z.uuid(), artisan_id:z.uuid(), kind:z.enum(["cash_commission","stripe_fee"]),
  amount_cents:z.number().int().nonnegative(),
  status:z.enum(["pending_confirmation","due","processing","paid","failed","disputed","cancelled"]),
  cash_disputed_by_client:z.boolean().optional(), sepa_fee_cents:sepaFee.optional(),
  created_at:z.iso.datetime({offset:true}), paid_at:z.iso.datetime({offset:true}).nullable(),
});
const reply = z.object({role:z.enum(["artisan","admin","client"]), mandate_active:z.boolean(), sepa_fee_cents:sepaFee.nullish(), dues:z.array(row)});
export type Dues = z.infer<typeof reply>;
export type Due = z.infer<typeof row>;
export type DuesRole = Dues["role"];
export function duesFor(role:DuesRole, actor:string, job?:string) {
  return reply.refine(data=>data.role===role && data.dues.every(item=>
    (!job || item.intervention_id===job) && (role!=="artisan" || item.artisan_id===actor) &&
    (role!=="client" || (Boolean(job) && item.kind==="cash_commission"))));
}
export const dueLabels = {
  pending_confirmation:"En attente de confirmation du client", due:"À régler", processing:"Prélèvement en cours",
  paid:"Réglé", failed:"Échec du prélèvement", disputed:"Contesté par le client", cancelled:"Annulé",
};
export const dueStatus = (item:Due) => item.status==="disputed" && !item.cash_disputed_by_client ? "Prélèvement SEPA contesté" : dueLabels[item.status];
export const actionLabels = {
  confirm:"Confirmer mon paiement en espèces", dispute:"Contester ce règlement",
  approve:"Valider la déclaration", cancel:"Annuler la commission", collect:"Prélever par SEPA",
};
export type DueAction = keyof typeof actionLabels;
export function dueActions(role:DuesRole, item:Due, active:boolean):DueAction[] {
  if (role==="client") return item.kind==="cash_commission" && item.status==="pending_confirmation" ? ["confirm","dispute"] : [];
  if (role==="admin" && item.kind==="cash_commission" && (item.status==="pending_confirmation" || (item.status==="disputed" && item.cash_disputed_by_client===true))) return ["approve","cancel"];
  return (role==="admin" || active) && ["due","failed"].includes(item.status) && item.amount_cents>0 ? ["collect"] : [];
}
// Only the fee recorded for that debit belongs in its total. Never use a later tariff.
export const debitAmount = (row:Due) => row.amount_cents+(row.sepa_fee_cents??0);
export const dueSummary = (rows:Due[]) => rows.reduce((sum,d)=>sum+(["due","failed"].includes(d.status)?debitAmount(d):0),0);
export const clientStatus = ({status,cash_disputed_by_client}:Due) => status==="pending_confirmation" ? "Avez-vous réglé cette somme en espèces à l’artisan ?"
  : status==="disputed" && cash_disputed_by_client!==false ? "Vous avez contesté cette déclaration. L’administration doit l’examiner."
  : status==="cancelled" ? "L’administration a annulé la commission sur cette déclaration. Contactez l’assistance en cas de désaccord."
  : "Le règlement en espèces a été validé. Aucun nouveau paiement n’est demandé.";
