import { useCallback } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Action, Card, Copy, ReadState, Screen } from '@/components/ui';
import { AdminSecondFactor } from '@/components/admin-second-factor';
import { useWorkspace } from '@/lib/use-workspace';
import { categories, timestamp } from '@/lib/contracts';
import { lastMessageLine } from '@/lib/messages-read';
import { orderReference } from '../../../../../shared/order-reference';

export default function Messages() { return <AdminSecondFactor><Threads/></AdminSecondFactor>; }
function Threads() {
  const router=useRouter(), state=useWorkspace(true);
  const reload=state.reload;
  useFocusEffect(useCallback(()=>{reload();},[reload]));
  // Dernier message connu de chaque dossier ; les conversations les plus récentes d’abord.
  const last=new Map<string,string>();
  for(const item of state.data?.messages??[])if(!last.has(item.intervention_id)||Date.parse(last.get(item.intervention_id)!)<Date.parse(item.created_at))last.set(item.intervention_id,item.created_at);
  const at=(job:{id:string;created_at:string})=>Date.parse(last.get(job.id)??job.created_at);
  const jobs=(state.data?.interventions.filter(job=>job.artisan_id&&job.status!=='cancelled')??[]).sort((a,b)=>at(b)-at(a));
  const line=(job:string)=>lastMessageLine(last.get(job),state.data?.messages?.length??0,timestamp);
  const unread=state.data?.client_counts?.unread_messages??0;
  return <Screen top onRefresh={reload}>
    <Copy kind="title">Messages</Copy>
    <ReadState loading={state.loading} error={state.error} onRetry={state.reload}/>
    {unread>0&&<Copy kind="label">{unread} message{unread===1?' non lu':'s non lus'}</Copy>}
    {state.data&&jobs.length===0&&<Copy kind="muted">Les conversations apparaissent après l’attribution d’une intervention.</Copy>}
    {jobs.map(job=><Card key={job.id}>
      <Copy kind="subtitle">{categories[job.category]}</Copy><Copy kind="muted">{orderReference(job.id)} · {job.city}</Copy>
      {line(job.id)&&<Copy kind="muted">{line(job.id)}</Copy>}
      <Action secondary label="Ouvrir la conversation" onPress={()=>router.push({pathname:'/dossier/messages',params:{id:job.id}})}/>
    </Card>)}
  </Screen>;
}
