/**
 * Script de la page de l'assistant (navigateur, bac à sable). Seul accès au processus principal :
 * `window.gsBureau`, exposé par le préchargement. Aucun HTML injecté (textContent uniquement).
 */
import type { EtatAssistant, ReponseCa, ReponseSimple } from '../channels.js';

interface GsBureau {
  etat(): Promise<EtatAssistant | ReponseSimple>;
  choisirPrincipal(autoStart: boolean): Promise<ReponseSimple>;
  choisirServiceLocal(): Promise<ReponseSimple>;
  rechercher(): Promise<string[]>;
  recupererCa(adresse: string): Promise<ReponseCa>;
  confirmer(adresse: string, empreinte: string): Promise<ReponseSimple>;
}

declare global {
  interface Window {
    gsBureau: GsBureau;
  }
}

const ETAPES = ['etape-choix', 'etape-principal', 'etape-secondaire', 'etape-empreinte'] as const;
type Etape = (typeof ETAPES)[number];

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Élément manquant : ${id}`);
  return node as T;
}

function afficher(etape: Etape): void {
  for (const id of ETAPES) el(id).hidden = id !== etape;
  const titre = el(etape).querySelector('h2');
  titre?.setAttribute('tabindex', '-1');
  titre?.focus();
}

function message(id: string, texte: string | null): void {
  const node = el(id);
  node.textContent = texte ?? '';
  node.hidden = texte === null;
}

async function occupe<T>(travail: () => Promise<T>): Promise<T> {
  const boutons = Array.from(document.querySelectorAll('button'));
  boutons.forEach((b) => (b.disabled = true));
  el('occupe').hidden = false;
  try {
    return await travail();
  } finally {
    boutons.forEach((b) => (b.disabled = false));
    el('occupe').hidden = true;
  }
}

let empreinteAffichee = '';

async function demanderCa(): Promise<void> {
  message('erreur-adresse', null);
  const adresse = el<HTMLInputElement>('adresse').value;
  const reponse = await occupe(() => window.gsBureau.recupererCa(adresse));
  if (!reponse.ok) {
    message('erreur-adresse', reponse.erreur);
    return;
  }
  empreinteAffichee = reponse.empreinte;
  el('hote').textContent = reponse.hote;
  const liste = el('empreinte');
  liste.replaceChildren(
    ...reponse.groupes.map((g) => {
      const li = document.createElement('li');
      li.textContent = g;
      return li;
    }),
  );
  message('erreur-empreinte', null);
  afficher('etape-empreinte');
}

async function rechercher(): Promise<void> {
  message('erreur-adresse', null);
  const trouves = await occupe(() => window.gsBureau.rechercher());
  const liste = el('resultats');
  liste.replaceChildren();
  if (trouves.length === 0) {
    message(
      'erreur-adresse',
      'Aucun poste principal trouvé. Saisissez son adresse (écran Système du poste principal).',
    );
    return;
  }
  for (const ip of trouves) {
    const li = document.createElement('li');
    const bouton = document.createElement('button');
    bouton.type = 'button';
    bouton.textContent = ip;
    bouton.addEventListener('click', () => {
      el<HTMLInputElement>('adresse').value = ip;
      void demanderCa();
    });
    li.append(bouton);
    liste.append(li);
  }
}

async function demarrer(): Promise<void> {
  const etat = await window.gsBureau.etat();
  if ('serviceExistant' in etat && etat.serviceExistant) {
    el('service-existant').hidden = false;
    el('service-inactif').hidden = etat.serviceActif;
  }
  el('btn-service').addEventListener('click', () => {
    void occupe(() => window.gsBureau.choisirServiceLocal());
  });
  el('btn-choix-principal').addEventListener('click', () => afficher('etape-principal'));
  el('btn-choix-secondaire').addEventListener('click', () => afficher('etape-secondaire'));
  for (const bouton of Array.from(document.querySelectorAll('button.retour'))) {
    bouton.addEventListener('click', () => afficher('etape-choix'));
  }
  el('btn-principal').addEventListener('click', () => {
    const auto = el<HTMLInputElement>('demarrage-auto').checked;
    void occupe(() => window.gsBureau.choisirPrincipal(auto));
  });
  el('btn-rechercher').addEventListener('click', () => void rechercher());
  el('btn-ca').addEventListener('click', () => void demanderCa());
  el('adresse').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void demanderCa();
  });
  el('btn-differe').addEventListener('click', () => {
    empreinteAffichee = '';
    afficher('etape-secondaire');
    message(
      'erreur-adresse',
      'Connexion annulée : les empreintes diffèrent. Vérifiez l’adresse ou prévenez la personne qui gère l’informatique.',
    );
  });
  el('btn-confirmer').addEventListener('click', () => {
    const adresse = el<HTMLInputElement>('adresse').value;
    void occupe(() => window.gsBureau.confirmer(adresse, empreinteAffichee)).then((r) => {
      if (!r.ok) message('erreur-empreinte', r.erreur);
    });
  });
}

document.addEventListener('DOMContentLoaded', () => void demarrer());
