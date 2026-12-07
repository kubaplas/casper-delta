import { Address } from "casper-delta-wasm-client";
import type { AccountInfo } from "casper-delta-wasm-client";

import {
    MarketWasmClient,
    FaucetableWcsprWasmClient,
    WrappedNativeTokenWasmClient,
    PositionTokenWasmClient,
} from "casper-delta-wasm-client";

// Configuration and constants
import { CONTRACT_ADDRESSES, isProductionMode } from "./config.js";

// DOM elements
import * as dom from "./dom.js";

// UI utilities and modals
import { sanitizeNumericInput } from "./ui/utils.js";
import { initializeTradingInfo, clearError, showError } from "./ui/modals.js";

// State management
import {
    setClient,
    setMarket,
    setWcspr,
    setLongToken,
    setShortToken,
    connected,
} from "./data/state.js";

// Data fetching
import { refreshAllData, refreshMarketStateOnly } from "./data/fetch.js";

// Transaction handling
import { setRefreshFunction } from "./transactions/handlers.js";
import { setAfterButtonsEnabled, currentTransaction } from "./transactions/monitor.js";
import { onTransactionSentFailure } from "./transactions/handlers.js";
import { handleCsprClickStatusUpdate } from "./transactions/callbacks.js";

// Trading operations
import { requestFaucet, wrapCspr, unwrapCspr, setUnwrapMax } from "./trading/operations.js";
import { initTradePanel, renderTradePanel, setTradePanelReady } from "./trading/tradePanel.js";
import { initActivity } from "./ui/activity.js";

// Wallet connection
import { connect, onAccountChange, enableDisconnectedMode, showAccountPending } from "./wallet/connection.js";
import { startWallet, lastWalletAccount } from "./wallet/casper.js";
import { prefetchMarket } from "./data/chainReader.js";

// ---------- Client Initialization ----------

/**
 * Account events from CSPR.click. Until start-up has finished, they only lay the page out: start-up
 * loads the data once, for whichever account (or none) it ends up with.
 */
let startupDone = false;
let resolveFirstAccount: (() => void) | null = null;

function onAccount(account: AccountInfo | null): void {
    onAccountChange(account, startupDone).catch(e => console.error("Account change failed:", e));
    resolveFirstAccount?.();
    resolveFirstAccount = null;
}

/** Resolves once CSPR.click reports the restored account (or none), at most after `timeoutMs`. */
function firstAccountReport(timeoutMs: number): Promise<void> {
    return new Promise(resolve => {
        resolveFirstAccount = resolve;
        setTimeout(resolve, timeoutMs);
    });
}

async function initializeClients(): Promise<void> {
    // Set refresh function for transaction handlers (resolve circular dependency)
    setRefreshFunction(refreshAllData);
    setAfterButtonsEnabled(renderTradePanel);

    const w = window as any;
    if (!w.CSPR_CLICK_APP_NAME || !w.CSPR_CLICK_APP_ID) throw new Error("CSPR.click is not configured");
    const client = await startWallet(w.CSPR_CLICK_APP_NAME, w.CSPR_CLICK_APP_ID, {
        onAccount,
        onTransactionStatus: handleCsprClickStatusUpdate,
    });
    setClient(client);

    // Initialize contract clients with deployed contract addresses
    const market = new MarketWasmClient(client, new Address(CONTRACT_ADDRESSES.market));

    // Initialize WCSPR client based on mode
    let wcspr;
    if (isProductionMode()) {
        // Production mode: Use WrappedNativeTokenWasmClient
        wcspr = new WrappedNativeTokenWasmClient(client, new Address(CONTRACT_ADDRESSES.wcspr));
    } else {
        // Competition mode: Use FaucetableWcsprWasmClient
        wcspr = new FaucetableWcsprWasmClient(client, new Address(CONTRACT_ADDRESSES.wcspr));
    }

    const longToken = new PositionTokenWasmClient(client, new Address(CONTRACT_ADDRESSES.longToken));
    const shortToken = new PositionTokenWasmClient(client, new Address(CONTRACT_ADDRESSES.shortToken));

    setMarket(market);
    setWcspr(wcspr);
    setLongToken(longToken);
    setShortToken(shortToken);
}

// ---------- App Mode ----------

/**
 * Production mode wraps real CSPR; competition mode hands out test WCSPR from a faucet.
 */
function applyAppMode(): void {
    const production = isProductionMode();
    dom.wrapUnwrapSection.classList.toggle("hidden", !production);
    dom.guideWrap.classList.toggle("hidden", !production);
    dom.faucetSection.classList.toggle("hidden", production);
    dom.guideFaucet.classList.toggle("hidden", production);
    dom.walletTools.querySelector("h2")!.textContent = production ? "Wrap CSPR" : "Get test WCSPR";
}

// ---------- Event Listeners ----------
function setupEventListeners(): void {
    const signIn = () => connect().catch(e => showError(`Sign in failed: ${e?.message || e}`));

    // The account card's own sign-in button opens the same dialog as the top bar's.
    dom.accountSignInBtn.addEventListener("click", signIn);
    dom.refreshBtn.addEventListener("click", refreshAllData);

    // Trade panel and its transaction history
    initTradePanel();
    initActivity();

    // Wallet tools
    dom.faucetBtn.addEventListener("click", requestFaucet);
    dom.wrapCsprBtn.addEventListener("click", wrapCspr);
    dom.unwrapCsprBtn.addEventListener("click", unwrapCspr);
    dom.unwrapMaxBtn.addEventListener("click", setUnwrapMax);
    dom.wrapAmountInput.addEventListener('input', sanitizeNumericInput);
    dom.unwrapAmountInput.addEventListener('input', sanitizeNumericInput);

    // Error modal events
    dom.errorModalClose.addEventListener("click", () => clearError());
    dom.errorModalOverlay.addEventListener("click", (event) => {
        if (event.target === dom.errorModalOverlay) {
            clearError();
        }
    });

    window.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        if (!dom.errorModalOverlay.classList.contains("hidden")) {
            clearError();
        }
    });

    // The CSPR.click SDK sometimes throws inside its own promises while sending. The wallet
    // call we await then never settles, which would leave the progress popup up until its
    // 3-minute timeout. If that happens before the transaction was sent, fail it right away.
    window.addEventListener("unhandledrejection", (event) => {
        const stack = String(event.reason?.stack || "");
        const txPopupOpen = !dom.txProgressOverlay.classList.contains("hidden");
        if (!stack.includes("cspr.click") || !txPopupOpen || currentTransaction) return;
        onTransactionSentFailure(event.reason, "The wallet couldn't send the transaction. Nothing was submitted; please try again");
    });

    // Recenter/ensure visibility on resize (especially mobile orientation changes)
    window.addEventListener("resize", () => {
        if (!dom.errorModalOverlay.classList.contains("hidden")) {
            dom.errorModalPanel.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
        if (!dom.txProgressOverlay.classList.contains("hidden")) {
            dom.txProgressPanel.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
    });
}

// ---------- Application Entry Point ----------

/**
 * Wait for CSPR.click SDK to be fully available.
 * The SDK loads synchronously before this module, but we add a safety check.
 */
async function waitForCsprClick(maxWaitMs: number = 5000): Promise<void> {
    if ((window as any).csprclick) return;
    
    const startTime = Date.now();
    while (!(window as any).csprclick) {
        if (Date.now() - startTime > maxWaitMs) {
            throw new Error("CSPR.click SDK failed to load - please refresh the page");
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
}

async function run(): Promise<void> {
    // Without a wallet session last time, CSPR.click has none to restore: lay the page out for a
    // signed-out visitor at once. Otherwise keep the account placeholders until it reports.
    const expectedAccount = lastWalletAccount();
    const expectAccount = expectedAccount !== null;

    // The data needs neither the wallet nor the contract client: start reading it now, with the
    // balances of the account CSPR.click will most likely restore.
    prefetchMarket(expectedAccount);
    applyAppMode();
    const accountReported = firstAccountReport(expectAccount ? 5000 : 0);
    if (expectAccount) showAccountPending();
    else enableDisconnectedMode();

    try {
        await initializeClients();
    } catch (err: any) {
        console.error("Failed to initialize:", err);
        showError(`Initialization failed: ${err.message || err}`);
    }
    initializeTradingInfo();
    setupEventListeners();
    setTradePanelReady();

    await accountReported;
    startupDone = true;
    try {
        if (connected) await refreshAllData();
        else {
            enableDisconnectedMode();
            await refreshMarketStateOnly();
        }
    } catch (e) {
        console.warn("Failed to load initial data:", e);
    }
}

// Start the application
run();
