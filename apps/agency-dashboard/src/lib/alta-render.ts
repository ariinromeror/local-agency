import { proposedSiteUrl, siteHost } from "./alta-helpers";
import { itemText, statusLook } from "./alta-view";
import type { AltaItem, AltaStatus, AltaView } from "./api";
import { el, safeHttpUrl } from "./ui";

type Ctx = AltaView["context"];

/** The dot and the word of a status: color is never the only signal. */
export function statusBadge(status: AltaStatus): HTMLElement {
  const look = statusLook(status);
  const box = document.createElement("span");
  box.className = "inline-flex items-center gap-2";
  const dot = document.createElement("span");
  dot.className = `inline-block h-2.5 w-2.5 shrink-0 rounded-full ${look.dot}`;
  dot.setAttribute("aria-hidden", "true");
  const word = document.createElement("span");
  word.className = `font-semibold ${look.text}`;
  word.textContent = look.word;
  box.append(dot, word);
  return box;
}

/** The lights of a step: badge, title and, below, how to fix it. Text only, never HTML. */
export function renderItems(
  list: HTMLElement,
  items: AltaItem[],
  ctx: Ctx,
): void {
  list.replaceChildren();
  for (const item of items) {
    const { title, fix } = itemText(item, ctx);
    const li = document.createElement("li");
    li.className =
      "rounded-md border border-[var(--color-line)] px-3 py-2 text-sm";
    const top = document.createElement("div");
    top.className = "flex flex-wrap items-center gap-2";
    const name = document.createElement("span");
    name.textContent = title;
    top.append(statusBadge(item.status), name);
    li.append(top);
    if (fix !== null) {
      const note = document.createElement("p");
      note.className = "mt-1 text-xs text-[var(--color-ink-soft)]";
      note.textContent = fix;
      li.append(note);
    }
    list.append(li);
  }
}

/** Step 2: propose the address when there is none; with one, the anti-robot steps. */
export function renderSiteStep(
  ctx: Ctx,
  slug: string,
  turnstile: AltaStatus | undefined,
): void {
  const propose = el<HTMLElement>("site-propose");
  const have = el<HTMLElement>("site-have");
  const proposal = proposedSiteUrl(slug);
  const url = ctx.site_url;
  propose.classList.toggle("hidden", url !== null || proposal === null);
  have.classList.toggle("hidden", url === null);
  if (url === null) {
    const input = el<HTMLInputElement>("site-proposal");
    if (input.value.trim() === "" && proposal) input.value = proposal;
    return;
  }
  el<HTMLElement>("site-url").textContent = url;
  el<HTMLAnchorElement>("site-open").href = safeHttpUrl(url) ?? "#";
  el<HTMLElement>("site-host").textContent = siteHost(url);
  const done = turnstile === "ok";
  el<HTMLElement>("btn-turnstile-done").classList.toggle("hidden", done);
  el<HTMLElement>("btn-turnstile-undo").classList.toggle("hidden", !done);
}
