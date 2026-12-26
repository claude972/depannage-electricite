import { feeNotice } from '../../../../shared/artisan-dues-ui';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';
import { ArtisanApplication } from '@/components/artisan-application';
import { PublicTabs } from '@/components/mobile-chrome';
import { publicPhotos, PublicLink } from '@/components/mobile-public-content';
import { Action, Card, Copy, ReadState, Screen } from '@/components/ui';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/use-workspace';

export default function Candidature() {
  const { session } = useSession();
  return session ? <Member token={session.access_token} actor={session.user.id} /> : <Visitor />;
}

function Visitor() {
  const router = useRouter();
  return <Screen footer={<PublicTabs />}>
    <Copy kind="title">Rejoindre le réseau d’électriciens</Copy>
    <Card>
      <Image source={publicPhotos.electrician} contentFit="cover" style={styles.photo} accessible={false} />
      <Copy>Recevez des propositions de mission selon votre secteur, vos compétences et vos disponibilités.</Copy>
      <Copy kind="muted">Créez votre compte, puis renseignez votre entreprise et vos justificatifs. Chaque candidature est examinée avant la première mission.</Copy>
      <Copy>{feeNotice()} Un mandat SEPA est obligatoire avant d’accepter une mission.</Copy>
      <Action label="Créer mon compte artisan" onPress={() => router.push({ pathname: '/inscription', params: { profil: 'artisan' } })} />
      <PublicLink label="J’ai déjà un compte" onPress={() => router.push('/connexion')} />
    </Card>
  </Screen>;
}

function Member({ token, actor }: { token: string; actor: string }) {
  const workspace = useWorkspace();
  const role = workspace.data?.profile.role;
  return <Screen>
    <Copy kind="title">Ma candidature</Copy>
    <ReadState loading={workspace.loading} error={workspace.error} onRetry={workspace.reload} />
    {role === 'artisan' && <Copy>{feeNotice()} Un mandat SEPA est obligatoire avant d’accepter une mission.</Copy>}
    {role === 'artisan' && <ArtisanApplication key={actor} token={token} actor={actor} />}
    {role && role !== 'artisan' && <Card><Copy>Votre compte actuel n’est pas un compte artisan. Déconnectez-vous puis créez un compte artisan avec une autre adresse e-mail pour candidater.</Copy></Card>}
  </Screen>;
}

const styles = StyleSheet.create({
  photo: { width: '100%', height: 165, borderRadius: 12 },
});
