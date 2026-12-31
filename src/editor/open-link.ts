import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

/**
 * Opens a link in the user's browser.
 * @param url - The address. Anything but web and mail addresses is ignored.
 */
export function openLink(url: string): void {
  if (!/^(https?|mailto):/i.test(url)) return;
  if (isTauri()) openUrl(url).catch(console.error);
  else window.open(url, "_blank", "noopener");
}
