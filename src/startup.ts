import { decode } from './codec';
import { studioStart, validateSettings, type Settings } from './model';
import { read } from './storage';

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

/** The saved work in progress, without the warning that each session starts with off. */
export function savedDraft(): Settings {
  let draft: Settings;
  try {
    draft = validateSettings(read('draft', studioStart));
  } catch {
    // A stale or corrupt local draft is not the user's link error: start from defaults quietly.
    draft = studioStart;
  }
  return { ...draft, cl_crosshair_friendly_warning: 0 };
}

/** The crosshair the studio opens with: a shared link, else the saved draft, else the studio start. */
export function initial(): { settings: Settings; error?: string; note?: string; linked?: boolean } {
  const params = new URLSearchParams(location.search);
  const linked =
    !!(params.get('code') || params.get('crosshair') || params.get('settings')) ||
    /^\/cs/i.test(location.pathname);
  if (!linked) return { settings: savedDraft() };
  try {
    // The importer's link decoder, so opening a link and pasting it give the same crosshair.
    const result = decode(location.href);
    return { linked: true, settings: result.settings, note: result.note };
  } catch (error) {
    // A broken link must not replace the work in progress, which autosave would otherwise overwrite.
    return { settings: savedDraft(), error: message(error) };
  }
}

export function download(text: string, name: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  // Some browsers ignore a click on a link that is not in the document.
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
