import { apiRequest, apiUpload } from "./client";

export const settingsApi = {
  get: () => apiRequest<{ data: Record<string, unknown> }>("/settings"),
  update: (body: unknown) => apiRequest("/settings", { method: "PUT", body }),
  // slot: rentalsLogo | systemsLogo | groupLogo | signature
  uploadBranding: (slot: string, file: File) => {
    const form = new FormData();
    form.append("slot", slot);
    form.append("file", file);
    return apiUpload("/settings/branding", form) as Promise<{
      data: { slot: string; url: string };
    }>;
  },
};
