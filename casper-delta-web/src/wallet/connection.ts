import type { AccountInfo } from "casper-delta-wasm-client";
import * as dom from "../dom.js";
import { setConnected, setAddress, setBalances, setConsolidatedData, client, connected, address } from "../data/state.js";
import { refreshAllData, refreshMarketStateOnly, setFallbackValues } from "../data/fetch.js";
import { hideTransaction } from "../ui/modals.js";
import { renderTradePanel } from "../trading/tradePanel.js";
import { setAccountLoading, setCsprLoading } from "../ui/loaders.js";
import { setHistoryAccount } from "../data/txHistory.js";

// The CSPR.click top bar owns sign in, the account menu, switching accounts and sign out. This
// module only follows the account it reports and lays the page out for it.

/** Opens CSPR.click's wallet dialog, the same one as the top bar's "Sign in". */
export async function connect(): Promise<void> {
    await client.signIn();
}

/**
 * The account CSPR.click reports changed. `loadData` is false during start-up, which loads the
 * data itself once it knows whether a session was restored.
 */
export async function onAccountChange(account: AccountInfo | null, loadData = true): Promise<void> {
    if (!account) {
        if (connected) await onSignedOut(loadData);
        else enableDisconnectedMode();
        return;
    }
    if (connected && address === account.publicKey) return;
    await onConnect(account.publicKey, loadData);
}

async function onConnect(publicKey: string, loadData: boolean): Promise<void> {
    setConnected(true);
    setAddress(publicKey);
    setHistoryAccount(publicKey);

    // Clear the previous account's data at once so it is never shown for this one.
    setConsolidatedData(null);
    setBalances(null);
    setFallbackValues();
    setAccountLoading(true);
    setCsprLoading(true);
    showSignedInLayout();

    if (loadData) await refreshAllData();
}

async function onSignedOut(loadData: boolean): Promise<void> {
    setConnected(false);
    setAddress(null);
    setHistoryAccount(null);
    setBalances(null);
    setConsolidatedData(null);
    setFallbackValues();
    hideTransaction();
    enableDisconnectedMode();

    if (loadData) {
        try {
            await refreshMarketStateOnly();
        } catch (error: any) {
            console.error("Failed to load market data after sign out:", error);
        }
    }
}

// ---------- Layout Modes ----------

/** Placeholders in the account card while a restored session is being confirmed. */
export function showAccountPending(): void {
    dom.accountLoading.classList.remove("hidden");
    dom.accountSignedOut.classList.add("hidden");
    dom.accountSignedIn.classList.add("hidden");
}

function showSignedInLayout(): void {
    dom.accountLoading.classList.add("hidden");
    dom.accountSignedOut.classList.add("hidden");
    dom.accountSignedIn.classList.remove("hidden");
    dom.walletTools.classList.remove("hidden");
    dom.activitySection.classList.remove("hidden");
    renderTradePanel();
}

/** The signed-out layout: one sign-in call to action instead of disabled controls. */
export function enableDisconnectedMode(): void {
    dom.accountLoading.classList.add("hidden");
    dom.accountSignedOut.classList.remove("hidden");
    dom.accountSignedIn.classList.add("hidden");
    setAccountLoading(false);
    setCsprLoading(false);
    dom.walletTools.classList.add("hidden");
    dom.activitySection.classList.add("hidden");
    renderTradePanel();
}
