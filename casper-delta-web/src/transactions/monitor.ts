import * as dom from "../dom.js";
import { CurrentTransaction } from "../types.js";
import { lockScroll, unlockScroll, buildExplorerTxUrl } from "../ui/utils.js";
import { showError } from "../ui/modals.js";
import { abandonTransaction } from "../data/txHistory.js";

// ---------- Transaction Monitor State ----------
export let currentTransaction: CurrentTransaction | null = null;
let monitoringTimeoutId: any = null;

export function setCurrentTransaction(value: CurrentTransaction | null): void {
    currentTransaction = value;
}

// ---------- Button State Management ----------
// Every button that sends a transaction carries a `data-tx-button` attribute.

// Called after buttons are re-enabled, so views can re-apply their own disabled states.
let afterButtonsEnabled: (() => void) | null = null;

export function setAfterButtonsEnabled(fn: () => void): void {
    afterButtonsEnabled = fn;
}

function transactionButtons(): HTMLButtonElement[] {
    return Array.from(document.querySelectorAll<HTMLButtonElement>("[data-tx-button]"));
}

/**
 * Disable all transaction buttons during transaction processing
 */
export function disableTransactionButtons(): void {
    transactionButtons().forEach(btn => { btn.disabled = true; });
}

/**
 * Enable all transaction buttons after transaction completes
 */
export function enableTransactionButtons(): void {
    transactionButtons().forEach(btn => { btn.disabled = false; });
    afterButtonsEnabled?.();
}

// ---------- Transaction Progress UI ----------

/**
 * Show transaction progress popup
 */
export function showTransactionPopup(description: string): void {
    // Show progress overlay as full screen modal
    dom.txProgressOverlay.classList.remove("hidden");
    // Match error modal behavior: lock scroll and focus panel
    lockScroll();

    // Ensure the modal is visible by scrolling the popup into view
    if (dom.txProgressPanel) {
        // Small delay to ensure the popup is fully rendered before scrolling
        setTimeout(() => {
            dom.txProgressPanel.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
            dom.txProgressPanel.focus();
        }, 100);
    }

    // Set initial state
    dom.txProgressHash.textContent = "Preparing transaction...";
    dom.txProgressStatus.textContent = `${description} starting...`;
    dom.txProgressTime.textContent = "Connecting to wallet...";
    dom.txProgressBar.style.width = "10%";

    // Hide the basic transaction section as we're now showing progress
    dom.txSection.classList.add("hidden");

    // Set a manual timeout as a fallback
    if (monitoringTimeoutId) clearTimeout(monitoringTimeoutId);
    monitoringTimeoutId = setTimeout(() => {
        console.warn('Manual timeout triggered - transaction taking too long');
        onTransactionTimeout();
    }, 3 * 60 * 1000); // 3 minutes fallback timeout
}

/**
 * Hide transaction progress popup
 */
export function hideTransactionPopup(): void {
    cleanup();
}

/**
 * Show transaction hash in progress popup
 */
export function showTransactionHashInProgress(hash: string): void {
    const url = buildExplorerTxUrl(hash);
    dom.txProgressHash.innerHTML = `<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-orange-600 underline break-all hover:text-orange-700 dark:text-orange-400">${hash}</a>`;
}

/**
 * Cleanup transaction progress UI
 */
export function cleanup(): void {
    // Clear monitoring timeout
    if (monitoringTimeoutId) {
        clearTimeout(monitoringTimeoutId);
        monitoringTimeoutId = null;
    }

    // Reset progress UI and hide overlay
    dom.txProgressOverlay.classList.add("hidden");
    dom.txProgressBar.style.width = "0%";
    dom.txProgressBar.classList.remove("from-green-500", "to-green-600", "from-red-500", "to-red-600", "from-yellow-500", "to-yellow-600");
    dom.txProgressBar.classList.add("from-orange-500", "to-orange-600");
    dom.txProgressSpinner.classList.remove("hidden");

    // Re-enable body scrolling
    unlockScroll();

    // Ensure buttons are enabled when cleaning up
    enableTransactionButtons();
}

/**
 * Handle transaction timeout
 */
export function onTransactionTimeout(): void {
    console.warn("Transaction monitoring timed out");
    // Outcome unknown: the entry stays "pending" and is shown as unknown later.
    abandonTransaction();

    // Update UI to show timeout
    dom.txProgressBar.style.width = "100%";
    dom.txProgressBar.classList.remove("from-orange-500", "to-orange-600");
    dom.txProgressBar.classList.add("from-yellow-500", "to-yellow-600");
    dom.txProgressSpinner.classList.add("hidden");
    dom.txProgressStatus.textContent = "⏱️ Monitoring timeout";
    dom.txProgressTime.textContent = "Transaction may still be processing";

    // Show warning
    showError("Transaction monitoring timed out. The transaction may still be processing. Please check the explorer manually.");

    // Show the transaction link for manual checking
    if (currentTransaction) {
        const url = `${buildExplorerTxUrl(currentTransaction.hash)}`;
        dom.txLinkAnchor.href = url;
        dom.txSection.classList.remove("hidden");
    }

    // Re-enable buttons after timeout
    enableTransactionButtons();
    currentTransaction = null;
    // Hide progress after a delay
    setTimeout(cleanup, 1000);
}
