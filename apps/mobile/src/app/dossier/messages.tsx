import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { z } from 'zod';
import { Action, Card, Copy, Field, ReadState, Screen } from '@/components/ui';
import { api, useResource } from '@/lib/api';
import { history, participantsView, sent, threadState, timestamp } from '@/lib/contracts';
import { sentLabel } from '@/lib/messages-read';
import { useMessagesRead } from '@/lib/use-messages-read';
import { AdminSecondFactor } from '@/components/admin-second-factor';
import { useWorkspace } from '@/lib/use-workspace';
import { BlockedPeople, MessageSafetyMenu, useMessageSafety } from '@/components/message-safety';
import { PublicLink, usePublicPortal } from '@/components/mobile-public-content';
import { SAFETY_COPY, USAGE_RULES_PATH } from '../../../../../shared/message-safety';
import { useSession } from '@/lib/session';

export default function Conversation() {
  const params=useLocalSearchParams<{id:string}>();
  const id=z.uuid().safeParse(params.id).data;
  const session=useSession().session;
  const token=session?.access_token;
  if(!id)return <Screen><Copy kind="error">Conversation introuvable.</Copy></Screen>;
  if(!token||!session)return <Screen><Copy kind="muted">Connectez-vous pour ouvrir cette conversation.</Copy></Screen>;
  return <AdminSecondFactor><ConversationThread key={`${session.user.id}:${id}`} id={id} token={token} profileId={session.user.id}/></AdminSecondFactor>;
}

function ConversationThread({id,token,profileId}:{id:string;token:string;profileId:string}) {
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>{pending.current?.abort();},[]);
  const [cursor,setCursor]=useState<string|null>(null);
  const [body,setBody]=useState(''), [error,setError]=useState<string|null>(null), [busy,setBusy]=useState(false);
  const intent=useRef<{body:string;id:string}|null>(null), lock=useRef(false);
  const path=token&&id?'/api/messages?intervention_id='+id+(cursor?'&cursor='+encodeURIComponent(cursor):''):null;
  const [focused,setFocused]=useState(false);
  const [active,setActive]=useState(AppState.currentState==='active');
  useFocusEffect(useCallback(()=>{setFocused(true);return ()=>setFocused(false);},[]));
  useEffect(()=>{
    const subscription=AppState.addEventListener('change',value=>setActive(value==='active'));
    return ()=>subscription.remove();
  },[]);
  // Keep the draft and current page stable; only the newest page follows arrivals.
  const state=useResource(path,history,token,profileId,focused&&active&&!cursor?5000:0);
  // L’administration lit et écrit sans marquer « lu », ni signaler, ni bloquer : la base réserve ces gestes aux participants.
  const role=useWorkspace(true).data?.profile.role, member=Boolean(role&&role!=='admin');
  const messages=state.data?.messages??[], newest=cursor?undefined:messages[0]?.id;
  const reading=useMessagesRead({id,token,actor:profileId,messages,enabled:member&&focused&&active});
  const safety=useMessageSafety(id,token,profileId,member), reloadSafety=safety.reload;
  const { openPortal, portalError }=usePublicPortal();
  // Le blocage et l’état du dossier peuvent changer pendant la conversation : relus à chaque nouveau message.
  const dossier=useResource('/api/interventions/'+id,threadState,token,profileId), reloadDossier=dossier.reload;
  const seen=useRef(newest);
  useEffect(()=>{if(!newest||seen.current===newest)return;const first=!seen.current;seen.current=newest;if(!first){reloadSafety();reloadDossier();}},[newest,reloadSafety,reloadDossier]);
  const job=dossier.data?.intervention, closed=job?.status==='cancelled', waiting=Boolean(job&&!job.artisan_id);
  const refused=safety.safety?.writing_blocked===true, writable=!closed&&!waiting&&!refused;
  // Réponse d’envoi perdue, mais message arrivé : le brouillon n’invite pas à l’envoyer deux fois.
  const arrived=!busy&&Boolean(intent.current&&messages.some(item=>item.id===intent.current?.id));
  useEffect(()=>{if(!arrived)return;const sentBody=intent.current?.body;intent.current=null;setBody(current=>current.trim()===sentBody?'':current);setError(null);},[arrived]);
  // Identité des participants (client, artisan attribué) ; sans elle le libellé générique reste affiché.
  const people=useResource('/api/interventions/'+id+'/operations',participantsView,token,profileId).data?.participants??[];
  function author(authorId:string){
    if(authorId===profileId)return 'VOUS';
    const person=people.find(item=>item.id===authorId), name=person?.full_name?.trim();
    if(!person||!name)return 'INTERLOCUTEUR';
    return (person.role==='artisan'?'Artisan · ':person.role==='client'?'Client · ':'')+name;
  }
  // La conversation s’ouvre sur le dernier message et y reste à chaque arrivée, sauf si la personne est remontée
  // dans l’historique ou consulte une page plus ancienne.
  const scroll=useRef<ScrollViewInstance>(null), pinned=useRef(true);
  const follow=()=>{if(pinned.current&&!cursor)scroll.current?.scrollToEnd({animated:false});};
  const settle=({nativeEvent:{contentOffset,contentSize,layoutMeasurement,contentInset}}:NativeSyntheticEvent<NativeScrollEvent>)=>{
    pinned.current=contentSize.height+(contentInset?.bottom??0)-contentOffset.y-layoutMeasurement.height<80;
  };
  const other=people.some(item=>item.id===profileId)?people.find(item=>item.id!==profileId&&item.full_name?.trim()):undefined;
  async function send(){
    if(!token||!id||!body.trim()||lock.current)return;
    const text=body.trim();
    if(intent.current?.body!==text)intent.current={body:text,id:randomUUID()};
    const controller=new AbortController();pending.current=controller;
    lock.current=true;setBusy(true);setError(null);
    try{
      await api('/api/messages',sent,{token,signal:controller.signal,method:'POST',body:{intervention_id:id,body:text,command_id:intent.current.id}});
      if(controller.signal.aborted)return;
      setBody('');intent.current=null;pinned.current=true;setCursor(null);
    }catch(issue){if(controller.signal.aborted)return;setError(issue instanceof Error?issue.message:'Envoi indisponible.');safety.reload();dossier.reload();}
    finally{if(!controller.signal.aborted){pending.current=null;lock.current=false;setBusy(false);state.reload();}}
  }
  return <Screen onRefresh={()=>{state.reload();safety.reload();dossier.reload();}} scrollRef={scroll} scrollProps={{onLayout:reading.onViewport,onScroll:reading.onScroll,scrollEventThrottle:100,onContentSizeChange:follow,onScrollBeginDrag:()=>{pinned.current=false;},onScrollEndDrag:settle,onMomentumScrollEnd:settle}}>
    <Copy kind="title">Conversation</Copy>
    {other&&<Copy kind="muted">{other.role==='artisan'?'Avec votre artisan · ':other.role==='client'?'Avec le client · ':'Avec '}{other.full_name!.trim()}</Copy>}
    <ReadState loading={state.loading} error={state.error} onRetry={state.reload}/>
    {state.data&&<>
      {cursor&&<Action secondary label="Revenir aux messages récents" onPress={()=>{pinned.current=true;setCursor(null);}}/>}
      {state.data.page.next_cursor&&<Action secondary label="Voir les messages plus anciens" onPress={()=>setCursor(state.data?.page.next_cursor??null)}/>}
      {state.data.messages.length===0&&<Copy kind="muted">Aucun message.</Copy>}
      {member&&<BlockedPeople control={safety}/>}
      {[...state.data.messages].reverse().map(item=><View key={item.id} onLayout={reading.onEnd(item.id)}><Card>
        <Copy kind="label">{author(item.author_id)}</Copy>
        <Copy>{item.body}</Copy>
        {item.attachment_id&&<Copy kind="muted">Pièce jointe disponible dans le dossier.</Copy>}
        <Copy kind="muted">{timestamp(item.created_at)}{sentLabel(item,profileId,reading.known)}</Copy>
        {member&&item.author_id!==profileId&&<MessageSafetyMenu control={safety} message={item}/>}
      </Card></View>)}
      {error&&<Copy kind="error">{error}</Copy>}
      {closed?<Copy kind="muted">Ce dossier est annulé : la conversation reste lisible, sans nouvel envoi. Pour toute question, écrivez à l’assistance depuis le dossier.</Copy>
        :waiting?<Copy kind="muted">Vous pourrez écrire ici dès qu’un artisan sera attribué au dossier.</Copy>
        :refused?<Copy>{SAFETY_COPY.writingBlocked}</Copy>:null}
      {refused&&!!body.trim()&&<Card>
        <Copy kind="label">{SAFETY_COPY.draftLabel}</Copy>
        <Copy>{SAFETY_COPY.draftKept}</Copy>
        <Copy selectable>{body}</Copy>
      </Card>}
      {writable&&<>
        <Field label="Votre message" value={body} onChangeText={setBody} multiline maxLength={4000} editable={!busy}/>
        <Action label={busy?'Envoi…':'Envoyer'} disabled={busy||!body.trim()} onPress={()=>void send()}/>
        {member&&<><Copy kind="muted">{SAFETY_COPY.rule}</Copy><PublicLink label={SAFETY_COPY.ruleLink} onPress={()=>openPortal(USAGE_RULES_PATH)}/></>}
        {portalError&&<Copy kind="error">{portalError}</Copy>}
      </>}
    </>}
  </Screen>;
}
