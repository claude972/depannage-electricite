"use client";

import { PublicChrome, serviceChromeHandlers } from "./public-chrome";
import { ERASURE_DELAY_TEXT } from "../../shared/erasure-notice";
import styles from "./public.module.css";
import viewStyles from "./public-views.module.css";

const go = (href: string) => window.location.assign(href);

/** Public explanation of the account deletion, inside the site header and footer. */
export function AccountDeletionPage() {
  return (
    <PublicChrome current="suppression-compte" handlers={serviceChromeHandlers(go)} onHome={() => go("/")} mainClassName={`${styles.main} ${viewStyles.main}`}>
      <div className={viewStyles.wrap}>
        <div className={viewStyles.skin} data-public-skin="info">
          <div className={`${styles.page} ${styles.document}`}>
            <h1 className={styles.title}>Supprimer mon compte DomDépannage</h1>
            <section className={styles.docSection}>
              <h2>Depuis l’application</h2>
              <p>Connectez-vous, ouvrez « Profil », puis « Supprimer mon compte », activez la confirmation et validez.</p>
            </section>
            <section className={styles.docSection}>
              <h2>Depuis le site, sans l’application</h2>
              <p>Connectez-vous à votre espace, ouvrez « Mes données » depuis votre profil et déposez une demande d’effacement.</p>
              <p><a className="button primary" href="/#auth">Me connecter pour supprimer mon compte</a></p>
            </section>
            <section className={styles.docSection}>
              <h2>Ce qui est supprimé</h2>
              <p>Votre identité et votre téléphone, vos adresses actives, vos messages et le texte de vos avis, vos préférences, les descriptions et les pièces des dossiers sans paiement, ainsi que votre accès au compte.</p>
            </section>
            <section className={styles.docSection}>
              <h2>Ce qui est conservé</h2>
              <p>Les paiements, factures et avoirs, les devis acceptés, les dossiers qui ont donné lieu à un paiement et les journaux techniques. Cette règle vaut aussi pour les comptes professionnels.</p>
            </section>
            <section className={styles.docSection}>
              <h2>Traitement de la demande</h2>
              <p>{ERASURE_DELAY_TEXT}</p>
              <p>Chaque demande est examinée avant exécution. Un dossier en cours ou non réglé doit d’abord être terminé ou annulé. Vous suivez l’avancement dans votre espace ; la suppression exécutée est définitive.</p>
            </section>
          </div>
        </div>
      </div>
    </PublicChrome>
  );
}
