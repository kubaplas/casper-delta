import { Address, U256 } from "casper-delta-wasm-client";
import type { MarketState } from "casper-delta-wasm-client";
import * as dom from "../dom.js";
import { showError } from "../ui/modals.js";
import { formatDisplay, formatWcspr, formatDollarPrice } from "../ui/formatters.js";
import { showAllLoaders, hideAllLoaders, setMarketLoading, setCsprLoading } from "../ui/loaders.js";
import {
    connected,
    address,
    account,
    client,
    consolidatedData,
    setBalances,
    setMarketState,
    setConsolidatedData,
    setMarketAllowanceValue,
    setCsprBalance,
} from "./state.js";
import { renderTradePanel, setAccountUnavailableReason } from "../trading/tradePanel.js";
import { getErrorDescription } from "../config.js";
import { readAddressMarketState, readMarketState } from "./chainReader.js";

// The market reverts with PriceFeedError (8011) when the oracle has missed too many updates.
const PRICE_FEED_STALE = /User\(8011\)/;

// ---------- Request Helper Functions ----------

/**
 * Simple delay helper for rate limiting
 */
async function delayRequest(ms: number = 2000): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ---------- Global Rate Limiting State ----------
// Prevents rapid-fire RPC requests, especially during error scenarios
let lastRequestTime = 0;
let consecutiveErrors = 0;
const MIN_REQUEST_INTERVAL = 1000; // Minimum 1 second between requests
const MAX_BACKOFF_DELAY = 30000; // Maximum 30 second backoff
const ERROR_COOLDOWN_BASE = 2000; // Base cooldown after errors

/**
 * Check if we should throttle the request and wait if necessary
 */
async function throttleRequest(): Promise<void> {
    const now = Date.now();
    const timeSinceLastRequest = now - lastRequestTime;
    
    // Calculate required delay based on consecutive errors
    let requiredDelay = MIN_REQUEST_INTERVAL;
    if (consecutiveErrors > 0) {
        // Exponential backoff: 2s, 4s, 8s, 16s, up to MAX_BACKOFF_DELAY
        requiredDelay = Math.min(
            ERROR_COOLDOWN_BASE * Math.pow(2, consecutiveErrors - 1),
            MAX_BACKOFF_DELAY
        );
    }
    
    if (timeSinceLastRequest < requiredDelay) {
        const waitTime = requiredDelay - timeSinceLastRequest;
        console.log(`Throttling request, waiting ${waitTime}ms (consecutive errors: ${consecutiveErrors})`);
        await delayRequest(waitTime);
    }
    
    lastRequestTime = Date.now();
}

/**
 * Record a successful request (resets error counter)
 */
function recordSuccess(): void {
    consecutiveErrors = 0;
}

/**
 * Record a failed request (increments error counter for backoff)
 */
function recordError(): void {
    consecutiveErrors = Math.min(consecutiveErrors + 1, 5); // Cap at 5 for max ~30s backoff
}

/**
 * Simple retry wrapper for API calls with exponential backoff for all errors
 */
async function executeWithRetry<T>(fn: () => Promise<T>, maxRetries: number = 3): Promise<T> {
    // Apply global throttling before any attempt
    await throttleRequest();
    
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const result = await fn();
            recordSuccess();
            return result;
        } catch (error: any) {
            const isLastAttempt = attempt === maxRetries;
            const isRateLimit = error.message && error.message.includes('429');
            const isNetworkError = error.message && (
                error.message.includes('fetch') ||
                error.message.includes('network') ||
                error.message.includes('Failed to fetch') ||
                error.message.includes('NetworkError') ||
                error.message.includes('ECONNREFUSED') ||
                error.message.includes('timeout')
            );

            // Log full error details for debugging
            console.error(`[RPC] Request failed (attempt ${attempt + 1}/${maxRetries + 1}):`, {
                message: error.message,
                name: error.name,
                stack: error.stack?.split('\n').slice(0, 3).join('\n'),
            });

            // Apply backoff for rate limits and network errors (not last attempt)
            if ((isRateLimit || isNetworkError) && !isLastAttempt) {
                const backoffDelay = Math.pow(2, attempt) * 1000; // Exponential backoff: 1s, 2s, 4s
                console.warn(`Request failed (${isRateLimit ? 'rate limited' : 'network error'}), retrying in ${backoffDelay}ms (attempt ${attempt + 1}/${maxRetries + 1})`);
                await delayRequest(backoffDelay);
                continue;
            }

            // Record the error for global throttling
            recordError();
            throw error;
        }
    }
    throw new Error('Max retries exceeded');
}

// ---------- Rendering ----------

/**
 * Render the market card: price, liquidity per side and the long/short ratio bar.
 */
function renderMarketState(state: MarketState, isPaused: boolean | null = null): void {
    setMarketState(state);

    dom.currentPriceSpan.textContent = formatDollarPrice(state.price);
    dom.longLiquiditySpan.textContent = formatDisplay(state.long_liquidity);
    dom.shortLiquiditySpan.textContent = formatDisplay(state.short_liquidity);

    const long = state.long_liquidity.toBigInt();
    const short = state.short_liquidity.toBigInt();
    const total = long + short;
    dom.totalMarketValueSpan.textContent = formatDisplay(total);

    // Basis points keep the split exact enough without floats on huge values.
    const longBps = total === 0n ? 5000 : Number((long * 10000n) / total);
    const longPct = longBps / 100;
    const shortPct = 100 - longPct;
    const fmtPct = (p: number) => `${p.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
    dom.ratioLong.style.width = `${longPct}%`;
    dom.ratioShort.style.width = `${shortPct}%`;
    dom.longShareSpan.textContent = total === 0n ? "—" : fmtPct(longPct);
    dom.shortShareSpan.textContent = total === 0n ? "—" : fmtPct(shortPct);
    dom.ratioBar.setAttribute("aria-label", total === 0n
        ? "No liquidity yet"
        : `Long ${fmtPct(longPct)} of liquidity, short ${fmtPct(shortPct)}`);

    if (isPaused !== null) {
        dom.marketPausedBadge.classList.toggle("hidden", !isPaused);
    }
}

function clearMarketState(): void {
    dom.currentPriceSpan.textContent = "—";
    dom.longLiquiditySpan.textContent = "—";
    dom.shortLiquiditySpan.textContent = "—";
    dom.totalMarketValueSpan.textContent = "—";
    dom.longShareSpan.textContent = "—";
    dom.shortShareSpan.textContent = "—";
}

// ---------- Data Fetching Functions ----------

// Guard flags to prevent re-entrant refresh calls
let isRefreshingAllData = false;
let isRefreshingMarketState = false;

/**
 * Refresh all data using consolidated endpoint
 */
export async function refreshAllDataConsolidated(): Promise<void> {
    if (!connected || !address) {
        // If not connected, only refresh market state for price display
        await refreshMarketStateOnly();
        return;
    }

    // Prevent re-entrant calls
    if (isRefreshingAllData) {
        console.log("Refresh already in progress, skipping duplicate call");
        return;
    }
    isRefreshingAllData = true;

    showAllLoaders();
    setCsprLoading(true);

    try {
        // Convert public key string to Address type
        // The address from cspr.click is a raw public key hex string
        const caller = Address.fromPublicKey(address);

        // Read the market and the account's balances straight from contract storage.
        const addressMarketState = await executeWithRetry(() => readAddressMarketState(caller));

        setConsolidatedData({
            addressMarketState,
            lastUpdated: Date.now()
        });
        setAccountUnavailableReason(null);

        updateUIFromConsolidatedData();

    } catch (e: any) {
        console.error("Failed to fetch consolidated data:", e);

        if (e.message && e.message.includes('429')) {
            showError("Rate limited - please wait a moment before refreshing");
        } else if (PRICE_FEED_STALE.test(e.message || "")) {
            setAccountUnavailableReason("Trading paused: price feed out of date");
            showError(`${getErrorDescription(8011)}. Your funds are safe; please try again later.`);
        } else {
            showError(`Failed to fetch data: ${e.message || e}`);
        }

        setFallbackValues();
    } finally {
        // Show values immediately (don't wait for CSPR balance)
        hideAllLoaders();
        isRefreshingAllData = false;
        renderTradePanel();
    }

    // Fetch native CSPR balance separately (non-blocking for UI)
    refreshCsprBalance().catch(e => console.warn("Failed to fetch CSPR balance:", e));
}

/**
 * Refresh market state only (for read-only mode)
 */
export async function refreshMarketStateOnly(): Promise<void> {
    if (isRefreshingMarketState) {
        console.log("Market state refresh already in progress, skipping duplicate call");
        return;
    }
    isRefreshingMarketState = true;

    setMarketLoading(true);

    try {
        const { marketState, isPaused } = await executeWithRetry(() => readMarketState());
        renderMarketState(marketState, isPaused);
    } catch (e: any) {
        console.error("Failed to fetch market state:", e);

        if (e.message && e.message.includes('429')) {
            showError("Rate limited - please wait a moment before refreshing");
        } else if (PRICE_FEED_STALE.test(e.message || "")) {
            showError(`${getErrorDescription(8011)}. Your funds are safe; please try again later.`);
        } else {
            showError("Failed to fetch market state");
        }

        clearMarketState();
    } finally {
        setMarketLoading(false);
        isRefreshingMarketState = false;
        renderTradePanel();
    }
}

/**
 * Fetch native CSPR balance for the connected account
 */
export async function refreshCsprBalance(): Promise<void> {
    if (!connected || !address) {
        setCsprLoading(false);
        setCsprBalance(null);
        dom.csprBalanceSpan.textContent = "—";
        return;
    }

    try {
        // Query account main purse balance using RPC
        const addressObj = Address.fromPublicKey(address);
        const balance = await executeWithRetry(() => client.getBalance(addressObj));

        // Balance is returned as U512 in motes (smallest unit)
        const csprBalanceU256 = new U256(balance.toString());
        setCsprBalance(csprBalanceU256);
        dom.csprBalanceSpan.textContent = formatDisplay(csprBalanceU256);
        // The trade panel can spend spare CSPR (wrapped first), so its limits depend on this.
        renderTradePanel();
    } catch (e: any) {
        console.error("Failed to fetch CSPR balance:", e);
        setCsprBalance(null);
        dom.csprBalanceSpan.textContent = "—";
    } finally {
        setCsprLoading(false);
    }
}

/**
 * Update UI from consolidated data
 */
function updateUIFromConsolidatedData(): void {
    const data = consolidatedData?.addressMarketState;
    if (!data) {
        console.error("addressMarketState is undefined in consolidatedData");
        return;
    }

    renderMarketState(data.marketState, data.isPaused);

    setBalances({
        wcspr: data.wcspr_balance,
        longToken: data.long_token_balance,
        shortToken: data.short_token_balance
    });
    setMarketAllowanceValue(data.market_allowance);

    dom.wcsprBalanceSpan.textContent = formatWcspr(data.wcspr_balance);
    dom.wcsprBalanceUnwrap.textContent = formatDisplay(data.wcspr_balance);
    dom.longPositionValue.textContent = formatWcspr(data.long_position_value);
    dom.shortPositionValue.textContent = formatWcspr(data.short_position_value);

    // Total = free WCSPR + value of both positions
    dom.totalPositionValueSpan.textContent = formatWcspr(data.total_position_value.add(data.wcspr_balance));
}

/**
 * Set fallback values for all account-specific UI elements
 */
export function setFallbackValues(): void {
    [
        dom.wcsprBalanceSpan,
        dom.wcsprBalanceUnwrap,
        dom.longPositionValue,
        dom.shortPositionValue,
        dom.totalPositionValueSpan,
        dom.csprBalanceSpan,
    ].forEach(el => { el.textContent = "—"; });
}

/**
 * Refresh all application data.
 */
export async function refreshAllData(): Promise<void> {
    await refreshAllDataConsolidated();
}
