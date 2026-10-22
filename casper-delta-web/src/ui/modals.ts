import * as dom from "../dom.js";
import { EXPLORER_BASE, TRADING_INFO_DISMISSED_KEY } from "../config.js";
import { lockScroll, unlockScroll, escapeHtml, buildExplorerTxUrl, formatErrorMessageWithShortHashes } from "./utils.js";

// ---------- Error Modal Functions ----------

/**
 * Show error modal with a message
 */
export function showError(msg: string): void {
    // Show modal
    if (dom.errorModalMessage && dom.errorModalOverlay) {
        // Shorten hashes but do not link for general errors (e.g., signing cancel)
        dom.errorModalMessage.innerHTML = formatErrorMessageWithShortHashes(msg);
        dom.errorModalOverlay.classList.remove("hidden");
        lockScroll();
        // Focus panel for accessibility and ensure visibility on small screens
        if (dom.errorModalPanel) {
            dom.errorModalPanel.focus();
        }
    }
    console.error(msg);
}

/**
 * Clear/hide error modal
 */
export function clearError(): void {
    // Hide modal if open
    if (dom.errorModalOverlay) {
        dom.errorModalOverlay.classList.add("hidden");
        dom.errorModalMessage && (dom.errorModalMessage.textContent = "");
        unlockScroll();
    }
}

/**
 * Show error with transaction hash link
 */
export function showErrorWithTransaction(msg: string, hash: string): void {
    if (dom.errorModalMessage && dom.errorModalOverlay) {
        const shortened = `${hash.slice(0, 10)}…${hash.slice(-8)}`;
        const href = buildExplorerTxUrl(hash);
        const safeMsg = escapeHtml(msg);
        dom.errorModalMessage.innerHTML = `${safeMsg}<span class="mt-2 block text-xs text-slate-600 dark:text-slate-400">Tx: <a href="${href}" target="_blank" rel="noopener noreferrer" class="font-mono underline break-all">${shortened}</a></span>`;
        dom.errorModalOverlay.classList.remove("hidden");
        lockScroll();
        if (dom.errorModalPanel) {
            dom.errorModalPanel.focus();
        }
    } else {
        console.error(msg, hash.toString());
    }
}

// ---------- Transaction Display Functions ----------

/**
 * Show transaction link in the notification section
 */
export function showTransaction(hash: string): void {
    const url = `${EXPLORER_BASE.replace(/\/+$/, "")}/transaction/${hash}`;
    dom.txLinkAnchor.href = url;
    dom.txSection.classList.remove("hidden");
}

/**
 * Hide transaction notification section
 */
export function hideTransaction(): void {
    dom.txSection.classList.add("hidden");
}

// ---------- Trading Guide ----------

/**
 * Open the guide unless the user collapsed it before, and remember their choice.
 */
export function initializeTradingInfo(): void {
    try {
        dom.tradingGuide.open = localStorage.getItem(TRADING_INFO_DISMISSED_KEY) !== 'true';
    } catch {
        dom.tradingGuide.open = true;
    }
    dom.tradingGuide.addEventListener('toggle', () => {
        try {
            localStorage.setItem(TRADING_INFO_DISMISSED_KEY, String(!dom.tradingGuide.open));
        } catch { }
    });
}
