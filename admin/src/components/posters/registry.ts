// Registry of available poster templates — separate from templates.tsx so
// that component files only export components (react-refresh requirement).
import type { PosterTemplateDef } from "./config";
import {
  BlankTemplate,
  RentalsPartyTemplate,
  RentalsShowcaseTemplate,
  SystemsCorporateTemplate,
  SystemsDarkTemplate,
} from "./templates";

export const TEMPLATES: PosterTemplateDef[] = [
  {
    id: "rentals-party",
    brand: "rentals",
    label: "Rentals · Party or Celebration",
    component: RentalsPartyTemplate,
  },
  {
    id: "rentals-showcase",
    brand: "rentals",
    label: "Rentals · Product Showcase",
    component: RentalsShowcaseTemplate,
  },
  {
    id: "systems-corporate",
    brand: "systems",
    label: "Systems · Corporate Light",
    component: SystemsCorporateTemplate,
  },
  {
    id: "systems-dark",
    brand: "systems",
    label: "Systems · Dark Tech",
    component: SystemsDarkTemplate,
  },
  {
    id: "blank",
    brand: "rentals",
    label: "Blank · Brand Gradient",
    component: BlankTemplate,
  },
];
