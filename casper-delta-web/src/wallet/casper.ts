// The wallet side of the page, set up the way odra-plugin's web-app template does it: start the
// contract client, then CSPR.click with its own top bar (sign in, account menu, theme switch).
// The page draws no wallet controls of its own except the "Sign in" button of the account card.
import init, {
    AccountInfo,
    Address,
    CsprClickCallbacks,
    OdraWasmClient,
    TransactionResult,
    TransactionStatus,
} from "casper-delta-wasm-client";
import { CHAIN_NAME, EXPLORER_BASE, RPC_URL } from "../config.js";
import { addressKey } from "../data/chainReader.js";

const CSPR_CLICK_VERSION = "2.1.0";

export interface WalletHandlers {
    /** The connected account changed; `null` when there is none (signed out, or no session). */
    onAccount(account: AccountInfo | null): void;
    /** A transaction status update from CSPR.click. */
    onTransactionStatus(status: TransactionStatus, result: TransactionResult): void;
}

let account: AccountInfo | null = null;

/** The connected account, if any. */
export const currentAccount = () => account;

let ready = false;

/** Whether the client is running, so signing in can work. */
export const isWalletReady = () => ready;

const win = window as any;

// The account connected the last time the page was open. CSPR.click restores such a session
// itself; without one the page shows the signed-out layout at once instead of waiting, and with
// one it starts reading that account's balances before the wallet reports it.
const SESSION_HINT_KEY = "casper-delta-wallet";

/** The `account-hash-...` of the last connected account, or `null`. */
export function lastWalletAccount(): string | null {
    try {
        const hint = JSON.parse(localStorage.getItem(SESSION_HINT_KEY) ?? "null");
        return typeof hint?.accountHash === "string" ? hint.accountHash : null;
    } catch {
        return null;
    }
}

function rememberSession(publicKey: string | null): void {
    try {
        if (!publicKey) {
            localStorage.removeItem(SESSION_HINT_KEY);
            return;
        }
        const accountHash = addressKey(Address.fromPublicKey(publicKey));
        localStorage.setItem(SESSION_HINT_KEY, JSON.stringify({ accountHash }));
    } catch {
        // Storage blocked or an unexpected key: the page just waits for CSPR.click next time.
    }
}

/**
 * Starts the contract client, then CSPR.click. The order matters: the client subscribes to
 * CSPR.click's `csprclick:loaded` event, so it has to be running before the script is added.
 */
export async function startWallet(appName: string, appId: string, handlers: WalletHandlers): Promise<OdraWasmClient> {
    installParsingFixes();
    await init();
    // Reads go to contract storage (data/chainReader.ts), never through the client's simulated
    // calls, so the plain RPC node stands in for the speculative one.
    const client = new OdraWasmClient(RPC_URL, RPC_URL, CHAIN_NAME);

    const setAccount = (next: AccountInfo | null) => {
        account = next;
        rememberSession(next?.publicKey ?? null);
        handlers.onAccount(next);
    };
    CsprClickCallbacks.onSignedIn(setAccount);
    CsprClickCallbacks.onSwitchedAccount(setAccount);
    CsprClickCallbacks.onUnsolicitedAccountChange(setAccount);
    CsprClickCallbacks.onSignedOut(() => setAccount(null));
    CsprClickCallbacks.onDisconnected(() => setAccount(null));
    CsprClickCallbacks.onTransactionStatusUpdate(handlers.onTransactionStatus);

    // A visitor who signed in on an earlier visit is still signed in: ask for the account once
    // CSPR.click is up. Without an account the call fails, which means "not signed in".
    window.addEventListener(
        "csprclick:loaded",
        () => {
            client.getActiveAccount().then(setAccount, () => {
                if (!account) setAccount(null);
            });
        },
        { once: true }
    );

    loadCsprClick(appName, appId);
    ready = true;
    return client;
}

function currentTheme(): "light" | "dark" {
    return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function onThemeChanged(theme: "light" | "dark"): void {
    document.documentElement.dataset.theme = theme;
    try {
        localStorage.setItem("theme", theme);
    } catch {
        // Storage blocked: the choice lasts until the page is closed.
    }
}

// Icon of the "View in the explorer" item: an arrow out of a box, drawn in the menu's grey.
const EXPLORER_ICON =
    "data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16' fill='none' stroke='%23888' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3e%3cpath d='M9 2h5v5M14 2 7 9M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5'/%3e%3c/svg%3e";

/** The account menu of the top bar. CSPR.click adds "Switch account" and "Sign out" after these. */
function accountMenuItems(): unknown[] {
    const items: unknown[] = [
        "AccountCardMenuItem",
        "CopyHashMenuItem",
        {
            label: "View in the explorer",
            icon: EXPLORER_ICON,
            onClick: () =>
                account &&
                window.open(`${EXPLORER_BASE.replace(/\/+$/, "")}/account/${account.publicKey}`, "_blank", "noopener"),
        },
    ];
    // Buying CSPR with a card only makes sense where CSPR is real.
    if (CHAIN_NAME === "casper") items.push("BuyCSPRMenuItem");
    return items;
}

/**
 * The network switch of the top bar. Each network is a separate deployment of the page (other
 * contracts, another app id), so switching goes to the other network's site. The server injects
 * its address (MAINNET_SITE_URL / TESTNET_SITE_URL); without one the bar shows no switch.
 */
function networkSettings() {
    const current = CHAIN_NAME === "casper" ? "Mainnet" : "Testnet";
    const other = current === "Mainnet"
        ? { label: "Testnet", url: win.TESTNET_SITE_URL as string | undefined }
        : { label: "Mainnet", url: win.MAINNET_SITE_URL as string | undefined };
    if (!other.url) return undefined;
    return {
        networks: [current, other.label],
        currentNetwork: current,
        onNetworkSwitch: (label: string) => {
            if (label !== other.label) return;
            win.csprclickUI?.setNetwork?.(label);
            window.location.href = new URL(other.url!, document.baseURI).href;
        },
    };
}

function loadCsprClick(appName: string, appId: string): void {
    // Both objects must exist before the script runs.
    win.clickUIOptions = {
        uiContainer: "csprclick-ui",
        rootAppElement: "#root",
        showTopBar: true,
        show1ClickModal: true,
        defaultTheme: currentTheme(),
        onThemeChanged,
        accountMenuItems: accountMenuItems(),
        networkSettings: networkSettings(),
    };
    win.clickSDKOptions = {
        appName,
        appId,
        // Wallet selection and signing inside the page instead of pop-ups, which can be blocked
        // when a step starts without a click (multi-step trades continue on their own).
        contentMode: "iframe",
        providers: ["casper-wallet", "ledger", "metamask-snap"],
        chainName: CHAIN_NAME,
        // Set the node explicitly. Otherwise the SDK takes it from the app settings it downloads,
        // and a session restored on page load can be created before those arrive, leaving the
        // provider without an RPC endpoint ("e is undefined" in sendSignedTransaction).
        casperNode: `${RPC_URL.replace(/\/+$/, "")}/rpc`,
    };
    if (document.getElementById("csprclick-client")) return;
    const script = document.createElement("script");
    script.id = "csprclick-client";
    script.async = true;
    script.src = `https://cdn.cspr.click/ui/v${CSPR_CLICK_VERSION}/csprclick-client-${CSPR_CLICK_VERSION}.js`;
    document.head.appendChild(script);
}

// ---------- Parsing fixes ----------
//
// odra-wasm-client 2.11 deserializes CSPR.click's data into strict structs, and two shapes
// CSPR.click sends fail that:
// - an account event's `connected_at` may be a string (the struct wants an i64), and the balances
//   numbers (it wants strings). The account then never reaches the client, and sends fail with
//   "signing public key is not active".
// - a transaction result's `csprCloudTransaction` has `null` contract hashes and entry point id for
//   calls the struct types as String/u64, so the status update is lost.
// Both are fixed in JS before the client sees them. Drop this once the client accepts them.

function normalizeAccountEvent(data: any): any {
    const a = data?.account;
    if (!a || typeof a !== "object") return data;
    let connectedAt = a.connected_at ?? a.connectedAt;
    if (typeof connectedAt === "string") connectedAt = parseInt(connectedAt, 10) || 0;
    a.connected_at = typeof connectedAt === "number" ? connectedAt : 0;
    if (a.balance != null && typeof a.balance !== "string") a.balance = String(a.balance);
    if (a.liquid_balance != null && typeof a.liquid_balance !== "string") a.liquid_balance = String(a.liquid_balance);
    return data;
}

function normalizeTransactionResult(result: any): void {
    const tx = result?.csprCloudTransaction;
    if (!tx || typeof tx !== "object") return;
    tx.contract_hash ??= "";
    tx.contract_package_hash ??= "";
    tx.entry_point_id ??= 0;
}

const ACCOUNT_EVENTS = ["csprclick:signed_in", "csprclick:switched_account", "csprclick:unsolicited_account_change"];

/**
 * Wraps `csprclick.on` and `csprclick.send` as soon as CSPR.click loads. Registered before the
 * client's own `csprclick:loaded` listener (which `init()` adds), so it runs first.
 */
function installParsingFixes(): void {
    window.addEventListener(
        "csprclick:loaded",
        () => {
            const csprclick = win.csprclick;
            if (!csprclick) return;
            const on = csprclick.on?.bind(csprclick);
            if (on) {
                csprclick.on = (event: string, callback: (data: any) => void) =>
                    ACCOUNT_EVENTS.includes(event)
                        ? on(event, (data: any) => callback(normalizeAccountEvent(data)))
                        : on(event, callback);
            }
            const send = csprclick.send?.bind(csprclick);
            if (send) {
                csprclick.send = (transaction: unknown, signingKey: string, onStatusUpdate?: unknown, ...rest: unknown[]) => {
                    const wrapped = typeof onStatusUpdate === "function"
                        ? (status: unknown, result: unknown) => {
                              normalizeTransactionResult(result);
                              return (onStatusUpdate as Function)(status, result);
                          }
                        : onStatusUpdate;
                    const sent = send(transaction, signingKey, wrapped, ...rest);
                    return sent?.then
                        ? sent.then((result: unknown) => {
                              normalizeTransactionResult(result);
                              return result;
                          })
                        : sent;
                };
            }
        },
        { once: true }
    );
}
