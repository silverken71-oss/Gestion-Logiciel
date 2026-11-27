/** Modèle de document commun aux trois formats d'export (CSV, xlsx, PDF). */

export type Cell = string | number | null;

export interface ReportColumn {
  key: string;
  label: string;
  /** `int` : aligné à droite, émis comme nombre. */
  type: 'text' | 'int';
  /** Poids relatif de la largeur (PDF, xlsx). */
  weight: number;
}

export interface ReportDocument {
  /** Identifiant du rapport (nom de fichier). */
  id: string;
  title: string;
  /** Nom du cabinet, date/heure de génération et utilisateur (EF-83). */
  cabinetName: string;
  generatedAt: string;
  generatedBy: string;
  /** Lignes d'information (filtres appliqués, contexte). */
  meta: string[];
  columns: ReportColumn[];
  rows: Cell[][];
  /** Clé de colonne servant de regroupement (titres de groupe en PDF). */
  groupBy?: string;
  /** Au moins un produit stupéfiant figure dans le document : mention en pied de page (EF-66/83). */
  narcotic: boolean;
}

export const NARCOTIC_NOTICE =
  "Ce document mentionne des produits stupéfiants. Cet outil d'aide à la gestion de stock ne remplace pas le registre officiel des stupéfiants (Code de la santé publique).";

/** Texte de la ligne d'en-tête (EF-83). */
export function headerLine(doc: ReportDocument): string {
  return `${doc.cabinetName} - ${doc.title} - ${doc.generatedAt} - ${doc.generatedBy}`;
}
