import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";

// Branding + contact uploaded in Settings — used by the sidebar, login
// shell, PDFs (server-side) and the poster designer.
export interface SettingsBranding {
  rentalsLogoUrl?: string;
  systemsLogoUrl?: string;
  groupLogoUrl?: string;
  signatureUrl?: string;
  [key: string]: string | undefined;
}

export interface SettingsContact {
  phone?: string;
  phone2?: string;
  whatsapp?: string;
  email?: string;
  website?: string;
  locations?: string;
  address?: string;
  rentalsTagline?: string;
  systemsTagline?: string;
  [key: string]: string | undefined;
}

export interface BrandingData {
  branding: SettingsBranding;
  contact: SettingsContact;
}

// Module-level cache: every consumer shares one round-trip per session.
let cache: BrandingData | null = null;
let inflight: Promise<BrandingData> | null = null;
const listeners = new Set<(s: BrandingData) => void>();

async function loadBranding(): Promise<BrandingData> {
  if (cache) return cache;
  if (!inflight) {
    inflight = apiRequest<{ data: BrandingData }>("/settings/branding")
      .then((res) => {
        cache = res.data;
        listeners.forEach((fn) => fn(res.data));
        return res.data;
      })
      .catch(() => {
        // Offline / pre-seed: fall back to the bundled images.
        const fallback: BrandingData = { branding: {}, contact: {} };
        cache = fallback;
        return fallback;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Re-reads branding from the server (call after a logo upload/save). */
export async function refreshSettings(): Promise<BrandingData> {
  cache = null;
  return loadBranding();
}

export function useSettings(): {
  branding: SettingsBranding;
  contact: SettingsContact;
  loading: boolean;
  refresh: () => Promise<BrandingData>;
} {
  const [data, setData] = useState<BrandingData>(
    cache ?? { branding: {}, contact: {} },
  );
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    let alive = true;
    const listener = (s: BrandingData) => {
      if (alive) setData(s);
    };
    listeners.add(listener);
    loadBranding()
      .then((s) => {
        if (alive) setData(s);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
      listeners.delete(listener);
    };
  }, []);

  return {
    branding: data.branding ?? {},
    contact: data.contact ?? {},
    loading,
    refresh: refreshSettings,
  };
}

/** Logo URL helpers — fall back to the bundled images when nothing uploaded. */
export function rentalsLogo(branding: SettingsBranding | null | undefined): string {
  return branding?.rentalsLogoUrl || "/images/TranptechChairsLogo.png";
}

export function systemsLogo(branding: SettingsBranding | null | undefined): string {
  return (
    branding?.systemsLogoUrl ||
    branding?.groupLogoUrl ||
    "/images/RentalsLogo.png"
  );
}
