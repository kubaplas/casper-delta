// Ports of the on-chain arithmetic the UI needs to reproduce from raw storage.
//
// The market's view entry points apply the pending Styks TWAP to the stored state before
// returning it. The web reads storage directly, so it has to do the same here. Every function
// mirrors its Rust counterpart exactly, including integer rounding; `test/marketMath.test.ts`
// checks them against fixtures produced by the contract code.

/** `casper_delta_contracts::system::MarketState`. */
export interface MarketValues {
    longTotalSupply: bigint;
    shortTotalSupply: bigint;
    longLiquidity: bigint;
    shortLiquidity: bigint;
    price: bigint;
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * `MarketState::matched_delta`: the matched exposure times the relative price move, capped at
 * 100%. Nothing moves without holders on both sides, and the loser keeps its last mote.
 */
function matchedDelta(s: MarketValues, priceDiff: bigint, oldPrice: bigint, loserLiquidity: bigint): bigint {
    if (s.longTotalSupply === 0n || s.shortTotalSupply === 0n) return 0n;
    const matched = min(s.longLiquidity, s.shortLiquidity);
    if (matched === 0n) return 0n;
    const delta = priceDiff >= oldPrice ? matched : (matched * priceDiff) / oldPrice;
    return min(delta, loserLiquidity - 1n);
}

/** `MarketState::update_price`: returns the state after applying `newPrice`. */
export function applyPrice(state: MarketValues, newPrice: bigint): MarketValues {
    const s = { ...state };
    if (newPrice === 0n || newPrice === s.price) return s;
    const oldPrice = s.price;
    s.price = newPrice;
    if (oldPrice === 0n) return s;
    if (newPrice > oldPrice) {
        const delta = matchedDelta(state, newPrice - oldPrice, oldPrice, state.shortLiquidity);
        s.shortLiquidity -= delta;
        s.longLiquidity += delta;
    } else {
        const delta = matchedDelta(state, oldPrice - newPrice, oldPrice, state.longLiquidity);
        s.longLiquidity -= delta;
        s.shortLiquidity += delta;
    }
    return s;
}

/** `styks_contracts::StyksPriceFeedConfig`, the fields the TWAP uses. */
export interface StyksConfig {
    heartbeatInterval: bigint;
    heartbeatTolerance: bigint;
    twapWindow: number;
    twapTolerance: number;
}

/** `styks_core::Heartbeat::count_missed_heartbeats_since`. */
export function missedHeartbeats(cfg: StyksConfig, nowSecs: bigint, lastHeartbeat: bigint): bigint {
    const lastIndex = lastHeartbeat / cfg.heartbeatInterval;
    const maxIndex = nowSecs > cfg.heartbeatTolerance
        ? (nowSecs - cfg.heartbeatTolerance - 1n) / cfg.heartbeatInterval
        : 0n;
    return maxIndex > lastIndex ? maxIndex - lastIndex : 0n;
}

/**
 * `StyksPriceFeed::get_twap_price`: the stored window plus one empty slot per missed
 * heartbeat, averaged over the slots that hold a price. `null` when too few prices are left,
 * which the market turns into `PriceFeedError` (8011).
 */
export function twapPrice(
    cfg: StyksConfig,
    nowSecs: bigint,
    lastHeartbeat: bigint | null,
    stored: (bigint | null)[]
): bigint | null {
    if (cfg.heartbeatInterval === 0n || cfg.heartbeatTolerance >= cfg.heartbeatInterval / 2n) {
        throw new Error("Invalid Styks heartbeat config");
    }
    if (cfg.twapWindow === 0 || cfg.twapTolerance >= cfg.twapWindow || stored.length > cfg.twapWindow) {
        throw new Error("Invalid Styks TWAP config");
    }
    const window = [...stored];
    // Only the last `twapWindow` slots matter, so the loop never needs more iterations than that.
    const missed = missedHeartbeats(cfg, nowSecs, lastHeartbeat ?? 0n);
    const pushes = missed < BigInt(cfg.twapWindow) ? Number(missed) : cfg.twapWindow;
    for (let i = 0; i < pushes; i++) {
        if (window.length === cfg.twapWindow) window.shift();
        window.push(null);
    }
    const prices = window.filter((p): p is bigint => p !== null);
    if (prices.length < cfg.twapWindow - cfg.twapTolerance) return null;
    return prices.reduce((a, b) => a + b, 0n) / BigInt(prices.length);
}

/** A holder's share of a side, as `Market::get_address_market_state` computes it. */
export function positionValue(balance: bigint, liquidity: bigint, supply: bigint): bigint {
    return supply === 0n ? 0n : (balance * liquidity) / supply;
}

/** A holder's share of a side's supply in basis points (10000 = 100%). */
export function sharePercentage(balance: bigint, supply: bigint): bigint {
    return supply === 0n ? 0n : (balance * 10000n) / supply;
}
