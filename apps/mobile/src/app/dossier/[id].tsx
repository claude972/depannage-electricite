import { MobileDues, DeclareCash } from '@/components/artisan-dues';
import { quoteSubmission } from '@/lib/intervention-drafts';
import { useRef, useState } from 'react';
import { Alert, Linking, Platform, View, type ScrollViewInstance } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { dismissBrowser, openBrowserAsync } from 'expo-web-browser';
import { z } from 'zod';
import { Action, BookingProgress, Card, Copy, Field, ReadState, Screen } from '@/components/ui';
import { NativeApprovalWorkflow } from '@/components/native-approval-workflow';
import { QuoteEditor } from '@/components/quote-editor';
import { ReportEditor } from '@/components/report-editor';
import { AppointmentEditor, appointmentOrigin, type AppointmentCommand, type AppointmentSaved } from '@/components/appointment-editor';
import { DossierDocuments } from '@/components/dossier-documents';
import { MissionTracking } from '@/components/mission-tracking';
import { OfferPhotoConsent } from '@/components/offer-photos';
import { PaymentReturnStatus } from '@/components/payment-return-status';
import { PublicLink, usePublicPortal } from '@/components/mobile-public-content';
import { AdminDossierPanel } from '@/components/admin-dossier-panel';
import { AdminSecondFactor } from '@/components/admin-second-factor';
import { useWorkspace } from '@/lib/use-workspace';
import { LabeledSwitch } from '@/components/labeled-switch';
import { deviceDrafts } from '@/lib/device-drafts';
import { paymentReturnKey, withPaymentBrowserReturn } from '@/lib/payment-return';
import { ApiFailure, api, useResource } from '@/lib/api';
import { categories, commissionRate, creation, detail, euros, link, operations, paymentSettlement, phoneHref, settlementPayout, signature, success, timestamp } from '@/lib/contracts';
import { appointmentMode } from '@/lib/dossier-visibility';
import { CancelRequest, ReleaseMission } from '@/components/dossier-exit';
import { ReportFollowUp } from '@/components/report-follow-up';
import { ReviewOutcome } from '@/components/review-outcome';
import { siteSettings } from '@/lib/management-contracts';
import { CoverageNotice } from '@/components/coverage-notice';
import { EnterpriseSlaCard } from '@/components/enterprise-sla-card';
import { dossierAmount, dossierStep, DOSSIER_STEPS, jobStatus, paymentLabel } from '@/lib/job-presentation';
import { useSession } from '@/lib/session';
import { apiOrigin, stripeMode, supabaseOrigin } from '@/lib/config';
import { trustedCheckoutUrl } from '@/lib/checkout-url';
import { ReviewForm } from '@/components/review-form';
import { WarrantyCard } from '@/components/warranty-card';
import { quoteDraftKey, reportDraftKey } from '@/lib/draft-store';
import { orderReference } from '../../../../../shared/order-reference';

const uuid=z.uuid();
const bookingPayment=z.object({payment:z.object({method:z.string()})});
const bookingOptions=z.object({test_checkout_available:z.boolean().optional(),live_checkout_available:z.boolean().optional()});
export default function Dossier() { return <AdminSecondFactor><DossierScreen/></AdminSecondFactor>; }
function DossierScreen() {
  const params=useLocalSearchParams<{id:string;retourPaiement?:string}>(), router=useRouter();
  const auth=useSession().session;
  const id=uuid.safeParse(params.id).data;
  const token=auth?.access_token, base=id?`/api/interventions/${id}`:null;
  const data=useResource(token?base:null,detail,token,auth?.user.id);
  const ops=useResource(base&&token?base+'/operations':null,operations,token,auth?.user.id);
  const admin=useWorkspace(true).data?.profile.role==='admin';
  const manager=useWorkspace(true).data?.profile.role==='manager';
  const paymentOptions=useResource('/api/bookings/options',bookingOptions);
  // ART-11 : commission et net de l’artisan, lus sur le serveur uniquement pour un devis accepté réglé par carte.
  const settledQuote=(()=>{
    const view=data.data, mine=Boolean(auth&&view?.intervention.artisan_id===auth.user.id);
    if(!mine||view?.quotes.status!=='ok'||view.payments.status!=='ok')return null;
    const quote=view.quotes.items.find(item=>item.status==='accepted');
    return quote&&view.payments.items.some(item=>item.quote_id===quote.id&&item.status==='paid'&&item.method==='stripe')?quote.id:null;
  })();
  const settlement=useResource(token&&settledQuote?`/api/payments/status?quote_id=${settledQuote}`:null,paymentSettlement,token,auth?.user.id).data?.artisan_settlement;
  const [error,setError]=useState<string|null>(null), [busy,setBusy]=useState(false);
  const [returnEpoch,setReturnEpoch]=useState(0), [readEpoch,setReadEpoch]=useState(0);
  const [ack,setAck]=useState(false), [name,setName]=useState(''), [reason,setReason]=useState('');
  const lock=useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const sections = useRef({ quotes: 0, report: 0, travel: 0 });
  const showSection = (section: keyof typeof sections.current) => scroll.current?.scrollTo({ y: Math.max(0, sections.current[section] - 16), animated: true });
  const job=data.data?.intervention;
  const slotMode=job&&ops.data?appointmentMode(job.status,ops.data.travel_stage):'hidden';
  const owner=Boolean(job?.client_id&&job.client_id===auth?.user.id), artisan=Boolean(job?.artisan_id&&job.artisan_id===auth?.user.id);
  // Empreinte de carte prise à la réservation : elle se finalise sur le site, jamais par un second paiement ici.
  const booking=useResource(id&&token&&owner&&job&&['requested','assigned','quoted','accepted','completed'].includes(job.status)?'/api/bookings/status?intervention_id='+id:null,bookingPayment,token,auth?.user.id);
  // Dossier d’un site : la base laisse annuler, évaluer et demander une garantie à toute personne qui peut écrire sur ce site.
  const site=useResource(token&&manager&&job?.site_id?`/api/sites/${job.site_id}/settings`:null,siteSettings,token,auth?.user.id);
  const requester=job?.site_id?Boolean(site.data?.can_write):owner;
  const {openPortal,portalError}=usePublicPortal();
  // Devis, avenants et factures sont relus avec le dossier : un avenant proposé ou décidé ailleurs apparaît à l’actualisation.
  const reload=()=>{data.reload();ops.reload();setReadEpoch(value=>value+1);};
  async function run(work:()=>Promise<unknown>, refresh=true) {
    if(lock.current)return;
    lock.current=true;setBusy(true);setError(null);
    try{await work();}
    catch(issue){setError(issue instanceof Error?issue.message:'Action indisponible.');}
    finally{lock.current=false;setBusy(false);if(refresh)reload();}
  }
  function action(body:object, onSaved?:()=>Promise<void>) {
    if(!base||!token)return;
    void run(async()=>{
      await api(base+'/actions',creation,{token,method:'POST',body});
      await onSaved?.();
    });
  }
  function operation(body:object) {
    if(!base||!token)return;
    void run(()=>api(base+'/operations',success,{token,method:'POST',body}));
  }
  // CLI-04 : même commande serveur pour le client et l’artisan ; l’éditeur reçoit le résultat pour confirmer ou garder la saisie.
  async function saveAppointment(body:AppointmentCommand):Promise<AppointmentSaved> {
    if(!base||!token||lock.current)return {ok:false,message:'Une autre action est en cours. Réessayez dans un instant.'};
    lock.current=true;setBusy(true);setError(null);
    try{await api(base+'/operations',success,{token,method:'POST',body});return {ok:true};}
    catch(issue){return {ok:false,message:issue instanceof Error?issue.message:'Le rendez-vous n’a pas pu être enregistré.',conflict:issue instanceof ApiFailure&&issue.status===409};}
    finally{lock.current=false;setBusy(false);ops.reload();}
  }
  function confirm(title:string, message:string, work:()=>void) {
    Alert.alert(title,message,[{text:'Revenir',style:'cancel'},{text:'Confirmer',onPress:work}]);
  }
  function pay(quoteId:string){
    if(!token||!auth||!id)return;
    void run(async()=>{
      const result=await api('/api/payments/checkout',link,{token,method:'POST',body:{quote_id:quoteId,...(stripeMode==='test'?{native_test:true}:{})}});
      const checkout=trustedCheckoutUrl(result.url,stripeMode);
      if(!checkout)throw Error('Le lien de paiement reçu n’est pas valide pour cette version de l’application. Aucun montant n’a été débité.');
      // Le repère de retour n’existe qu’une fois la session Stripe obtenue : un refus ne laisse aucune trace.
      await deviceDrafts.write(paymentReturnKey(auth.user.id),{dossier:id,quote:quoteId,startedAt:Date.now()});
      try {
        if (Platform.OS === 'ios') {
          await withPaymentBrowserReturn(id, () => openBrowserAsync(checkout),
            onUrl => Linking.addEventListener('url', event => onUrl(event.url)), dismissBrowser);
        } else {
          await openBrowserAsync(checkout);
        }
      } catch (issue) {
        // The checkout page never opened: no return is expected.
        await deviceDrafts.clear(paymentReturnKey(auth.user.id)).catch(()=>{});
        throw issue;
      }
      setReturnEpoch(value=>value+1);
    });
  }
  function openDocument(documentId:string){
    if(!token)return;
    void run(async()=>{
      const result=await api('/api/documents?id='+encodeURIComponent(documentId),link,{token});
      const target=new URL(result.url);
      if(target.origin!==supabaseOrigin||!target.pathname.startsWith('/storage/v1/object/sign/'))
        throw Error('Le lien du document est invalide.');
      await openBrowserAsync(target.toString());
    },false);
  }
  const quotes = data.data?.quotes.status === 'ok' ? data.data.quotes.items : undefined;
  const payments = data.data?.payments.status === 'ok' ? data.data.payments.items : undefined;
  const accepted = quotes?.find(quote => quote.status === 'accepted');
  const declared = accepted && payments?.find(item=>item.quote_id===accepted.id && item.status==='paid' && item.method==='on_site_declared');
  const amount = job ? dossierAmount(job, quotes, payments) : null;
  const role = artisan ? 'artisan' : owner ? 'client' : 'manager';
  const access = owner || artisan ? data.data?.booking_location : null;
  const report=ops.data?.report;
  const people=ops.data?.participants??[];
  // Coordonnées minimales après attribution : l’artisan pour le client, le client pour l’artisan.
  const counterpart=owner?people.find(person=>person.id===job?.artisan_id):artisan?people.find(person=>person.id===job?.client_id):undefined;
  const call=(phone:string)=>void Linking.openURL(phoneHref(phone)).catch(()=>setError('Aucune application de cet appareil n’a pu composer le '+phone+'.'));
  const receipt=ops.data?.report_receipt;
  if(!id)return <Screen><Copy kind="error">Dossier introuvable.</Copy></Screen>;
  return <Screen scrollRef={scroll} refreshing={data.loading && Boolean(job)} onRefresh={reload}>
    <ReadState loading={data.loading} error={data.error} onRetry={reload}/>
    {error&&<Copy kind="error">{error}</Copy>}
    {job&&!router.canGoBack()&&<Action secondary label="Revenir à mon espace" onPress={()=>router.replace('/(espace)/interventions')}/>}
    {job&&<>
      <Copy kind="label">{jobStatus(job.status, role)}</Copy>
      <Copy kind="title">{categories[job.category]}</Copy>
      {owner && <Copy kind="muted" selectable>Numéro de dossier · {orderReference(job.id)}</Copy>}
      {dossierStep(job.status) >= 0 && <BookingProgress labels={DOSSIER_STEPS} index={dossierStep(job.status)} />}
      {manager && job.site_id && token && <EnterpriseSlaCard id={job.id} siteId={job.site_id} openedAt={job.created_at} token={token} />}
      {amount && <Card><Copy kind="label">{artisan && amount.label === 'À régler' ? 'Règlement attendu' : artisan && amount.label === 'Devis reçu' ? 'Devis envoyé' : amount.label}</Copy><Copy kind="subtitle" selectable>{amount.value}</Copy>
        {artisan && settlement && <>
          <Copy selectable>Montant réglé · {euros(settlement.amount_cents)}</Copy>
          <Copy selectable>Commission plateforme ({commissionRate(settlement.fee_bps)}) · − {euros(settlement.fee_cents)}</Copy>
          <Copy kind="subtitle" selectable>Net à percevoir avant frais de carte · {euros(settlement.net_cents)}</Copy>
          <Copy kind="muted">{settlementPayout(settlement.transfer)}</Copy>
        </>}
      </Card>}
      {['requested','assigned','quoted','accepted','in_progress','completed'].includes(job.status) && <Card>
        <Copy kind="subtitle">Prochaine action</Copy>
        {owner && job.status === 'requested' && <Copy>Votre demande est transmise. Vous serez informé lorsqu’un artisan sera attribué.</Copy>}
        {owner && job.status === 'requested' && job.postal_code && <CoverageNotice code={job.postal_code} />}
        {owner && job.status === 'assigned' && <Copy>L’artisan prépare votre devis. Vous pourrez le relire avant d’accepter les travaux.</Copy>}
        {owner && job.status === 'quoted' && <Action label="Examiner le devis" disabled={!quotes?.length} onPress={() => showSection('quotes')} />}
        {owner && ['accepted','in_progress'].includes(job.status) && <Copy>{job.status === 'accepted' ? 'Votre devis est accepté. Retrouvez le rendez-vous et le suivi ci-dessous.' : 'L’intervention est en cours. Le compte rendu apparaîtra après sa rédaction.'}</Copy>}
        {owner && job.status === 'completed' && <>
          {booking.data?.payment.method==='card_hold' ? <>
            <Copy>Vous avez choisi l’empreinte de carte à la réservation.</Copy>
            <PublicLink label="Finalisez ce règlement sur le site" onPress={()=>openPortal('/#detail/'+id)} />
            {portalError && <Copy kind="error">{portalError}</Copy>}
          </> : booking.loading ? <Copy kind="muted">Vérification du règlement…</Copy> : accepted && (stripeMode==='live' ? paymentOptions.data?.live_checkout_available : paymentOptions.data?.test_checkout_available) ? <Action label={stripeMode==='live' ? 'Régler par carte' : 'Régler sur Stripe en mode test'} disabled={busy} onPress={() => pay(accepted.id)} /> : <Copy kind="muted">{paymentOptions.loading ? 'Vérification de la disponibilité du règlement…' : 'Le paiement en ligne est momentanément indisponible. Aucun montant n’a été débité ; réessayez plus tard ou écrivez à l’assistance.'}</Copy>}
          {!job.site_id && booking.data?.payment.method==='on_site' && <Copy>Avant de régler en espèces, vérifiez que l’artisan peut déclarer ce règlement. Confirmez ou contestez ensuite le montant ici. Ne payez qu’une fois.</Copy>}
          {report && !receipt && <Action secondary label="Consulter et signer le compte rendu" onPress={() => showSection('report')} />}
        </>}
        {artisan && job.status === 'assigned' && <Action label="Préparer le devis" onPress={() => showSection('quotes')} />}
        {artisan && job.status === 'quoted' && <Copy>Le devis attend la décision du client. L’accord est nécessaire avant les travaux.</Copy>}
        {artisan && job.status === 'accepted' && <Action label="Préparer l’intervention" onPress={() => showSection('travel')} />}
        {artisan && job.status === 'in_progress' && <Action label="Compléter le compte rendu" onPress={() => showSection('report')} />}
        {artisan && job.status === 'completed' && <Copy>L’intervention est terminée. Le règlement du client reste à confirmer par la plateforme ; ce statut ne prouve pas un versement à l’artisan.</Copy>}
        {!owner && !artisan && <Copy>{admin?'Lecture d’administration : participants, réaffectation et journal figurent ci-dessous.':'Consultez les informations autorisées du dossier ci-dessous.'}</Copy>}
      </Card>}
      {token && auth && artisan && job.status==='completed' && !job.site_id && <DeclareCash key={auth.user.id+id} token={token} id={id} onSaved={reload}/>}
      {token && auth && artisan && job.status==='paid' && <MobileDues key={auth.user.id+id} token={token} actor={auth.user.id} interventionId={id}/>}
      {token && auth && owner && !job.site_id && declared && <MobileDues key={auth.user.id+id} token={token} actor={auth.user.id} interventionId={id} cashAmount={declared.total_cents}/>}
      {owner && accepted && token && auth && <PaymentReturnStatus key={accepted.id+':'+returnEpoch} id={id} actor={auth.user.id} token={token} quote={accepted.id} fromLink={params.retourPaiement==='1'} onPaid={reload} />}
      {counterpart&&<Card>
        <Copy kind="subtitle">{owner?'Votre artisan':'Client'}</Copy>
        <Copy selectable>{counterpart.full_name?.trim()||'Nom non communiqué'}</Copy>
        {counterpart.phone?.trim()?<Action secondary label={(owner?'Appeler l’artisan · ':'Appeler le client · ')+counterpart.phone.trim()} onPress={()=>call(counterpart.phone!.trim())}/>:<Copy kind="muted">Téléphone non communiqué.</Copy>}
      </Card>}
      {admin&&<Copy kind="muted" selectable>Numéro de dossier · {orderReference(job.id)}</Copy>}
      <Copy kind="subtitle">Détails de l’intervention</Copy>
      <Copy>{job.description}</Copy>
      <Copy kind="muted">Estimation initiale indicative · {euros(job.estimate_min_cents)} à {euros(job.estimate_max_cents)}{job.urgency==='urgent'?', hors majoration d’urgence':''}</Copy>
      <Copy kind="muted">{[job.address,job.postal_code,job.city].filter(Boolean).join(', ')}</Copy>
      {access && (access.access_details || access.latitude !== null) && <Card>
        <Copy kind="subtitle">Accès à l’intervention</Copy>
        {access.access_details && <Copy selectable>{access.access_details}</Copy>}
        {access.latitude !== null && access.longitude !== null &&
          <Copy kind="muted" selectable>Repère GPS · {access.latitude.toFixed(6)}, {access.longitude.toFixed(6)}</Copy>}
      </Card>}
      <Action secondary label="Ouvrir la conversation" onPress={()=>router.push({pathname:'/dossier/messages',params:{id}})}/>
      {!admin&&<Action secondary label="Écrire à l’assistance" onPress={()=>router.push({pathname:'/dossier/assistance',params:{id}})}/>}
      {requester&&token&&<CancelRequest key={'cancel:'+id} id={id} token={token} status={job.status} assigned={Boolean(job.artisan_id)} travelStage={ops.data?.travel_stage} cardHold={booking.data?.payment.method==='card_hold'} onChanged={reload}/>}
      {artisan&&token&&['assigned','quoted'].includes(job.status)&&<ReleaseMission key={'release:'+id} id={id} token={token} onRefused={reload}/>}

      <ReadState loading={ops.loading} error={ops.error} onRetry={ops.reload}/>
      {(artisan || owner) && auth && ops.data && slotMode==='edit' ? <AppointmentEditor key={'rdv:'+auth.user.id+id} current={ops.data.appointment} busy={busy} save={saveAppointment} viewer={artisan?'artisan':'client'} viewerId={auth.user.id} artisanId={job.artisan_id} clientId={job.client_id} history={ops.data.history} /> : slotMode!=='hidden' && ops.data?.appointment ? <Card><Copy kind="subtitle">Rendez-vous</Copy><Copy selectable>{timestamp(ops.data.appointment.starts_at)} – {timestamp(ops.data.appointment.ends_at)}</Copy>
        {auth && appointmentOrigin(ops.data.appointment.updated_by, auth.user.id, job.artisan_id, job.client_id, false) && <Copy kind="muted">{appointmentOrigin(ops.data.appointment.updated_by, auth.user.id, job.artisan_id, job.client_id, false)}</Copy>}
        {ops.data.appointment.note?.trim()&&<><Copy kind="label">{ops.data.appointment.updated_by && ops.data.appointment.updated_by === job.client_id ? (owner ? 'Votre précision' : 'Précision du client') : 'Note de l’artisan'}</Copy><Copy selectable>{ops.data.appointment.note.trim()}</Copy></>}
        {(owner || artisan) && <Copy kind="muted">{job.status==='accepted'?'L’artisan a signalé son départ. Le créneau ne peut plus être modifié.':'Le créneau ne peut plus être modifié. L’intervention a démarré ou est clôturée.'}</Copy>}</Card>
        : owner && ops.data && job.status === 'requested' ? <Card><Copy kind="subtitle">Rendez-vous</Copy><Copy kind="muted">Le créneau se fixe une fois un artisan attribué.</Copy></Card> : null}
      <View onLayout={event => { sections.current.quotes = event.nativeEvent.layout.y; }} style={{gap:16}}>
      {artisan&&auth&&job.status==='assigned'&&<QuoteEditor key={quoteDraftKey(auth.user.id,id)} draftKey={quoteDraftKey(auth.user.id,id)} busy={busy} urgent={job.urgency==='urgent'} onSend={(lines,tax_rate,onSaved,{validUntil})=>confirm('Envoyer le devis ?', 'Le client pourra examiner le devis et décider avant les travaux.',()=>action(quoteSubmission(lines,tax_rate,validUntil),onSaved))}/>}
      {data.data?.quotes.status==='error'&&<Copy kind="error">Les devis n’ont pas pu être chargés.</Copy>}
      {data.data?.quotes.status==='ok'&&data.data.quotes.items.map(quote=><Card key={quote.id}>
        <Copy kind="subtitle">Devis {quote.status==='accepted'?'accepté':quote.status==='rejected'?'refusé':'proposé'}</Copy>
        {quote.lines.map((line,index)=><Copy key={index}>{line.quantity} × {line.label} · {euros(line.unit_price_cents)} HT</Copy>)}
        {quote.subtotal_cents !== undefined && quote.tax_cents !== undefined && quote.subtotal_cents + quote.tax_cents === quote.total_cents && <>
          <Copy>Total HT {euros(quote.subtotal_cents)}</Copy>
          <Copy>TVA{quote.tax_rate !== undefined ? ` ${quote.tax_rate.toLocaleString('fr-FR')} %` : ''} {euros(quote.tax_cents)}</Copy>
          {quote.status === 'accepted' && quote.accepted_total_cents !== undefined && quote.accepted_total_cents !== quote.total_cents && <Copy kind="muted">Devis initial TTC {euros(quote.total_cents)} · le total ci-dessous inclut les avenants acceptés.</Copy>}
        </>}
        <Copy>{quote.status === 'accepted' && quote.accepted_total_cents === undefined ? 'Montant accepté à vérifier — actualisez le dossier.' : `Total TTC ${euros(quote.status === 'accepted' ? quote.accepted_total_cents! : quote.total_cents)}`}</Copy>
        {job.site_id && job.status === 'quoted' && quote.status === 'sent' && <NativeApprovalWorkflow quoteId={quote.id}/>}
        {owner&&quote.status==='sent'&&job.status==='quoted'&&<>
          <Action label="Accepter ce devis" disabled={busy} onPress={()=>confirm('Accepter ce devis ?', `Le montant total est de ${euros(quote.total_cents)} TTC.`,()=>action({action:'accept_quote',quote_id:quote.id}))}/>
          <Field label="Motif du refus (obligatoire pour refuser)" value={reason} onChangeText={setReason} maxLength={2000}/>
          <Action secondary label="Refuser ce devis" disabled={busy||!reason.trim()} onPress={()=>confirm('Refuser ce devis ?', 'Le motif sera transmis à l’artisan.',()=>operation({action:'reject_quote',quote_id:quote.id,reason:reason.trim()}))}/>
        </>}
      </Card>)}
      </View>
      {(artisan || owner) && token && auth && ['assigned','quoted','accepted','in_progress'].includes(job.status) && <MissionTracking key={auth.user.id+id} id={id} actor={auth.user.id} token={token} artisan={artisan} address={[job.address,job.postal_code,job.city].filter(Boolean).join(' ')} />}
      <View onLayout={event => { sections.current.travel = event.nativeEvent.layout.y; }} style={{gap:16}}>
      {artisan&&job.status==='accepted'&&<Card>
        <Copy kind="subtitle">Déplacement</Copy>
        <Action secondary label="Signaler mon départ" disabled={busy||ops.data?.travel_stage==='en_route'} onPress={()=>operation({action:'set_travel_stage',stage:'en_route'})}/>
        <Action secondary label="Signaler mon arrivée" disabled={busy||ops.data?.travel_stage==='on_site'} onPress={()=>operation({action:'set_travel_stage',stage:'on_site'})}/>
        <Action label="Démarrer l’intervention" disabled={busy} onPress={()=>confirm('Démarrer ?', 'Le dossier passera au statut en cours.',()=>action({action:'start'}))}/>
      </Card>}
      </View>
      <View onLayout={event => { sections.current.report = event.nativeEvent.layout.y; }} style={{gap:16}}>
      {artisan&&auth&&(job.status==='in_progress'||job.status==='completed')&&token&&ops.data&&!ops.data.report_lock&&<ReportEditor key={reportDraftKey(auth.user.id,id)} draftKey={reportDraftKey(auth.user.id,id)} token={token} id={id} report={report??null} required={ops.data.report_evidence_required} onSaved={reload}/>}
      {artisan&&job.status==='in_progress'&&ops.data&&<>
        <Action label="Clôturer l’intervention" disabled={busy||!report} onPress={()=>confirm('Clôturer l’intervention ?', 'Vérifiez le compte rendu et ses pièces jointes.',()=>action({action:'complete'}))}/>
      </>}
      {report&&<Card>
        <Copy kind="subtitle">Compte rendu enregistré</Copy><Copy>{report.summary}</Copy><Copy kind="muted">{report.signature_name}</Copy>
        {receipt&&<Copy>Remis et signé par {receipt.signature_name} le {timestamp(receipt.signed_at)}.</Copy>}
        {owner&&['completed','paid'].includes(job.status)&&report.report_revision&&!receipt&&<>
          <LabeledSwitch label="J’accuse réception du compte rendu" value={ack} onValueChange={setAck}/>
          <Field label="Vos nom et prénom" value={name} onChangeText={setName} maxLength={120}/>
          <Action label="Signer le compte rendu" disabled={busy||!ack||!signature.safeParse(name).success} onPress={()=>operation({action:'sign_report',acknowledged:true,signature_name:name.trim(),report_revision:report.report_revision})}/>
        </>}
        {token&&ops.data&&<ReportFollowUp id={id} token={token} ops={ops.data} artisan={artisan} onSaved={ops.reload}/>}
      </Card>}
      </View>
      {requester && job.status==='paid' && token && auth && <ReviewForm key={'review:'+auth.user.id+id} id={id} token={token} actor={auth.user.id} />}
      {requester && job.status==='paid' && token && auth && <WarrantyCard key={'warranty:'+auth.user.id+id} id={id} token={token} actor={auth.user.id} />}
      {artisan && job.status==='paid' && token && auth && <WarrantyCard key={'warranty:'+auth.user.id+id} id={id} token={token} actor={auth.user.id} readOnly />}
      {artisan && job.status==='paid' && token && auth && <ReviewOutcome key={'avis:'+auth.user.id+id} id={id} token={token} actor={auth.user.id} />}
      {!owner && !artisan && token && auth && <AdminDossierPanel id={id} token={token} actor={auth.user.id} status={job.status} artisanId={job.artisan_id ?? null} clientId={job.client_id ?? null} onChanged={data.reload} />}
      {owner && job.status==='requested' && token && data.data?.documents.status==='ok' && <OfferPhotoConsent id={id} token={token} documents={data.data.documents.items} onUploaded={data.reload} />}
      {data.data?.documents.status==='ok'&&data.data.documents.items.length>0&&<Card><Copy kind="subtitle">Pièces du dossier</Copy>
        <Copy kind="muted">Pièces privées : seules les personnes autorisées sur ce dossier peuvent les ouvrir. Une pièce déposée n’est jamais remplacée : une nouvelle version apparaît comme une nouvelle pièce datée.</Copy>
        {data.data.documents.items.map(item=><View key={item.id} style={{gap:4}}>
          <Copy selectable>{item.name}</Copy>
          <Copy kind="muted">{item.mime_type==='application/pdf'?'Document PDF':item.mime_type.startsWith('image/')?'Photo':'Fichier'}{item.created_at?' · ajouté le '+timestamp(item.created_at):''}{item.owner_id?' · par '+(item.owner_id===auth?.user.id?'vous':item.owner_id===job.artisan_id?'l’artisan':item.owner_id===job.client_id?'le client':'un autre participant'):''}</Copy>
          <Action label={'Ouvrir · '+item.name} disabled={busy} secondary onPress={()=>openDocument(item.id)}/>
        </View>)}
        {data.data.documents.limited&&<Copy kind="muted">Les pièces les plus récentes sont affichées.</Copy>}
      </Card>}
      {token && auth && <DossierDocuments key={'docs:'+auth.user.id+id} id={id} token={token} actor={auth.user.id} artisan={artisan} payments={payments} onAmended={reload} version={[readEpoch, job.status, ...(quotes ?? []).map(quote => `${quote.id}:${quote.status}`)].join('|')} />}
      {data.data?.payments.status === 'ok' && (data.data.payments.limited || data.data.payments.incomplete) && <Copy kind="muted">L’historique des règlements est partiel. Vérifiez le suivi du règlement avant toute nouvelle tentative.</Copy>}
      {data.data?.quotes.status === 'ok' && data.data.quotes.limited && <Copy kind="muted">Les devis affichés sont limités aux plus récents.</Copy>}
      {data.data?.payments.status === 'error' && <Copy kind="error">Les règlements n’ont pas pu être chargés. Actualisez le dossier pour vérifier leur état.</Copy>}
      {data.data?.documents.status === 'error' && <Copy kind="error">Les pièces du dossier n’ont pas pu être chargées.</Copy>}
      {data.data?.payments.status==='ok'&&data.data.payments.items.map(item=><Copy key={item.id} kind="muted">
        {paymentLabel(item)} · {euros(item.total_cents)}{item.paid_at ? ` · ${timestamp(item.paid_at)}` : ''}
      </Copy>)}
    </>}
  </Screen>;
}
