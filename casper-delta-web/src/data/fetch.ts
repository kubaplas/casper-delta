import { Address, U256 } from "casper-delta-wasm-client";
import type { MarketState } from "casper-delta-wasm-client";
import * as dom from "../dom.js";
import { showError } from "../ui/modals.js";
import { formatDisplay, formatWcspr, formatDollarPrice } from "../ui/formatters.js";
import { showAllLoaders, hideAllLoaders, setMarketLoading, setCsprLoading } from "../ui/loaders.js";
import {
    connected,
    address,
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

// ---------- Rendering ----------

/**
 * Render the market card: price, liquidity per side and the long/short ratio bar.
 */
/** Whether market values are on screen, so a refresh keeps them instead of placeholders. */
let marketShown = false;

function renderMarketState(state: MarketState, isPaused: boolean | null = null): void {
    marketShown = true;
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
    marketShown = false;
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

    // Placeholders only while there is nothing to show yet; a refresh keeps the last values.
    const firstLoad = !consolidatedData;
    if (firstLoad) {
        showAllLoaders();
        setCsprLoading(true);
    }

    try {
        // The market, the account's token balances and its CSPR, read from one block.
        const { state: addressMarketState, csprBalance } = await readAddressMarketState(Address.fromPublicKey(address));

        setConsolidatedData({
            addressMarketState,
            lastUpdated: Date.now()
        });
        setAccountUnavailableReason(null);

        updateUIFromConsolidatedData();
        const cspr = new U256(csprBalance.toString());
        setCsprBalance(cspr);
        dom.csprBalanceSpan.textContent = formatDisplay(cspr);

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

        if (firstLoad) {
            setFallbackValues();
            setCsprBalance(null);
        }
    } finally {
        hideAllLoaders();
        setCsprLoading(false);
        isRefreshingAllData = false;
        renderTradePanel();
    }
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

    // Placeholders only on the first load; a refresh keeps the last values on screen.
    const firstLoad = !marketShown;
    if (firstLoad) setMarketLoading(true);

    try {
        const { marketState, isPaused } = await readMarketState();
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

        if (firstLoad) clearMarketState();
    } finally {
        setMarketLoading(false);
        isRefreshingMarketState = false;
        renderTradePanel();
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
