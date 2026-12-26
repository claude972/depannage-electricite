"use client";
// Finance — payments that wait for something. Two server reads, two operator actions:
//  · paiement.8: a card payment page left open or awaiting the bank for more than 30 minutes. « Relire
//    chez Stripe » only asks Stripe for the current state; it charges nobody.
//  · paiement.4: finished dossiers settled by a card hold that the client has not confirmed. The
//    capture is offered only when the server says it is open; otherwise the client alone can confirm.
import { useState } from "react";
import type { HoldSettlement, WaitingCheckout } from "../../../lib/features/platform-operations/types";
import { ConfirmBox, DossierLink, type Ctx } from "./platform-finance-view";
import { EmptyState, ErrorBox, Loading, Panel, dateTime, money, useLoad } from "./shared";
import { orderReference } from "../../../shared/order-reference";
import styles from "./platform-operations.module.css";

const CHECKOUT_STATUS: Record<WaitingCheckout["status"], string> = { open: "Page de paiement ouverte, non payée", awaiting_bank: "En attente de la banque" };
const HOLD_STATUS: Record<NonNullable<HoldSettlement["settlement_status"]>, string> = {
  processing: "Encaissement en cours",
  captured_transfer_pending: "Encaissé, versement à l’artisan en attente",
  paid: "Réglé",
  needs_review: "À vérifier avant toute nouvelle action",
};

export function PendingPayments({ ctx }: { ctx: Ctx }) {
  return (
    <>
      <WaitingCheckouts ctx={ctx} />
      <PendingHolds ctx={ctx} />
    </>
  );
}

function WaitingCheckouts({ ctx }: { ctx: Ctx }) {
  const list = useLoad(() => (ctx.demo ? Promise.resolve({ checkouts: [] as WaitingCheckout[] }) : ctx.client.load.waitingCheckouts()), [ctx.demo]);
  const [answer, setAnswer] = useState<{ id: string; message: string } | null>(null);
  const recheck = (id: string) =>
    ctx.act(async () => {
      const result = await ctx.client.command.recheckCheckout(id);
      if (result) setAnswer({ id, message: result.message });
      return result;
    }, "Paiement relu chez Stripe.", list.reload);
  return (
    <Panel
      title="Paiements par carte sans confirmation"
      intro="Pages de paiement ouvertes depuis plus de 30 minutes sans réponse de la banque. Relire un paiement demande son état à Stripe : personne n’est débité par cette action."
      action={<button type="button" className={styles.button} onClick={list.reload} disabled={list.loading}>Actualiser</button>}
    >
      {answer && <p className={styles.success} role="status" data-checkout-answer="">{answer.message}</p>}
      {list.loading && !list.data ? <Loading /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={list.reload} /> : !list.data?.checkouts.length ? <EmptyState title="Aucun paiement en attente" /> : (
        <ul className={styles.list}>
          {list.data.checkouts.map((c) => (
            <li key={c.id} className={styles.card} data-waiting-checkout={c.id}>
              <div className={styles.panelHead}><strong>{money(c.amount_cents, c.currency)}</strong><span className="tag tag-amber">{CHECKOUT_STATUS[c.status]}</span></div>
              <dl className={styles.kv}>
                <dt>Dossier</dt><dd><DossierLink ctx={ctx} id={c.intervention_id} attr="data-checkout-open-dossier" /></dd>
                <dt>Ouverte le</dt><dd>{dateTime(c.created_at)}</dd>
                {c.expires_at && <><dt>Expire le</dt><dd>{dateTime(c.expires_at)}</dd></>}
              </dl>
              {ctx.canWrite && <div className={styles.actions}><button type="button" className={styles.button} disabled={ctx.busy} onClick={() => void recheck(c.id)} data-checkout-recheck={c.id}>Relire chez Stripe</button></div>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function PendingHolds({ ctx }: { ctx: Ctx }) {
  const list = useLoad(() => (ctx.demo ? Promise.resolve({ capture_open: false, settlements: [] as HoldSettlement[] }) : ctx.client.load.holdSettlements()), [ctx.demo]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const open = list.data?.capture_open === true;
  return (
    <Panel
      title="Interventions terminées, empreinte de carte non encaissée"
      intro={list.data ? (open ? "Le client n’a pas encore validé son règlement. Vous pouvez encaisser l’empreinte à sa place." : "Le client n’a pas encore validé son règlement. L’encaissement par l’administration est fermé : seul le client peut valider, depuis son dossier.") : undefined}
      action={<button type="button" className={styles.button} onClick={list.reload} disabled={list.loading}>Actualiser</button>}
    >
      {answer && <p className={styles.success} role="status" data-hold-answer="">{answer}</p>}
      {list.loading && !list.data ? <Loading /> : list.error && !list.data ? <ErrorBox message={list.error} onRetry={list.reload} /> : !list.data?.settlements.length ? <EmptyState title="Aucune empreinte en attente" /> : (
        <ul className={styles.list}>
          {list.data.settlements.map((h) => (
            <li key={h.intervention_id} className={styles.card} data-hold-settlement={h.intervention_id}>
              <div className={styles.panelHead}><DossierLink ctx={ctx} id={h.intervention_id} attr="data-hold-open-dossier" /><span className="tag tag-amber">{h.settlement_status ? HOLD_STATUS[h.settlement_status] : "Validation du client attendue"}</span></div>
              <dl className={styles.kv}>
                <dt>Terminée le</dt><dd>{dateTime(h.completed_at)}</dd>
                <dt>Empreinte prise le</dt><dd>{h.authorized_at ? dateTime(h.authorized_at) : "Date non connue"}</dd>
              </dl>
              {ctx.canWrite && open && h.settlement_status === null && confirm !== h.intervention_id && (
                <div className={styles.actions}><button type="button" className={styles.button} disabled={ctx.busy} onClick={() => setConfirm(h.intervention_id)} data-hold-capture={h.intervention_id}>Encaisser l’empreinte…</button></div>
              )}
              {confirm === h.intervention_id && (
                <ConfirmBox
                  title="Encaisser cette empreinte ?"
                  summary={[`Dossier ${orderReference(h.intervention_id)}.`, "La carte du client est débitée du montant accepté, sans action de sa part, puis l’artisan est réglé.", "Cette action est définitive et inscrite à votre nom dans le journal."]}
                  confirmLabel="Débiter la carte du client"
                  busy={ctx.busy}
                  onCancel={() => setConfirm(null)}
                  onConfirm={() => void ctx.act(async () => {
                    const result = await ctx.client.command.captureHold(h.intervention_id);
                    if (result) setAnswer(result.message);
                    return result;
                  }, "Demande d’encaissement traitée.", () => { setConfirm(null); list.reload(); })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
