import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { z } from 'zod';
import { api, useResource } from '@/lib/api';
import { euros, timestamp } from '@/lib/contracts';
import { Action, Card, Copy, ReadState } from './ui';
import { PublicLink, usePublicPortal } from './mobile-public-content';
import { orderReference } from '../../../../shared/order-reference';
import {
  actionLabels, debitAmount, cashAllowed, cashDeclared, cashFee, CASH_PATH, clientStatus, dueActions, dueStatus, duesHeading, duesFor,
  dueSummary, DUES_PATH, feeNotice, MANDATE_NOTICE, type Due, type DueAction,
} from '../../../../shared/artisan-dues-ui';

type Auth = {actor:string;token:string};
const success = z.object({ok:z.literal(true)});

export function MobileDues({ actor, token, interventionId, cashAmount, children }: Auth & {
  interventionId?:string; cashAmount?:number; children?:(allowed:boolean)=>ReactNode;
}) {
  const role = cashAmount !== undefined ? 'client' : 'artisan';
  const schema = useMemo(()=>duesFor(role,actor,interventionId),[role,actor,interventionId]);
  const path = DUES_PATH+(interventionId?'?intervention_id='+interventionId:'');
  const state = useResource(path,schema,token);
  const { openPortal, portalError } = usePublicPortal();
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('');
  const lock=useRef(false);
  const { data }=state;
  const failed=data?.dues.some(item=>item.status==='failed');
  const allowed=!!data?.mandate_active && !failed;
  async function submit(item:Due,action:DueAction) {
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');setNotice('');
    try {
      await api(DUES_PATH,success,{token,method:'POST',body:role==='client'?{action,intervention_id:interventionId}:{action,id:item.id}});
      setNotice(action==='collect'?'Prélèvement demandé. Attendez la confirmation de la banque.':'Décision enregistrée.');
    } catch(issue) {setError(issue instanceof Error?issue.message:'Action indisponible.');}
    finally {lock.current=false;setBusy(false);state.reload();}
  }
  function ask(item:Due,action:DueAction) {
    const message=action==='collect'?'Demander le prélèvement de '+euros(debitAmount(item))+(item.sepa_fee_cents?' dont '+euros(item.sepa_fee_cents)+' de frais SEPA':'')+' sur votre compte ?'
      :action==='confirm'?'Je confirme avoir remis '+euros(cashAmount!)+' en espèces. Aucun débit ne sera effectué sur mon compte.'
      :'L’administration examinera votre contestation. Le prélèvement de la commission est suspendu.';
    Alert.alert(actionLabels[action],message,[{text:'Revenir',style:'cancel'},{text:'Confirmer',onPress:()=>void submit(item,action)}]);
  }
  if(role==='client' && data && !data.dues.length && !notice) return null;
  return <>
    {(!children || !allowed) && <Card>
      <Copy kind="subtitle">{role==='client'?'Paiement en espèces':children?'Mandat SEPA':'Commissions et frais'}</Copy>
      <ReadState loading={state.loading} error={state.error} onRetry={state.reload}/>
      {error && <Copy kind="error">{error}</Copy>}
      {notice && <Copy>{notice}</Copy>}
      {role==='artisan' && data && <>
        {!interventionId && <>
          <Copy>{data.mandate_active?'Mandat SEPA actif':MANDATE_NOTICE}</Copy>
          <Copy kind="muted">{feeNotice()}</Copy>
          {!!data.sepa_fee_cents && <Copy>Frais SEPA · {euros(data.sepa_fee_cents)} ajoutés une seule fois à chaque prélèvement demandé, en plus de la commission ou des frais de carte.</Copy>}
          {!data.mandate_active && data.sepa_fee_cents===null && <Copy>La configuration des prélèvements est en attente. Le mandat n’est pas encore disponible.</Copy>}
          {!data.mandate_active && data.sepa_fee_cents!==null && <PublicLink label="Autoriser les prélèvements depuis mon profil sur le site" onPress={()=>openPortal('/#profile')}/>}
          {portalError && <Copy kind="error">{portalError}</Copy>}
        </>}
        {failed && <Copy kind="error">Un prélèvement a échoué. Régularisez-le dans Profil, puis Versements, avant d’accepter une nouvelle mission.</Copy>}
        {!children && <Copy>{duesHeading(data.dues)} · {euros(dueSummary(data.dues))}</Copy>}
        {!children && !data.dues.length && <Copy kind="muted">Aucune commission ni frais enregistrés.</Copy>}
      </>}
      {!children && data?.dues.map(item=><Card key={item.id}>
        <Copy kind="label">{orderReference(item.intervention_id)} · {timestamp(item.created_at)}</Copy>
        {role==='client'?<>
          <Copy>Espèces déclarées · {euros(cashAmount!)}</Copy>
          <Copy>{clientStatus(item)}</Copy>
        </>:<>
          <Copy>{item.kind==='cash_commission'?'Commission sur espèces':'Frais de carte Stripe'} · {euros(item.amount_cents)}</Copy>
          {!!item.sepa_fee_cents && <><Copy>Frais SEPA · {euros(item.sepa_fee_cents)}</Copy><Copy kind="subtitle">Total avec frais · {euros(debitAmount(item))}</Copy></>}
          <Copy>{dueStatus(item)}{item.paid_at?' le '+timestamp(item.paid_at):''}</Copy>
        </>}
        {dueActions(role,item,data.mandate_active).map(action=><Action key={action} label={actionLabels[action]} disabled={busy} secondary={action==='dispute'} onPress={()=>ask(item,action)}/>)}
      </Card>)}
      {data && <Action secondary label="Actualiser" disabled={busy} onPress={state.reload}/>}
    </Card>}
    {children?.(allowed)}
  </>;
}

const cashContext=z.union([cashDeclared,z.object({method:z.literal('on_site'),status:z.literal('due_on_site'),currency:z.literal('eur'),amount_cents:z.number().int().positive().nullable(),can_declare:z.boolean(),available:z.boolean()})]);
export function DeclareCash({token,id,onSaved}:{token:string;id:string;onSaved:()=>void}) {
  const state=useResource(CASH_PATH+'?intervention_id='+id,cashContext,token);
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  const lock=useRef(false);
  const eligible=cashAllowed.safeParse(state.data);
  async function save(amount:number) {
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try {
      const result=await api(CASH_PATH,cashDeclared,{token,method:'POST',body:{intervention_id:id}});
      if(result.amount_cents!==amount)throw Error('Le montant a changé. Vérifiez le dossier.');
    } catch(issue) { setError(issue instanceof Error?issue.message:'Déclaration non vérifiée.'); }
    finally {lock.current=false;setBusy(false);state.reload();onSaved();}
  }
  if(!eligible.success) return <>
    <ReadState loading={state.loading} error={state.error} onRetry={state.reload}/>
    {error && <Copy kind="error">{error}</Copy>}
    {state.data?.method==='on_site_declared' && <Copy>Règlement déjà déclaré. Actualisez le dossier.</Copy>}
  </>;
  const amount=eligible.data.amount_cents;
  return <Card>
    <Copy kind="subtitle">Règlement en espèces</Copy>
    <Copy>Total accepté, avenants compris · {euros(amount)}</Copy>
    <Copy>{feeNotice()}</Copy>
    <Copy>Commission estimée · {euros(cashFee(amount))}</Copy>
    {error && <Copy kind="error">{error}</Copy>}
    <Action label="Déclarer les espèces reçues" disabled={busy} onPress={()=>Alert.alert('Confirmer la réception de '+euros(amount)+' en espèces ?', 'Le client pourra confirmer ou contester cette déclaration.',[
      {text:'Revenir',style:'cancel'}, {text:'Je confirme avoir reçu la totalité',onPress:()=>void save(amount)},
    ])}/>
  </Card>;
}
