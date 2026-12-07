// Checks the TypeScript port of the contract arithmetic against fixtures computed by the Rust
// code (`web_fixtures` in casper-delta-contracts/src/system.rs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    applyPrice,
    missedHeartbeats,
    twapPrice,
    type MarketValues,
    type StyksConfig,
} from "../src/data/marketMath.js";

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/market_math.json", import.meta.url), "utf8"));

const values = (s: Record<string, string>): MarketValues => ({
    longTotalSupply: BigInt(s.longTotalSupply),
    shortTotalSupply: BigInt(s.shortTotalSupply),
    longLiquidity: BigInt(s.longLiquidity),
    shortLiquidity: BigInt(s.shortLiquidity),
    price: BigInt(s.price),
});

const config = (c: any): StyksConfig => ({
    heartbeatInterval: BigInt(c.heartbeatInterval),
    heartbeatTolerance: BigInt(c.heartbeatTolerance),
    twapWindow: c.twapWindow,
    twapTolerance: c.twapTolerance,
});

const optional = (v: string | null) => (v === null ? null : BigInt(v));

test("applyPrice matches MarketState::update_price", () => {
    assert.ok(fixtures.rebalance.length >= 500);
    for (const c of fixtures.rebalance) {
        assert.deepEqual(applyPrice(values(c.state), BigInt(c.newPrice)), values(c.expected), JSON.stringify(c));
    }
});

test("missedHeartbeats matches Heartbeat::count_missed_heartbeats_since", () => {
    for (const c of fixtures.twap) {
        const missed = missedHeartbeats(config(c.config), BigInt(c.now), optional(c.lastHeartbeat) ?? 0n);
        assert.equal(missed, BigInt(c.missed), JSON.stringify(c));
    }
});

test("twapPrice matches StyksPriceFeed::get_twap_price", () => {
    let priced = 0;
    for (const c of fixtures.twap) {
        const twap = twapPrice(config(c.config), BigInt(c.now), optional(c.lastHeartbeat), c.stored.map(optional));
        assert.equal(twap, optional(c.expected), JSON.stringify(c));
        if (twap !== null) priced++;
    }
    // The fixtures cover both a usable and a stale feed.
    assert.ok(priced > 50 && priced < fixtures.twap.length - 50, `priced ${priced}`);
});

test("Styks heartbeat examples", () => {
    // From styks-core's own tests (interval 100, tolerance 10).
    const cfg: StyksConfig = { heartbeatInterval: 100n, heartbeatTolerance: 10n, twapWindow: 3, twapTolerance: 1 };
    const cases: [number, number, number][] = [
        [0, 0, 0], [0, 50, 0], [0, 89, 0], [0, 100, 0], [0, 110, 0],
        [0, 111, 1], [0, 200, 1], [0, 210, 1], [100, 300, 1], [100, 420, 3],
    ];
    for (const [last, now, expected] of cases) {
        assert.equal(missedHeartbeats(cfg, BigInt(now), BigInt(last)), BigInt(expected));
    }
});
