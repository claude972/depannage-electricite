import type { Metadata } from "next";
import { ERASURE_DELAY_TEXT } from "../../shared/erasure-notice";

// Public page, readable without an account: the stores require a web address explaining how to delete it.
export const metadata: Metadata = {
  title: "Supprimer mon compte — DomDépannage",
  description: "Comment demander la suppression de votre compte DomDépannage et des données associées.",
  alternates: { canonical: "/suppression-compte" },
};

export default function Page() {
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "48px 20px", display: "grid", gap: 16, lineHeight: 1.6 }}>
      <h1>Supprimer mon compte DomDépannage</h1>
      <h2>Depuis l’application</h2>
      <p>Ouvrez « Compte », puis « Supprimer mon compte », et confirmez votre demande.</p>
      <h2>Depuis le site, sans l’application</h2>
      <p>Connectez-vous à votre espace, ouvrez « Mes données » et déposez une demande d’effacement.</p>
      <p><a className="button primary" href="/#auth">Me connecter pour supprimer mon compte</a></p>
      <h2>Ce qui est supprimé</h2>
      <p>Votre identité et votre téléphone, vos adresses actives, vos messages et le texte de vos avis, vos préférences, les descriptions et les pièces des dossiers sans paiement, ainsi que votre accès au compte.</p>
      <h2>Ce qui est conservé</h2>
      <p>Les paiements, factures et avoirs, les devis acceptés, les dossiers qui ont donné lieu à un paiement et les journaux techniques. Cette règle vaut aussi pour les comptes professionnels.</p>
      <h2>Traitement de la demande</h2>
      <p>{ERASURE_DELAY_TEXT}</p>
      <p>Chaque demande est examinée avant exécution. Un dossier en cours ou non réglé doit d’abord être terminé ou annulé. Vous suivez l’avancement dans votre espace ; la suppression exécutée est définitive.</p>
    </main>
  );
}
