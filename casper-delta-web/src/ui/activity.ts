import * as dom from "../dom.js";
import { buildExplorerTxUrl } from "./utils.js";
import { getHistory, onHistoryChange, clearHistory, TxEntry, TxKind } from "../data/txHistory.js";

// ---------- Recent Activity Card ----------

const COLLAPSED_COUNT = 5;
// After this long without a result we can't tell what happened (e.g. the page was closed).
const UNKNOWN_AFTER_MS = 15 * 60 * 1000;

const TITLES: Record<TxKind, string> = {
    "open-long": "Open long",
    "open-short": "Open short",
    "close-long": "Close long",
    "close-short": "Close short",
    "flip-to-long": "Flip short to long",
    "flip-to-short": "Flip long to short",
    "approve": "Approve WCSPR",
    "wrap": "Wrap CSPR",
    "unwrap": "Unwrap WCSPR",
    "faucet": "Claim test WCSPR",
};

const STATUS_STYLES = {
    pending: { label: "Pending", className: "badge bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" },
    unknown: { label: "Unknown", className: "badge bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
    success: { label: "Confirmed", className: "badge bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
    failed: { label: "Failed", className: "badge bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
    expired: { label: "Expired", className: "badge bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
};

let expanded = false;
let clearArmed: ReturnType<typeof setTimeout> | null = null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

function relativeTime(ms: number): string {
    const seconds = Math.round((Date.now() - ms) / 1000);
    if (seconds < 60) return "just now";
    const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    if (seconds < 3600) return rtf.format(-Math.floor(seconds / 60), "minute");
    if (seconds < 86400) return rtf.format(-Math.floor(seconds / 3600), "hour");
    if (seconds < 7 * 86400) return rtf.format(-Math.floor(seconds / 86400), "day");
    return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function sideMarker(kind: TxKind): HTMLElement | null {
    if (kind.endsWith("long")) return el("span", "text-emerald-600 dark:text-emerald-400", "▲");
    if (kind.endsWith("short")) return el("span", "text-rose-600 dark:text-rose-400", "▼");
    return null;
}

function renderEntry(entry: TxEntry): HTMLLIElement {
    const row = el("li", "flex items-center justify-between gap-3 py-3");

    const info = el("div", "min-w-0");
    const title = el("div", "flex items-center gap-1.5 text-sm font-medium");
    const marker = sideMarker(entry.kind);
    if (marker) {
        marker.setAttribute("aria-hidden", "true");
        title.append(marker);
    }
    title.append(TITLES[entry.kind] ?? entry.kind);
    info.append(title);

    const details = [entry.amount, relativeTime(entry.sentAt)].filter(Boolean).join(" · ");
    const meta = el("div", "text-xs tabular-nums text-slate-500 dark:text-slate-400");
    const when = el("span", "", details);
    when.title = new Date(entry.sentAt).toLocaleString();

    // The hash itself links to the explorer.
    const hash = entry.hash.replace(/^0x/i, "");
    const link = el("a", "font-mono underline decoration-slate-300 underline-offset-2 hover:text-orange-600 hover:decoration-orange-600 dark:decoration-slate-600 dark:hover:text-orange-400",
        `${hash.slice(0, 6)}…${hash.slice(-4)}`);
    link.href = buildExplorerTxUrl(entry.hash);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = `${hash}\nView on the explorer`;
    link.setAttribute("aria-label", `Transaction ${hash.slice(0, 6)}, view on the explorer`);

    meta.append(when, " · ", link);
    info.append(meta);

    if (entry.status === "failed" && entry.error) {
        const error = el("div", "mt-0.5 truncate text-xs text-red-700 dark:text-red-400", entry.error);
        error.title = entry.error;
        info.append(error);
    }

    const isUnknown = entry.status === "pending" && Date.now() - entry.sentAt > UNKNOWN_AFTER_MS;
    const style = STATUS_STYLES[isUnknown ? "unknown" : entry.status];
    const badge = el("span", style.className, style.label);
    if (isUnknown) badge.title = "No result was recorded. Check the explorer.";
    badge.classList.add("shrink-0");

    row.append(info, badge);
    return row;
}

export function renderActivity(): void {
    const history = getHistory();
    const visible = expanded ? history : history.slice(0, COLLAPSED_COUNT);

    dom.activityList.replaceChildren(...visible.map(renderEntry));
    dom.activityEmpty.classList.toggle("hidden", history.length > 0);
    dom.activityClearBtn.classList.toggle("hidden", history.length === 0);

    const hiddenCount = history.length - COLLAPSED_COUNT;
    dom.activityMoreBtn.classList.toggle("hidden", hiddenCount <= 0);
    dom.activityMoreBtn.textContent = expanded ? "Show less" : `Show ${hiddenCount} more`;
}

function resetClearButton(): void {
    if (clearArmed) clearTimeout(clearArmed);
    clearArmed = null;
    dom.activityClearBtn.textContent = "Clear";
}

export function initActivity(): void {
    onHistoryChange(() => {
        resetClearButton();
        renderActivity();
    });

    dom.activityMoreBtn.addEventListener("click", () => {
        expanded = !expanded;
        renderActivity();
    });

    // Two-step clear instead of a blocking confirm() dialog.
    dom.activityClearBtn.addEventListener("click", () => {
        if (clearArmed) {
            resetClearButton();
            clearHistory();
            return;
        }
        dom.activityClearBtn.textContent = "Click again to clear";
        clearArmed = setTimeout(resetClearButton, 4000);
    });

    // Keep "5 minutes ago" labels current.
    setInterval(renderActivity, 60_000);
    renderActivity();
}
