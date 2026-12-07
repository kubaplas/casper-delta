import init, {
    Address,
    OdraWasmClient,
    getCurrentAccount,
} from "casper-delta-wasm-client";

import {
    MarketWasmClient,
    FaucetableWcsprWasmClient,
    WrappedNativeTokenWasmClient,
    PositionTokenWasmClient,
} from "casper-delta-wasm-client";

// Configuration and constants
import { CONTRACT_ADDRESSES, isProductionMode, RPC_URL, CHAIN_NAME } from "./config.js";

// DOM elements
import * as dom from "./dom.js";

// UI utilities and modals
import { sanitizeNumericInput } from "./ui/utils.js";
import { initializeTradingInfo, clearError, showError } from "./ui/modals.js";
import { initTheme, toggleTheme } from "./ui/theme.js";

// State management
import {
    setClient,
    setMarket,
    setWcspr,
    setLongToken,
    setShortToken,
    setConnected,
    setAddress,
    client as stateClient,
    address as stateAddress,
} from "./data/state.js";

// Data fetching
import { refreshAllData, refreshMarketStateOnly } from "./data/fetch.js";

// Transaction handling
import { setRefreshFunction } from "./transactions/handlers.js";
import { setAfterButtonsEnabled, currentTransaction } from "./transactions/monitor.js";
import { onTransactionSentFailure } from "./transactions/handlers.js";
import { setupCsprClickCallbacks, setOnConnectCallback, setOnDisconnectCallback } from "./transactions/callbacks.js";

// Trading operations
import { requestFaucet, wrapCspr, unwrapCspr, setUnwrapMax } from "./trading/operations.js";
import { initTradePanel, renderTradePanel, setTradePanelReady } from "./trading/tradePanel.js";
import { initActivity } from "./ui/activity.js";

// Wallet connection
import { connect, disconnect, onConnect, enableDisconnectedMode } from "./wallet/connection.js";

// Track whether CSPR.click auto-restored a wallet session during init
let walletRestoredDuringInit = false;
let resolveWalletCheck: (() => void) | null = null;

// During init phase: do UI setup only, don't load data (run() will handle it)
async function onConnectInitPhase(publicKey: string): Promise<void> {
    walletRestoredDuringInit = true;
    await onConnect(publicKey, true);
    // Resolve the wait immediately — no need to wait the full timeout
    if (resolveWalletCheck) {
        resolveWalletCheck();
        resolveWalletCheck = null;
    }
}

/**
 * Wait for CSPR.click to potentially auto-restore a session.
 * Resolves immediately if onSignedIn fires, or after timeout.
 */
function waitForWalletRestore(timeoutMs: number = 2000): Promise<void> {
    if (walletRestoredDuringInit) return Promise.resolve();
    return new Promise<void>(resolve => {
        resolveWalletCheck = resolve;
        setTimeout(() => {
            resolveWalletCheck = null;
            resolve();
        }, timeoutMs);
    });
}

// ---------- Client Initialization ----------
async function initializeClients(): Promise<void> {
    // Initialize WASM
    await init();

    // Set refresh function for transaction handlers (resolve circular dependency)
    setRefreshFunction(refreshAllData);
    setAfterButtonsEnabled(renderTradePanel);

    // Set up CSPR.click callbacks after WASM is initialized.
    // This registers noop callbacks in the WASM CALLBACKS map and JS handlers.
    setupCsprClickCallbacks();

    // CRITICAL: The WASM init() registers a listener for 'csprclick:loaded' that
    // sets up its event closures (signed_in, switched_account, etc.) via
    // window.csprclick.on(). But the SDK fires 'csprclick:loaded' before WASM
    // loads, so the WASM listener never fires and its event closures are never
    // registered. Without them, the WASM internal ACCOUNT stays NULL and
    // getCurrentAccount() always fails.
    //
    // Fix: dispatch a synthetic 'csprclick:loaded' so the WASM closures register,
    // then replay any stored sign-in event to populate ACCOUNT.
    const win = window as any;
    if (win.csprclick) {
        // Track how many callbacks existed before, so we can identify the newly
        // registered WASM closures and replay only to them (avoiding double-fire
        // of JS handlers).
        const signedInCountBefore = (win._csprClickCallbacksByEvent?.['csprclick:signed_in'] || []).length;

        window.dispatchEvent(new CustomEvent('csprclick:loaded'));

        const allCbs = win._csprClickCallbacksByEvent?.['csprclick:signed_in'] || [];
        const wasmCbs = allCbs.slice(signedInCountBefore);

        const storedSignIn = win._csprClickLastEventData?.['csprclick:signed_in'];
        if (storedSignIn && wasmCbs.length > 0) {
            console.log("[init] Replaying stored sign-in event to WASM closures");
            for (const cb of wasmCbs) {
                try { cb(storedSignIn); } catch (e: any) {
                    console.warn("[init] Replay callback error:", e?.message || e);
                }
            }
            // Verify ACCOUNT was populated
            try {
                getCurrentAccount();
                console.log("[init] WASM ACCOUNT set successfully after replay");
            } catch (e) {
                console.warn("[init] WASM ACCOUNT still not set after replay:", e);
            }
        }
    }

    // Set onConnect and disconnect callbacks
    // During init, use the init-phase callback that skips data loading
    setOnConnectCallback(onConnectInitPhase);
    setOnDisconnectCallback(disconnect);

    // Initialize the base client
    const client = new OdraWasmClient(
        RPC_URL,
        // The client's view calls go through speculative execution, which no public node offers
        // any more. The web reads storage instead (data/chainReader.ts) and uses the client only to
        // send transactions, so the plain RPC node is passed here.
        RPC_URL,
        CHAIN_NAME
    );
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

    // Connection buttons
    dom.connectBtn.addEventListener("click", signIn);
    dom.accountSignInBtn.addEventListener("click", signIn);
    dom.disconnectBtn.addEventListener("click", disconnect);
    dom.refreshBtn.addEventListener("click", refreshAllData);

    // Dropdown functionality
    const setDropdownOpen = (open: boolean) => {
        dom.addressDropdownMenu.classList.toggle("hidden", !open);
        dom.addressDropdownBtn.setAttribute("aria-expanded", String(open));
    };
    dom.addressDropdownBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setDropdownOpen(dom.addressDropdownMenu.classList.contains("hidden"));
    });

    dom.switchAccountBtn.addEventListener("click", async () => {
        setDropdownOpen(false);
        try {
            dom.addressSpan.textContent = "Switching…";
            stateClient.switchAccount();
        } catch (error) {
            console.error("Failed to switch account:", error);
            showError("Failed to switch account.");
            if (stateAddress) {
                dom.addressSpan.textContent = `${stateAddress.slice(0, 5)}…${stateAddress.slice(-5)}`;
            }
        }
    });

    // Close dropdown when clicking outside or pressing Escape
    document.addEventListener("click", () => setDropdownOpen(false));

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

    // Theme toggle
    dom.themeToggle.addEventListener("click", toggleTheme);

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
        setDropdownOpen(false);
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
    try {
        // Sync theme state (the class itself is applied before first paint in index.html)
        initTheme();

        applyAppMode();

        // The page starts in a neutral loading state (placeholders in index.html). The signed-in or
        // signed-out layout is shown once we know whether CSPR.click restores a wallet session.

        // Wait for CSPR.click SDK to be available
        await waitForCsprClick();

        // Initialize with CSPR.click integration
        await initializeClients();

        // Initialize trading info visibility
        initializeTradingInfo();

        // Set up all event listeners
        setupEventListeners();

        // Enable the connect button now that everything is loaded
        dom.connectBtn.disabled = false;

        // Wait for CSPR.click to potentially auto-restore a wallet session.
        // Resolves immediately if onSignedIn already fired, or after 2s timeout.
        await waitForWalletRestore();
        if (!walletRestoredDuringInit) {
            enableDisconnectedMode();
        }
        setTradePanelReady();

        // Make exactly one data call based on connection state.
        if (walletRestoredDuringInit) {
            try {
                await refreshAllData();
            } catch (e) {
                console.warn("Failed to load initial data:", e);
            }
        } else {
            try {
                await refreshMarketStateOnly();
            } catch (e) {
                console.warn("Failed to load initial market data:", e);
            }
        }

        // Switch to normal onConnect for all subsequent connections
        setOnConnectCallback(onConnect);
    } catch (err: any) {
        console.error("Failed to initialize:", err);
        const errorMessage = err.message || err.toString();

        if (errorMessage.toLowerCase().includes('wallet is locked') ||
            errorMessage.toLowerCase().includes('code":1')) {
            setConnected(false);
            setAddress(null);
            enableDisconnectedMode();
            try {
                await refreshMarketStateOnly();
            } catch (refreshError) {
                console.warn("Failed to refresh market state:", refreshError);
            }
        } else {
            showError(`Initialization failed: ${errorMessage}`);
            enableDisconnectedMode();
        }
        setTradePanelReady();

    }
}

// Start the application
setTimeout(run, 100);
