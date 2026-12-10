/**
 * Script de la page de l'assistant (navigateur, bac à sable). Seul accès au processus principal :
 * `window.gsBureau`, exposé par le préchargement. Aucun HTML injecté (textContent uniquement).
 */
import type { EtatAssistant, ReponseSimple } from '../channels.js';

interface GsBureau {
  etat(): Promise<EtatAssistant | ReponseSimple>;
  choisirPrincipal(autoStart: boolean): Promise<ReponseSimple>;
  rechercher(): Promise<string[]>;
  connecter(adresse: string, code: string): Promise<ReponseSimple>;
}

declare global {
  interface Window {
    gsBureau: GsBureau;
  }
}

const ETAPES = ['etape-choix', 'etape-principal', 'etape-secondaire'] as const;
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

/** Mise en forme pendant la saisie : 4 groupes de 4 caractères séparés par des tirets. */
function formaterCode(valeur: string): string {
  const brut = valeur
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 16);
  return (brut.match(/.{1,4}/g) ?? []).join('-');
}

async function connecter(): Promise<void> {
  message('erreur-adresse', null);
  const adresse = el<HTMLInputElement>('adresse').value;
  const code = el<HTMLInputElement>('code').value;
  const reponse = await occupe(() => window.gsBureau.connecter(adresse, code));
  if (!reponse.ok) message('erreur-adresse', reponse.erreur);
}

async function rechercher(): Promise<void> {
  message('erreur-adresse', null);
  const trouves = await occupe(() => window.gsBureau.rechercher());
  const liste = el('resultats');
  liste.replaceChildren();
  el('resultats-aide').hidden = trouves.length === 0;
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
    bouton.textContent = `${ip} (non vérifié)`;
    bouton.addEventListener('click', () => {
      el<HTMLInputElement>('adresse').value = ip;
      el<HTMLInputElement>('code').focus();
    });
    li.append(bouton);
    liste.append(li);
  }
}

function versSecondaire(serviceLocal: boolean): void {
  el('service-local-aide').hidden = !serviceLocal;
  el<HTMLInputElement>('adresse').value = serviceLocal ? '127.0.0.1' : '';
  message('erreur-adresse', null);
  afficher('etape-secondaire');
}

async function demarrer(): Promise<void> {
  const etat = await window.gsBureau.etat();
  if ('serviceExistant' in etat && etat.serviceExistant) el('service-existant').hidden = false;
  el('btn-service').addEventListener('click', () => versSecondaire(true));
  el('btn-choix-principal').addEventListener('click', () => afficher('etape-principal'));
  el('btn-choix-secondaire').addEventListener('click', () => versSecondaire(false));
  for (const bouton of Array.from(document.querySelectorAll('button.retour'))) {
    bouton.addEventListener('click', () => afficher('etape-choix'));
  }
  el('btn-principal').addEventListener('click', () => {
    const auto = el<HTMLInputElement>('demarrage-auto').checked;
    void occupe(() => window.gsBureau.choisirPrincipal(auto));
  });
  el('btn-rechercher').addEventListener('click', () => void rechercher());
  el('btn-connecter').addEventListener('click', () => void connecter());
  const code = el<HTMLInputElement>('code');
  code.addEventListener('input', () => {
    code.value = formaterCode(code.value);
  });
  for (const id of ['adresse', 'code']) {
    el(id).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void connecter();
    });
  }
}

document.addEventListener('DOMContentLoaded', () => void demarrer());
