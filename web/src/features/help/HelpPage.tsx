import type { ReactElement } from 'react';
import { Link } from 'react-router';
import { usePageTitle } from '../../app/page-title.js';
import { Banner } from '../../design/components/Banner.js';
import { Card, PageHeader } from '../../design/components/Card.js';
import { StatusBadge } from '../../design/components/StatusBadge.js';
import { useSession } from '../../session/session-context.js';
import styles from './HelpPage.module.css';

const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'développement';

/** Aide, premiers pas, légende des états, licence et accessibilité (§7.2, ENF-24/25). */
export function HelpPage(): ReactElement {
  const { user } = useSession();
  usePageTitle('Aide');
  return (
    <>
      <PageHeader
        title="Aide"
        intro="Les réponses aux questions les plus courantes. L’aide est toujours au même endroit : en haut à droite de l’écran."
      />
      <nav aria-label="Sommaire de l’aide" className={styles.toc}>
        <ul>
          <li>
            <a href="#premiers-pas">Premiers pas</a>
          </li>
          <li>
            <a href="#etats">Comprendre les pastilles d’état</a>
          </li>
          <li>
            <a href="#questions">Questions fréquentes</a>
          </li>
          <li>
            <a href="#a-propos">À propos, licence et accessibilité</a>
          </li>
        </ul>
      </nav>

      <Card id="premiers-pas" title="Premiers pas">
        <ol className={styles.steps}>
          <li>
            <strong>Réceptionner une livraison</strong> : « Entrée de stock », scannez chaque boîte
            (le lot et la date de péremption se remplissent seuls avec un code DataMatrix), indiquez
            la quantité et l’emplacement, puis validez.
          </li>
          <li>
            <strong>Sortir un produit</strong> : « Sortie de stock », scannez la boîte. Le lot qui
            périme en premier est proposé ; validez en un clic.
          </li>
          <li>
            <strong>Surveiller</strong> : l’accueil montre les produits périmés, en rupture, en
            stock bas et ceux qui périment bientôt.
          </li>
          <li>
            <strong>Commander</strong> : « À commander » liste les produits sous leur seuil avec une
            quantité suggérée, exportable en PDF ou Excel.
          </li>
        </ol>
        <Banner tone="warning" title="Aucune donnée patient">
          <p>
            Ne saisissez jamais de nom ni d’information sur un patient, y compris dans les notes.
          </p>
        </Banner>
      </Card>

      <Card id="etats" title="Comprendre les pastilles d’état">
        <p>Chaque état est indiqué par une couleur, une forme d’icône et un texte.</p>
        <ul className={styles.legend}>
          <li>
            <StatusBadge status="ok" /> la quantité est suffisante.
          </li>
          <li>
            <StatusBadge status="low" /> la quantité est passée sous le seuil : pensez à commander.
          </li>
          <li>
            <StatusBadge status="expiring" label="Périme dans 6 j" /> un lot arrive à péremption.
          </li>
          <li>
            <StatusBadge status="out" /> plus aucune unité utilisable.
          </li>
          <li>
            <StatusBadge status="expired" /> le lot est périmé : à sortir du stock.
          </li>
          <li>
            <StatusBadge status="cold" /> produit de la chaîne du froid (réfrigérateur).
          </li>
          <li>
            <StatusBadge status="narcotic" /> produit stupéfiant : registre réglementaire à tenir à
            part.
          </li>
        </ul>
      </Card>

      <Card id="questions" title="Questions fréquentes">
        <h3>J’ai oublié mon mot de passe</h3>
        <p>
          Demandez à un administrateur du cabinet : il peut vous donner un mot de passe temporaire,
          que vous changerez à la connexion suivante.
        </p>
        <h3>J’ai été déconnecté</h3>
        <p>
          Par sécurité, la session se ferme après une période sans activité. Un message vous
          prévient deux minutes avant : choisissez « Rester connecté ».
        </p>
        <h3>Le logiciel indique « Serveur injoignable »</h3>
        <p>
          Vérifiez que l’ordinateur qui héberge le logiciel est allumé et que votre poste est sur le
          réseau du cabinet. Internet n’est pas nécessaire.
        </p>
        <h3>Je me suis trompé dans une sortie</h3>
        <p>
          Juste après l’enregistrement, utilisez « Annuler » dans le message de confirmation. Plus
          tard, l’annulation se fait depuis « Mouvements ».
        </p>
        {user && (
          <p>
            Vos préférences d’affichage (thème clair ou sombre) se règlent dans{' '}
            <Link to="/compte">Mon compte</Link>.
          </p>
        )}
      </Card>

      <Card id="a-propos" title="À propos, licence et accessibilité">
        <dl className={styles.facts}>
          <dt>Version</dt>
          <dd>{VERSION}</dd>
          <dt>Licence</dt>
          <dd>
            Logiciel libre sous licence GNU AGPL version 3 ou ultérieure. Vous pouvez l’utiliser,
            l’étudier, le modifier et le redistribuer ; le texte de la licence est fourni avec le
            logiciel (fichier LICENSE).
          </dd>
          <dt>Avertissement</dt>
          <dd>
            Outil d’aide à la gestion des stocks : il ne remplace ni le registre réglementaire des
            stupéfiants, ni la vérification visuelle des dates de péremption avant usage, et ne
            constitue pas un dispositif médical.
          </dd>
          <dt>Données</dt>
          <dd>
            Toutes les données restent sur l’ordinateur du cabinet ; aucune information n’est
            envoyée sur Internet, sauf les e-mails d’alerte si l’administrateur les active.
          </dd>
          <dt>Accessibilité</dt>
          <dd>
            Conformité visée : RGAA 4.1 / WCAG 2.2 niveau AA (navigation au clavier, contrastes,
            lecteurs d’écran, zoom à 200 %). État de conformité : en cours d’évaluation ; la
            déclaration d’accessibilité est fournie avec la documentation. Signalez toute difficulté
            à l’administrateur du cabinet.
          </dd>
        </dl>
      </Card>
    </>
  );
}
