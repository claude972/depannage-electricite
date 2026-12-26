import type { Metadata } from "next";
import Link from "next/link";
import { ThemeSurface } from "@/components/app/theme-provider";
import { PublicHeader } from "@/components/role/public-chrome";
import { BRAND_NAME } from "@/lib/brand";
import { NOINDEX } from "@/lib/site-seo";
import styles from "./error-pages.module.css";

export const metadata: Metadata = { title: { absolute: `Page introuvable — ${BRAND_NAME}` }, robots: NOINDEX };

export default function NotFound() {
  return (
    <ThemeSurface className={styles.page} appearance="light">
      <PublicHeader />
      <main id="main" className={styles.main}>
        <section className={styles.card} aria-labelledby="not-found-title">
          <p className={styles.code}>Erreur 404</p>
          <h1 id="not-found-title">Cette page est introuvable.</h1>
          <p>Retrouvez vos demandes depuis votre espace, ou décrivez une nouvelle panne.</p>
          <div className={styles.actions}>
            <Link className={styles.primary} href="/">
              Revenir à l’accueil
            </Link>
            <Link className={styles.secondary} href="/#new">
              Nouvelle demande
            </Link>
          </div>
        </section>
      </main>
    </ThemeSurface>
  );
}
