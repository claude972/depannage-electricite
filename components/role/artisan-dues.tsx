"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiRequestError } from "../app/api";
import { dateTime, money } from "../app/format";
import { safeCheckoutUrl } from "../../lib/shared/stripe-checkout-url";
import { orderReference } from "../../shared/order-reference";
import { platformMfaRequired } from "../../shared/platform-mfa";
import { actionLabels, clientStatus, debitAmount, dueActions, dueStatus, duesHeading, duesFor, dueSummary, DUES_PATH, feeNotice, MANDATE_NOTICE,
  type Due, type DueAction, type Dues, type DuesRole } from "../../shared/artisan-dues-ui";
import styles from "./onsite-settlement.module.css";

type Props = {
  role: DuesRole;
  context: { generation():number; userId():string|null };
  interventionId?:string;
  cashAmount?:number;
  canWrite?:boolean;
  demo?:boolean;
  onMfa?:()=>void;
  onOpen?:(id:string)=>void;
  children?:(active:boolean)=>ReactNode;
};

export function ArtisanDues(props: Props) {
  const { context, role, interventionId, children, demo } = props;
  if (demo) return children ? children(true) : <p>En démonstration, aucun prélèvement n’est effectué.</p>;
  const actor = context.userId();
  if (!actor) return null;
  return <DuesPanel key={[actor,context.generation(),role,interventionId].join("|")} {...props} actor={actor} generation={context.generation()} />;
}
function DuesPanel({ context, role, interventionId, cashAmount, actor, generation, children, onOpen, onMfa, canWrite=true }: Props & {actor:string;generation:number}) {
  const [data,setData] = useState<Dues|null>(null);
  const [revision,setRevision] = useState(0);
  const [error,setError] = useState(""), [notice,setNotice] = useState("");
  const [loading,setLoading] = useState(true), [busy,setBusy] = useState(false);
  const [selected,select] = useState<{action:DueAction;item:Due}|null>(null);
  const [reason,setReason] = useState("");
  const [acceptedFee,setAcceptedFee]=useState<number|null>(null);
  const tariff=data?.sepa_fee_cents;
  const setupAllowed=tariff!==null && (!tariff || acceptedFee===tariff);
  const lock=useRef(false), mounted=useRef(false);
  const current = () => mounted.current && context.userId()===actor && context.generation()===generation;
  function failed(issue:unknown) {
    if (issue instanceof ApiRequestError && platformMfaRequired(issue.status,issue)) onMfa?.();
    setError(issue instanceof ApiRequestError ? issue.message : "Impossible de vérifier le règlement. Actualisez avant de réessayer.");
  }
  function reload() { setAcceptedFee(null); setData(null); setLoading(true); select(null); setRevision(value=>value+1); }
  useEffect(()=>{
    mounted.current=true;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    let live=true;
    const path=DUES_PATH+(interventionId?"?intervention_id="+encodeURIComponent(interventionId):"");
    void api(path,undefined,"GET",(url,init)=>fetch(url,{...init,signal:controller.signal})).then(raw=>{
      if (live && current()) setData(duesFor(role,actor,interventionId).parse(raw));
    }).catch(issue=>{if(live && current()) failed(issue);}).finally(()=>{clearTimeout(timer); if(live && current()) setLoading(false);});
    return ()=>{live=false;mounted.current=false;clearTimeout(timer);controller.abort();};
    // Identity and scope changes remount the panel. Only explicit refreshes re-read it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[revision]);
  async function submit(setup=false) {
    if (!current() || lock.current || !canWrite || !data || (!setup && !selected)) return;
    if (setup && (role!=="artisan" || !setupAllowed || data.mandate_active)) return;
    const decision=selected?.action==="approve" || selected?.action==="cancel";
    if (decision && (reason.trim().length<3 || reason.trim().length>500)) return;
    lock.current=true; setBusy(true);setError("");setNotice("");
    const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),30000);
    try {
      const body=setup ? {action:"setup",...(tariff?{sepa_fee_cents:tariff}:{})} : role==="client" ? { action:selected!.action,intervention_id:interventionId }
        : {action:selected!.action,id:selected!.item.id,...(decision?{reason:reason.trim()}:{})};
      const response=await api<{url?:string;ok?:boolean}>(DUES_PATH,body,"POST",(url,init)=>fetch(url,{...init,signal:controller.signal}));
      if (!current()) return;
      if (setup) {
        const url=safeCheckoutUrl(response.url);
        if (!url) throw Error();
        window.location.assign(url); return;
      }
      if (response.ok!==true) throw Error();
      setNotice(selected?.action==="collect"?"Prélèvement demandé. Son résultat sera indiqué après confirmation de la banque.":"Décision enregistrée.");
      setReason("");reload();
    } catch (issue) {
      if (!current()) return;
      failed(issue);
      if (!(issue instanceof ApiRequestError && [403,422].includes(issue.status))) reload();
    } finally {clearTimeout(timer);lock.current=false;if(current())setBusy(false);}
  }
  const client=role==="client", artisan=role==="artisan";
  if (client && data && !data.dues.length && !notice) return null;
  const active=!!data?.mandate_active;
  const failedDebit=data?.dues.some(item=>item.status==="failed");
  const gate=!!children;
  return <>
    {(!gate || !active || failedDebit) && <section className={styles.root} aria-label={client?"Paiement en espèces":"Commissions et frais"} data-dues={role}>
      <h3>{client?"Paiement en espèces":gate?"Mandat de prélèvement SEPA":"Commissions et frais"}</h3>
      {loading && <p role="status">Vérification en cours…</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {data && artisan && !interventionId && <>
        <p><strong>{active?"Mandat SEPA actif":"Mandat SEPA à activer"}</strong></p>
        {!active && <p>{MANDATE_NOTICE}</p>}
        <p>{feeNotice()}</p>
        {tariff===null && !active && <p role="status">La configuration des prélèvements est en attente. Le mandat n’est pas encore disponible.</p>}
        {tariff!=null && tariff>0 && (active
          ? <p>Frais SEPA acceptés sur ce mandat <strong>{money(tariff)}</strong> par prélèvement.</p>
          : <label className={styles.feeConsent}>
              <input type="checkbox" required disabled={busy} checked={acceptedFee===tariff} onChange={event=>setAcceptedFee(event.target.checked?tariff:null)}/>
              <span>J’accepte les frais SEPA de <strong>{money(tariff)}</strong> ajoutés une seule fois à chaque prélèvement demandé, en plus de la commission ou des frais de carte.</span>
            </label>)}
        {!active && tariff!==null && canWrite && <button type="button" className="button primary" disabled={busy || !setupAllowed} onClick={()=>void submit(true)}>Autoriser les prélèvements sur Stripe</button>}
      </>}
      {gate && failedDebit && <p role="alert">Un prélèvement a échoué. Ouvrez votre profil pour le régulariser avant d’accepter une autre mission.</p>}
      {data && !gate && !client && <>
        <p>{duesHeading(data.dues)} <strong>{money(dueSummary(data.dues))}</strong></p>
        {!data.dues.length && <p>Aucune commission ni frais enregistrés.</p>}
      </>}
      {data && !gate && data.dues.map(item=>{
        const title=client?"Espèces déclarées":item.kind==="cash_commission"?"Commission sur espèces":"Frais de carte Stripe";
        const amount=client?cashAmount:item.amount_cents;
        const row=selected?.item.id===item.id ? selected:null;
        const decision=row?.action==="approve" || row?.action==="cancel";
        return <article key={item.id} className={styles.declared}>
          <strong>{title}{amount? " · "+money(amount):""}</strong>
          {!client && !!item.sepa_fee_cents && <p>Frais SEPA · {money(item.sepa_fee_cents)}<br/><strong>Total avec frais · {money(debitAmount(item))}</strong></p>}
          <p>{orderReference(item.intervention_id)} · {dateTime(item.created_at)}</p>
          <p>{client?clientStatus(item):dueStatus(item)+(item.paid_at?" le "+dateTime(item.paid_at):"")}</p>
          <div className={styles.actions}>
            {onOpen && <button type="button" className="button outline" onClick={()=>onOpen(item.intervention_id)}>Ouvrir le dossier</button>}
            {!row && canWrite && amount && dueActions(role,item,active).map(action=>
              <button type="button" key={action} className="button outline" disabled={busy || !!selected} onClick={()=>{select({action,item});setReason("");setError("");setNotice("");}}>{actionLabels[action]}</button>)}
          </div>
          {row && amount && <div className={styles.confirm} role="group" aria-label="Confirmation">
            <p>{row.action==="collect"?`Demander le prélèvement de ${money(debitAmount(item))}${item.sepa_fee_cents?` dont ${money(item.sepa_fee_cents)} de frais SEPA`:""} sur le compte de l’artisan ?`:
              row.action==="confirm"?`Je confirme avoir remis ${money(amount)} en espèces. Aucun débit ne sera effectué sur mon compte.`:
              row.action==="dispute"?"L’administration examinera votre contestation. Le prélèvement de la commission est suspendu.":
              decision && row.action==="approve"?`La validation déclenche le prélèvement automatique de ${money(debitAmount(item))} sur le compte de l’artisan.`:"La commission ne sera pas prélevée."}</p>
            {decision && <label>Motif obligatoire (3 à 500 caractères)
              <textarea rows={3} minLength={3} maxLength={500} required value={reason} disabled={busy} onChange={event=>setReason(event.target.value)} />
            </label>}
            <div className={styles.actions}>
              <button type="button" className="button primary" disabled={busy || !canWrite || (decision && reason.trim().length<3)} onClick={()=>void submit()}>{busy?"Enregistrement…":"Confirmer"}</button>
              <button type="button" className="button outline" disabled={busy} onClick={()=>select(null)}>Revenir</button>
            </div>
          </div>}
        </article>;
      })}
      <div className={styles.actions}><button type="button" className="button outline" disabled={busy||loading} onClick={()=>{setError("");setNotice("");reload();}}>Actualiser</button></div>
    </section>}
    {children?.(active && !failedDebit)}
  </>;
}
