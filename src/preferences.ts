/**
 * Presentation preferences, the only thing kept between visits. The polygon
 * itself always starts fresh as the upright triangle.
 */
export interface Preferences {
  /** Jump straight to each new shape instead of morphing into it. */
  reducedMotion: boolean;
}

const PREFS_KEY = "angledrag.prefs.v1";

function systemReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function loadPreferences(): Preferences {
  let stored: Partial<Preferences> = {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) stored = JSON.parse(raw) as Partial<Preferences>;
  } catch {
    /* storage may be unavailable or corrupt; fall back to defaults */
  }
  return {
    // Honor the OS setting unless the learner has explicitly chosen otherwise.
    reducedMotion: typeof stored.reducedMotion === "boolean" ? stored.reducedMotion : systemReducedMotion(),
  };
}

export function savePreferences(prefs: Preferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* preferences are non-essential */
  }
}
