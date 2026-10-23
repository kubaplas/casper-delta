import * as dom from "../dom.js";

// ---------- Loader Management Functions ----------
// Values are swapped for a same-sized skeleton while loading, so the layout never shifts.

const marketValues = [
    dom.currentPriceSpan,
    dom.longLiquiditySpan,
    dom.shortLiquiditySpan,
    dom.totalMarketValueSpan,
    dom.longShareSpan,
    dom.shortShareSpan,
];

const accountValues = [
    dom.wcsprBalanceSpan,
    dom.longPositionValue,
    dom.shortPositionValue,
    dom.totalPositionValueSpan,
    dom.tradeAvailableValue,
    dom.wcsprBalanceUnwrap,
];

function setLoading(elements: HTMLElement[], loading: boolean): void {
    elements.forEach(el => {
        el.classList.toggle("skeleton", loading);
        el.setAttribute("aria-busy", String(loading));
    });
}

export function setMarketLoading(loading: boolean): void {
    setLoading(marketValues, loading);
    // The ratio bar pulses empty instead of showing a meaningless 50/50 split.
    dom.ratioBar.classList.toggle("animate-pulse", loading);
    dom.ratioLong.classList.toggle("invisible", loading);
    dom.ratioShort.classList.toggle("invisible", loading);
}

/** The native CSPR balance loads after the rest of the account data. */
export function setCsprLoading(loading: boolean): void {
    setLoading([dom.csprBalanceSpan], loading);
}

export function setAccountLoading(loading: boolean): void {
    setLoading(accountValues, loading);
}

/**
 * Show all loaders (data is being fetched)
 */
export function showAllLoaders(): void {
    setMarketLoading(true);
    setAccountLoading(true);
}

/**
 * Hide all loaders (data has been loaded)
 */
export function hideAllLoaders(): void {
    setMarketLoading(false);
    setAccountLoading(false);
}
