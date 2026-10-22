import * as dom from "../dom.js";
// ---------- Loader Management Functions ----------
// Values are swapped for a same-sized skeleton while loading, so the layout never shifts.
const marketValues = [
    dom.currentPriceSpan,
    dom.longLiquiditySpan,
    dom.shortLiquiditySpan,
    dom.totalMarketValueSpan,
];
const accountValues = [
    dom.wcsprBalanceSpan,
    dom.longPositionValue,
    dom.shortPositionValue,
    dom.totalPositionValueSpan,
    dom.marketAllowanceSpan,
    dom.tradeAvailableValue,
];
function setLoading(elements, loading) {
    elements.forEach(el => {
        el.classList.toggle("skeleton", loading);
        el.setAttribute("aria-busy", String(loading));
    });
}
export function setMarketLoading(loading) {
    setLoading(marketValues, loading);
}
export function setAccountLoading(loading) {
    setLoading(accountValues, loading);
}
/**
 * Show all loaders (data is being fetched)
 */
export function showAllLoaders() {
    setMarketLoading(true);
    setAccountLoading(true);
}
/**
 * Hide all loaders (data has been loaded)
 */
export function hideAllLoaders() {
    setMarketLoading(false);
    setAccountLoading(false);
}
