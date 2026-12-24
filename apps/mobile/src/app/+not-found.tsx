import { useRouter } from 'expo-router';
import { Action, Copy, Screen } from '@/components/ui';

/** Lien périmé ou mal recopié : le reste de l’application reste accessible, en français. */
export default function NotFound() {
  const router = useRouter();
  return <Screen>
    <Copy kind="title">Page introuvable</Copy>
    <Copy>Ce lien ne correspond à aucune page de l’application. Il est peut-être incomplet ou périmé.</Copy>
    <Action label="Revenir à l’accueil" onPress={() => router.replace('/')} />
  </Screen>;
}
