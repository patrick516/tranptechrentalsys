// Shared poster types, sizes and brand colours — kept out of templates.tsx
// so that file only exports components (react-refresh requirement).
import type { CSSProperties, ReactElement } from "react";

export type PosterBrand = "rentals" | "systems";
export type PosterSize = "square" | "story" | "flyer";

export interface PosterFeature {
  title: string;
  sub: string;
}

export interface PosterContent {
  line1: string;
  line2: string;
  line3: string;
  sub: string;
  features: PosterFeature[]; // exactly 3
  cta: string;
  phone: string;
  locations: string;
  tagline: string;
}

export interface PosterTemplateProps {
  brand: PosterBrand;
  content: PosterContent;
  logoUrl: string;
  /** dataURL of a custom background photo, or "" for preset backgrounds. */
  backgroundImage: string;
  /** CSS background (gradient/solid) overriding the template default. */
  presetCss?: string;
  width: number;
  height: number;
  style?: CSSProperties;
}

export interface PosterTemplateDef {
  id: string;
  brand: PosterBrand;
  label: string;
  component: (props: PosterTemplateProps) => ReactElement;
}

export const SIZES: Record<PosterSize, { w: number; h: number; label: string }> = {
  square: { w: 1080, h: 1080, label: "Square 1080×1080" },
  story: { w: 1080, h: 1920, label: "Story 1080×1920" },
  flyer: { w: 1240, h: 1754, label: "Flyer A4" },
};

export const BRAND_COLORS: Record<
  PosterBrand,
  { blue: string; green: string; navy: string }
> = {
  rentals: { blue: "#005098", green: "#289030", navy: "#101D29" },
  systems: { blue: "#0E7C86", green: "#16A34A", navy: "#0B1B2B" },
};
