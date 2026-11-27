import type { IconName } from '../design/icons/Icon.js';

/** Entrée de navigation (routes SPA du §7.2). */
export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  adminOnly?: boolean;
}

export interface NavGroup {
  label: string;
  items: readonly NavItem[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: 'Au quotidien',
    items: [
      { to: '/', label: 'Accueil', icon: 'home' },
      { to: '/entree', label: 'Entrée de stock', icon: 'arrow-in' },
      { to: '/sortie', label: 'Sortie de stock', icon: 'arrow-out' },
      { to: '/transfert', label: 'Transfert', icon: 'transfer' },
      { to: '/scanner', label: 'Scanner', icon: 'scan' },
      { to: '/alertes', label: 'Alertes', icon: 'bell' },
    ],
  },
  {
    label: 'Stock',
    items: [
      { to: '/produits', label: 'Produits', icon: 'box' },
      { to: '/lots', label: 'Lots et péremptions', icon: 'clock' },
      { to: '/inventaires', label: 'Inventaires', icon: 'clipboard' },
      { to: '/trousses', label: 'Trousses d’urgence', icon: 'kit' },
      { to: '/a-commander', label: 'À commander', icon: 'cart' },
      { to: '/mouvements', label: 'Mouvements', icon: 'history' },
      { to: '/exports', label: 'Exports', icon: 'download' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/admin/utilisateurs', label: 'Utilisateurs', icon: 'user', adminOnly: true },
      { to: '/admin/categories', label: 'Catégories', icon: 'list', adminOnly: true },
      { to: '/admin/emplacements', label: 'Emplacements', icon: 'box', adminOnly: true },
      { to: '/admin/import', label: 'Import de produits', icon: 'arrow-in', adminOnly: true },
      { to: '/admin/parametres', label: 'Paramètres', icon: 'settings', adminOnly: true },
      { to: '/admin/email', label: 'E-mail', icon: 'bell', adminOnly: true },
      { to: '/admin/sauvegardes', label: 'Sauvegardes', icon: 'shield', adminOnly: true },
      { to: '/admin/audit', label: 'Journal d’audit', icon: 'list', adminOnly: true },
      { to: '/admin/systeme', label: 'Système', icon: 'settings', adminOnly: true },
    ],
  },
];

/** Barre basse du téléphone (< 600 px) : 4 entrées (§10.6). */
export const BOTTOM_NAV: readonly NavItem[] = [
  { to: '/', label: 'Accueil', icon: 'home' },
  { to: '/scanner', label: 'Scanner', icon: 'scan' },
  { to: '/produits', label: 'Stock', icon: 'box' },
  { to: '/alertes', label: 'Alertes', icon: 'bell' },
];

export function visibleGroups(isAdmin: boolean): NavGroup[] {
  return NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => isAdmin || !i.adminOnly),
  })).filter((g) => g.items.length > 0);
}

/** Titre de la page associée à un chemin (titre du document, annonce de navigation). */
export function labelForPath(pathname: string): string | undefined {
  for (const g of NAV_GROUPS) for (const i of g.items) if (i.to === pathname) return i.label;
  return undefined;
}
