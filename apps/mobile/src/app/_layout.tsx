import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { GlobalMobileChrome } from '@/components/global-mobile-chrome';
import { useEffect } from 'react';
import { Stack, useRouter } from 'expo-router';
import { useLastNotificationResponse } from 'expo-notifications';
import { showForegroundNotifications } from '@/lib/native-push';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { SessionProvider, useSession } from '@/lib/session';
import { Action, Copy, KeyboardDoneBar, ReadState, Screen, usePalette } from '@/components/ui';

showForegroundNotifications();

/** Toucher une notification ouvre le centre de notifications de la session en cours. */
function NotificationLink() {
  const router = useRouter(), response = useLastNotificationResponse();
  const opened = response?.notification.request.identifier;
  useEffect(() => { if (opened) router.navigate('/notifications'); }, [opened, router]);
  return null;
}

function Navigator() {
  const { session, ready, offline, retrySession } = useSession();
  const palette = usePalette();
  if (!ready && offline) return <Screen top>
    <Copy kind="title">Pas de connexion</Copy>
    <Copy>Le réseau est absent ou trop lent. Votre session est conservée : vous n’avez pas à vous reconnecter.</Copy>
    <Action label="Réessayer" onPress={retrySession}/>
  </Screen>;
  if (!ready) return <Screen><ReadState loading error={null} onRetry={() => {}}/></Screen>;
  return <View style={{flex:1,backgroundColor:palette.background}}>
    {/* Android affiche l’app bord à bord : la fenêtre ne rétrécit plus à l’ouverture du clavier, l’espace est donc réservé ici.
        Le calcul part de la position réelle ; il vaut zéro si le système a déjà redimensionné la fenêtre. */}
    <KeyboardAvoidingView style={{flex:1}} behavior="padding" enabled={Platform.OS === 'android'}>
    <StatusBar style={palette.background === '#FFFFFF' ? 'dark' : 'light'}/>
    <Stack key={session?.user.id??'guest'} screenOptions={{headerBackButtonDisplayMode:'minimal',headerBackTitle:'Retour',headerTintColor:palette.blue,headerStyle:{backgroundColor:palette.surface},headerTitleStyle:{fontFamily:'JakartaMedium',fontSize:16},contentStyle:{backgroundColor:palette.background}}}>
      <Stack.Screen name="index" options={{headerShown:false}}/>
      <Stack.Screen name="+not-found" options={{title:'Page introuvable'}}/>
      <Stack.Screen name="demande-client" options={{title:'Votre demande'}}/>
      <Stack.Screen name="retrouver" options={{headerShown:false}}/>
      <Stack.Screen name="aide-mobile" options={{title:'Aide'}}/>
      <Stack.Screen name="catalogue" options={{headerShown:false}}/>
      <Stack.Screen name="conseils" options={{title:'Conseils'}}/>
      <Stack.Screen name="candidature" options={{title:'Candidature'}}/>
      <Stack.Screen name="a-propos" options={{title:'À propos'}}/>
      <Stack.Screen name="prestation/[slug]" options={{title:'Votre dépannage', presentation:'card'}}/>
      <Stack.Screen name="mot-de-passe-oublie" options={{headerShown:false}}/>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="bienvenue" options={{headerShown:false}}/>
        <Stack.Screen name="compte" options={{headerShown:false}}/>
        <Stack.Screen name="connexion" options={{headerShown:false}}/>
        <Stack.Screen name="inscription" options={{headerShown:false}}/>
      </Stack.Protected>
      <Stack.Protected guard={Boolean(session)}>
        <Stack.Screen name="(espace)" options={{headerShown:false}}/>
        <Stack.Screen name="notification-preferences" options={{title:"Notifications",headerTitleStyle:{fontFamily:"JakartaMedium",fontSize:16}}}/>
        <Stack.Screen name="mes-donnees" options={{title:'Mes données'}}/>
        <Stack.Screen name="adresses" options={{title:'Mes adresses'}}/>
        <Stack.Screen name="planning" options={{title:'Planning'}}/>
        <Stack.Screen name="versements" options={{title:'Versements'}}/>
        <Stack.Screen name="rayon" options={{title:'Rayon de mission'}}/>
        <Stack.Screen name="notifications" options={{title:'Votre espace',headerTitleStyle:{fontFamily:'JakartaMedium',fontSize:16}}}/>
        <Stack.Screen name="organisation/demande" options={{title:"Nouvelle demande"}}/>
        <Stack.Screen name="organisation/interventions" options={{title:'Interventions entreprise'}}/>
        <Stack.Screen name="organisation/contrats" options={{title:'Contrats'}}/>
        <Stack.Screen name="organisation/rapports" options={{title:'Rapports'}}/>
        <Stack.Screen name="organisation/sla" options={{title:'Délais (SLA)'}}/>
        <Stack.Screen name="organisation/approbations" options={{title:'Approbations'}}/>
        <Stack.Screen name="contrat/[id]" options={{title:'Contrat'}}/>
        <Stack.Screen name="approbation/[id]" options={{title:'Approbation'}}/>
        <Stack.Screen name="organisation/[id]" options={{title:'Organisation'}}/>
        <Stack.Screen name="site/[id]" options={{title:'Site'}}/>
        <Stack.Screen name="annuaire/[id]" options={{title:'Fiche'}}/>
        <Stack.Screen name="demande" options={{title:'Nouvelle demande'}}/>
        <Stack.Screen name="offre/[id]" options={{title:"Offre de mission"}}/>
        <Stack.Screen name="dossier/[id]" options={{title:'Intervention'}}/>
        <Stack.Screen name="dossier/messages" options={{title:'Messages'}}/>
        <Stack.Screen name="dossier/assistance" options={{title:"Assistance",headerTitleStyle:{fontFamily:"JakartaMedium",fontSize:16}}}/>
        <Stack.Screen name="dossier/assistance-suivi" options={{title:"Assistance",headerTitleStyle:{fontFamily:"JakartaMedium",fontSize:16}}}/>
      </Stack.Protected>
    </Stack>
    </KeyboardAvoidingView>
    {session && Platform.OS !== 'web' && <NotificationLink/>}
    <GlobalMobileChrome/>
    <KeyboardDoneBar/>
  </View>;
}

export default function Root() {
  const [ready,error] = useFonts({
    JakartaRegular: require('../../assets/fonts/plus-jakarta-sans-400.ttf'),
    JakartaMedium: require('../../assets/fonts/plus-jakarta-sans-500.ttf'),
    JakartaSemiBold: require('../../assets/fonts/plus-jakarta-sans-600.ttf'),
    JakartaBold: require('../../assets/fonts/plus-jakarta-sans-700.ttf'),
  });
  if (!ready&&!error) return null;
  return <SessionProvider><Navigator/></SessionProvider>;
}
