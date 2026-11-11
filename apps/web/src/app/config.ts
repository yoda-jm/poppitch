export interface Branding {
  appName: string;
  colors: { accent: string; target: string };
}

const defaults: Branding = {
  appName: import.meta.env.VITE_APP_NAME || "PopPitch",
  colors: { accent: "#ff6fae", target: "#6fd3ff" },
};

let branding: Branding = defaults;

/** Runtime branding from /config.json (change without rebuilding), falling back to build-time values. */
export async function loadBranding(): Promise<Branding> {
  try {
    const r = await fetch("/config.json", { cache: "no-cache" });
    if (r.ok) {
      const j = (await r.json()) as Partial<Branding>;
      branding = { ...defaults, ...j, colors: { ...defaults.colors, ...(j.colors ?? {}) } };
    }
  } catch {
    // keep defaults
  }
  document.title = branding.appName;
  document.documentElement.style.setProperty("--accent", branding.colors.accent);
  document.documentElement.style.setProperty("--target", branding.colors.target);
  return branding;
}

export function getBranding(): Branding {
  return branding;
}

export const ARRANGEMENTS_BASE = (
  import.meta.env.VITE_ARRANGEMENTS_BASE_URL || "/arrangements"
).replace(/\/$/, "");
