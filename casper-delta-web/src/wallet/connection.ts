import * as dom from "../dom.js";
import { setConnected, setAddress, setBalances, setConsolidatedData, client, connected } from "../data/state.js";
import { refreshAllData, refreshMarketStateOnly, setFallbackValues } from "../data/fetch.js";
import { hideTransaction } from "../ui/modals.js";
import { renderTradePanel } from "../trading/tradePanel.js";
import { setAccountLoading, setCsprLoading } from "../ui/loaders.js";
import { setHistoryAccount } from "../data/txHistory.js";

// ---------- Wallet Connection State ----------
// Guard to prevent re-entrant disconnect calls (e.g., from CSPR.click callback loop)
let isDisconnecting = false;

// ---------- Wallet Connection Functions ----------

/**
 * Connect wallet (trigger CSPR.click sign in)
 */
export async function connect(): Promise<void> {
    try {
        await client.signIn();
    } catch (error) {
        console.error("Error during sign in:", error);
        throw error;
    }
}

/**
 * Handle successful connection
 */
export async function onConnect(publicKey: string, skipDataLoad: boolean = false): Promise<void> {
    // Reset disconnect guard when connecting
    isDisconnecting = false;

    setConnected(true);
    setAddress(publicKey);
    setHistoryAccount(publicKey);
    dom.addressSpan.textContent = `${publicKey.slice(0, 5)}…${publicKey.slice(-5)}`;

    // Clear old account data immediately to prevent showing stale data
    setConsolidatedData(null);
    setBalances(null);
    setFallbackValues();
    // Placeholders until the account data arrives (refreshAllData clears them).
    setAccountLoading(true);
    setCsprLoading(true);

    showSignedInLayout();

    if (!skipDataLoad) {
        // Small delay to ensure UI has time to clear before fetching new data
        await new Promise(resolve => setTimeout(resolve, 100));
        await refreshAllData();
    }
}

/**
 * Disconnect wallet
 */
export async function disconnect(): Promise<void> {
    // Prevent re-entrant calls (CSPR.click callback can trigger this again)
    if (isDisconnecting || !connected) {
        console.log("Disconnect already in progress or not connected, skipping");
        return;
    }
    isDisconnecting = true;

    try {
        await client.signOut();
    } catch (e) {
        console.warn("Error during signOut:", e);
    }

    setConnected(false);
    setAddress(null);
    setHistoryAccount(null);
    setBalances(null);
    setConsolidatedData(null);
    setFallbackValues();
    hideTransaction();

    enableDisconnectedMode();

    // Load market data without wallet
    try {
        await refreshMarketStateOnly();
    } catch (error: any) {
        console.error("Failed to load market data after disconnect:", error);
    } finally {
        isDisconnecting = false;
    }
}

// ---------- Layout Modes ----------

function showSignedInLayout(): void {
    dom.connectBtn.classList.add("hidden");
    dom.disconnectSection.classList.remove("hidden");
    dom.accountLoading.classList.add("hidden");
    dom.accountSignedOut.classList.add("hidden");
    dom.accountSignedIn.classList.remove("hidden");
    dom.walletTools.classList.remove("hidden");
    dom.activitySection.classList.remove("hidden");
    renderTradePanel();
}

/**
 * Show the signed-out layout: one sign-in call to action instead of disabled controls.
 */
export function enableDisconnectedMode(): void {
    dom.addressSpan.textContent = "";
    dom.connectBtn.classList.remove("hidden");
    dom.disconnectSection.classList.add("hidden");
    dom.addressDropdownMenu.classList.add("hidden");
    dom.accountLoading.classList.add("hidden");
    dom.accountSignedOut.classList.remove("hidden");
    dom.accountSignedIn.classList.add("hidden");
    setAccountLoading(false);
    setCsprLoading(false);
    dom.walletTools.classList.add("hidden");
    dom.activitySection.classList.add("hidden");
    renderTradePanel();
}
