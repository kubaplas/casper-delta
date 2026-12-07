// Reads the market's state straight from contract storage.
//
// The contracts' view entry points used to be called through a speculative-execution node, but
// that service is gone. Instead, `odra-storage-reader` maps a storage field to the dictionary item
// or named key that holds it, the node's plain JSON-RPC returns the bytes, and the reader decodes
// them with the contract's schema (`/schemas/*_schema.json`). What the view entry points computed
// on top of storage (applying the Styks TWAP, position values) is redone in `marketMath.ts`.
//
// A refresh takes two rounds of parallel requests: the state root hash, then every value at that
// root. Values have to be read at one root, or a position's value could mix a balance and a
// supply from different blocks. Reads go to a contract hash, not to the package, so the current
// contract hash of each package is cached in localStorage and checked in parallel with the reads;
// after an upgrade the check sees the new hash and the reads are done again.
import initStorageReader, { StorageReader } from "odra-storage-reader";
import {
    Address,
    AddressMarketState,
    Config,
    MarketState,
    U256,
} from "casper-delta-wasm-client";
import { CHAIN_NAME, CONTRACT_ADDRESSES, RPC_URL, isProductionMode } from "../config.js";
import {
    applyPrice,
    positionValue,
    sharePercentage,
    twapPrice,
    type MarketValues,
    type StyksConfig,
} from "./marketMath.js";

// ---------- JSON-RPC ----------

/** The node's answer for a key that was never written. */
const QUERY_FAILED = -32003;
const RETRIES = 3;

class RpcError extends Error {
    constructor(readonly code: number, message: string) {
        super(message);
    }
}

let rpcId = 0;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** One JSON-RPC call; a network error or HTTP 429/5xx is retried with backoff, alone. */
async function rpc<T = any>(method: string, params: object): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        let response: Response;
        try {
            response = await fetch(`${RPC_URL}/rpc`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
            });
        } catch (e) {
            if (attempt < RETRIES) { await sleep(500 * 2 ** attempt); continue; }
            throw new Error(`RPC ${method} failed: ${e}`);
        }
        if ((response.status === 429 || response.status >= 500) && attempt < RETRIES) {
            await sleep(500 * 2 ** attempt);
            continue;
        }
        if (!response.ok) throw new Error(`RPC ${method} failed: HTTP ${response.status}`);
        const body = await response.json();
        if (body.error) {
            throw new RpcError(body.error.code, `RPC ${method} failed: ${body.error.message} ${body.error.data ?? ""}`);
        }
        return body.result;
    }
}

const latestStateRoot = () =>
    rpc<{ state_root_hash: string }>("chain_get_state_root_hash", {}).then(r => r.state_root_hash);

// ---------- Schemas and contract hashes ----------

type Schema = "market" | "styks" | "position" | "wcspr";

const SCHEMA_FILES: Record<Schema, string> = {
    market: "market_schema.json",
    styks: "styks_price_feed_schema.json",
    position: "position_token_schema.json",
    // The competition deployment trades a faucet token with a different storage layout.
    wcspr: isProductionMode() ? "wrapped_native_token_schema.json" : "faucetable_wcspr_schema.json",
};

let readersPromise: Promise<Record<Schema, StorageReader>> | null = null;

/** The storage reader wasm and every schema, fetched in parallel, once. */
function loadReaders(): Promise<Record<Schema, StorageReader>> {
    readersPromise ??= (async () => {
        const [, ...schemas] = await Promise.all([
            initStorageReader(),
            ...Object.values(SCHEMA_FILES).map(file =>
                fetch(`schemas/${file}`).then(r => {
                    if (!r.ok) throw new Error(`Missing contract schema ${file}`);
                    return r.text();
                })
            ),
        ]);
        const names = Object.keys(SCHEMA_FILES) as Schema[];
        return Object.fromEntries(names.map((name, i) => [name, new StorageReader(schemas[i])])) as Record<Schema, StorageReader>;
    })();
    readersPromise.catch(() => (readersPromise = null));
    return readersPromise;
}

interface ChainCache {
    /** Package hash → its current contract hash. */
    contracts: Record<string, string>;
    /** The market's price feed package and feed id, so Styks is read in the same round. */
    priceFeed?: string;
    feedId?: string;
}

const CACHE_KEY = `casper-delta-chain:${CHAIN_NAME}:${CONTRACT_ADDRESSES.market}`;

function loadCache(): ChainCache {
    try {
        const cache = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
        if (cache && typeof cache.contracts === "object") return cache;
    } catch {
        // Missing, corrupt or blocked: start empty.
    }
    return { contracts: {} };
}

function saveCache(cache: ChainCache): void {
    try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {
        // Storage blocked: the next visit resolves the contracts again.
    }
}

/** The current contract hash of a package, read from the latest state. */
async function resolveContract(reader: StorageReader, packageHash: string): Promise<string> {
    const pkg = await rpc("query_global_state", { state_identifier: null, key: packageHash, path: [] });
    return reader.currentContractHash(pkg.stored_value);
}

// ---------- Storage reads ----------

/** The decoded value, formatted like odra-cli does, or `null` if it was never written. */
async function readField(
    reader: StorageReader,
    contractHash: string,
    stateRoot: string,
    suffix: string,
    keys: string[] = []
): Promise<string | null> {
    const location = reader.locate(fieldPath(reader, suffix), keys);
    try {
        const result =
            location.kind === "named_key"
                ? await rpc("query_global_state", {
                      state_identifier: { StateRootHash: stateRoot },
                      key: contractHash,
                      path: [location.name],
                  })
                : await rpc("state_get_dictionary_item", {
                      state_root_hash: stateRoot,
                      dictionary_identifier: {
                          ContractNamedKey: {
                              key: contractHash,
                              dictionary_name: location.dictionaryName,
                              dictionary_item_key: location.dictionaryItemKey,
                          },
                      },
                  });
        return reader.decode(result.stored_value.CLValue, location);
    } catch (e) {
        if (e instanceof RpcError && e.code === QUERY_FAILED) return null;
        throw e;
    }
}

const paths = new WeakMap<StorageReader, Map<string, string>>();

/** The full path of the one readable field whose path ends with `suffix`. */
function fieldPath(reader: StorageReader, suffix: string): string {
    let known = paths.get(reader);
    if (!known) paths.set(reader, (known = new Map()));
    let path = known.get(suffix);
    if (!path) {
        const matches = (reader.readableFields() as { path: string }[])
            .map(f => f.path)
            .filter(p => p === suffix || p.endsWith(`.${suffix}`));
        if (matches.length !== 1) throw new Error(`Expected one storage field ending with ${suffix}`);
        known.set(suffix, (path = matches[0]));
    }
    return path;
}

// ---------- Decoding odra-cli formatted values ----------

const big = (value: string | null): bigint => (value === null ? 0n : BigInt(value));

/** `Key::Hash(..)` / `Key::Account(..)` as an address string the client's `Address` accepts. */
function keyToAddress(value: string | null): string {
    const m = value?.match(/^Key::(Hash|Account)\(([0-9a-f]{64})\)$/);
    if (!m) throw new Error(`Unexpected address in storage: ${value}`);
    return m[1] === "Hash" ? `hash-${m[2]}` : `account-hash-${m[2]}`;
}

/** The storage-key form of an address: `account-hash-...` or `hash-...` (package). */
export function addressKey(address: Address): string {
    const value = address.value;
    const hex = value.match(/([0-9a-f]{64})$/)?.[1];
    if (!hex) throw new Error(`Unexpected address format: ${value}`);
    return value.includes("account") ? `account-hash-${hex}` : `hash-${hex}`;
}

/** `Option<u64>` as odra-cli formats it: the number, or `None`. */
const optionU64 = (value: string): bigint | null => (value.trim() === "None" ? null : BigInt(value.trim()));

function parseMarketValues(value: string | null): MarketValues {
    if (value === null) throw new Error("Market state is not initialized");
    const s = JSON.parse(value);
    return {
        longTotalSupply: BigInt(s.long_total_supply),
        shortTotalSupply: BigInt(s.short_total_supply),
        longLiquidity: BigInt(s.long_liquidity),
        shortLiquidity: BigInt(s.short_liquidity),
        price: BigInt(s.price),
    };
}

function parseStyksConfig(value: string | null): StyksConfig {
    if (value === null) throw new Error("Price feed is not configured");
    const c = JSON.parse(value);
    return {
        heartbeatInterval: BigInt(c.heartbeat_interval),
        heartbeatTolerance: BigInt(c.heartbeat_tolerance),
        twapWindow: Number(c.twap_window),
        twapTolerance: Number(c.twap_tolerance),
    };
}

function parsePriceList(value: string | null): (bigint | null)[] {
    if (value === null) return [];
    const inner = value.trim().replace(/^\[|\]$/g, "").trim();
    return inner === "" ? [] : inner.split(",").map(optionU64);
}

// ---------- One snapshot of the chain ----------

/** Everything the UI needs from the market, independent of the connected account. */
export interface MarketSnapshot {
    /** The stored state with the current TWAP applied, as the view entry points returned it. */
    state: MarketValues;
    isPaused: boolean;
    fee: bigint;
    config: { longToken: string; shortToken: string; wcsprToken: string; feeCollector: string };
}

export interface AccountSnapshot {
    wcspr: bigint;
    allowance: bigint;
    long: bigint;
    short: bigint;
    /** Native CSPR in the account's main purse. */
    cspr: bigint;
}

/** Thrown when Styks has too few recent prices; the contract reverts with `User(8011)` then. */
export class PriceFeedStaleError extends Error {
    constructor() {
        super("Price feed out of date: User(8011)");
    }
}

const MARKET_FIELDS = [
    "state", "is_paused", "fee", "long_token", "short_token", "wcspr_token", "fee_collector", "price_feed", "price_feed_id",
] as const;

/** Reads the market (and `account`, an `account-hash-...` key, if given) at one state root. */
async function readChain(account: string | null, attempt = 0): Promise<{ market: MarketSnapshot; account: AccountSnapshot | null }> {
    const readers = await loadReaders();
    const cache = loadCache();
    const tokens = { long: CONTRACT_ADDRESSES.longToken, short: CONTRACT_ADDRESSES.shortToken, wcspr: CONTRACT_ADDRESSES.wcspr };
    const packages: [string, StorageReader][] = [
        [CONTRACT_ADDRESSES.market, readers.market],
        ...(account ? ([[tokens.long, readers.position], [tokens.short, readers.position], [tokens.wcspr, readers.wcspr]] as [string, StorageReader][]) : []),
        ...(cache.priceFeed ? ([[cache.priceFeed, readers.styks]] as [string, StorageReader][]) : []),
    ];

    // Round 1: the state root, and the contract hashes not cached yet. The cached ones are
    // checked alongside round 2.
    const resolved = Promise.all(packages.map(([pkg, reader]) => resolveContract(reader, pkg).then(hash => [pkg, hash] as const)));
    const missing = packages.some(([pkg]) => !cache.contracts[pkg]);
    const [stateRoot, fresh] = await Promise.all([latestStateRoot(), missing ? resolved : null]);
    const hashes: Record<string, string> = fresh ? Object.fromEntries(fresh) : { ...cache.contracts };

    // Round 2: every value at that root.
    const market = (field: string) => readField(readers.market, hashes[CONTRACT_ADDRESSES.market], stateRoot, field);
    const styks = (pkg: string, feedId: string) =>
        Promise.all([
            readField(readers.styks, hashes[pkg], stateRoot, "config"),
            readField(readers.styks, hashes[pkg], stateRoot, "last_heartbeat"),
            readField(readers.styks, hashes[pkg], stateRoot, "twap_store", [feedId]),
        ]);
    const balance = (reader: StorageReader, pkg: string) => readField(reader, hashes[pkg], stateRoot, "token.balances", [account!]);
    const [marketValues, styksValues, accountValues] = await Promise.all([
        Promise.all(MARKET_FIELDS.map(market)),
        cache.priceFeed && cache.feedId ? styks(cache.priceFeed, cache.feedId) : null,
        account
            ? Promise.all([
                  balance(readers.wcspr, tokens.wcspr),
                  readField(readers.wcspr, hashes[tokens.wcspr], stateRoot, "token.allowances", [`${account}:${CONTRACT_ADDRESSES.market}`]),
                  balance(readers.position, tokens.long),
                  balance(readers.position, tokens.short),
                  rpc<{ balance: string }>("query_balance", {
                      state_identifier: { StateRootHash: stateRoot },
                      purse_identifier: { main_purse_under_account_hash: account },
                  }).then(r => r.balance),
              ])
            : null,
    ]);

    // A contract upgraded since the hashes were cached: the reads went to the old contract.
    const current = Object.fromEntries(await resolved);
    const upgraded = Object.entries(current).some(([pkg, hash]) => hashes[pkg] !== hash);
    cache.contracts = { ...cache.contracts, ...current };
    const [stateRaw, paused, fee, longToken, shortToken, wcsprToken, feeCollector, priceFeedRaw, feedId] = marketValues;
    const priceFeed = keyToAddress(priceFeedRaw);
    const feedChanged = priceFeed !== cache.priceFeed || feedId !== cache.feedId;
    cache.priceFeed = priceFeed;
    cache.feedId = feedId ?? undefined;
    saveCache(cache);
    if (upgraded || feedChanged) {
        // Read again with the right contracts. A first visit lands here once, to learn the feed.
        if (attempt >= 2) throw new Error("Contract addresses keep changing; try again later");
        return readChain(account, attempt + 1);
    }

    const [styksConfig, lastHeartbeat, prices] = styksValues!;
    const twap = twapPrice(
        parseStyksConfig(styksConfig),
        BigInt(Math.floor(Date.now() / 1000)),
        lastHeartbeat === null ? null : optionU64(lastHeartbeat),
        parsePriceList(prices)
    );
    if (twap === null) throw new PriceFeedStaleError();

    return {
        market: {
            state: applyPrice(parseMarketValues(stateRaw), twap),
            isPaused: paused === "true",
            fee: big(fee),
            config: {
                longToken: keyToAddress(longToken),
                shortToken: keyToAddress(shortToken),
                wcsprToken: keyToAddress(wcsprToken),
                feeCollector: keyToAddress(feeCollector),
            },
        },
        account: accountValues && {
            wcspr: big(accountValues[0]),
            allowance: big(accountValues[1]),
            long: big(accountValues[2]),
            short: big(accountValues[3]),
            cspr: BigInt(accountValues[4]),
        },
    };
}

// ---------- Start-up prefetch ----------

const PREFETCH_TTL_MS = 10_000;
let prefetched: { account: string | null; at: number; result: ReturnType<typeof readChain> } | null = null;

/**
 * Starts reading at once, before the wallet and the contract client are up, so the first render
 * does not wait for them. `key` (`account-hash-...`) is the account expected to be restored, if any.
 */
export function prefetchMarket(key: string | null = null): void {
    const result = readChain(key);
    result.catch(() => {}); // Reported by whoever uses it.
    prefetched = { account: key, at: Date.now(), result };
}

/** The prefetched read if it covers `account` and is recent; it is used once. */
function takePrefetched(account: string | null) {
    const p = prefetched;
    prefetched = null;
    if (!p || Date.now() - p.at > PREFETCH_TTL_MS) return null;
    // A read with an account also holds the market.
    if (p.account !== account && account !== null) return null;
    return p.result;
}

// ---------- Wasm client objects ----------

const u256 = (value: bigint) => new U256(value.toString());

function toMarketState(s: MarketValues): MarketState {
    return new MarketState(
        u256(s.longTotalSupply),
        u256(s.shortTotalSupply),
        u256(s.longLiquidity),
        u256(s.shortLiquidity),
        u256(s.price)
    );
}

/** The market state as `Market::get_market_state` would return it after a price update. */
export async function readMarketState(): Promise<{ marketState: MarketState; isPaused: boolean }> {
    const { market } = await (takePrefetched(null) ?? readChain(null));
    return { marketState: toMarketState(market.state), isPaused: market.isPaused };
}

/** `Market::get_address_market_state` rebuilt from storage, and the account's CSPR balance. */
export async function readAddressMarketState(owner: Address): Promise<{ state: AddressMarketState; csprBalance: bigint }> {
    const key = addressKey(owner);
    const { market, account } = await (takePrefetched(key) ?? readChain(key));
    const { state, config } = market;
    const a = account!;
    const longValue = positionValue(a.long, state.longLiquidity, state.longTotalSupply);
    const shortValue = positionValue(a.short, state.shortLiquidity, state.shortTotalSupply);

    return {
        csprBalance: a.cspr,
        state: new AddressMarketState(
            toMarketState(state),
            market.isPaused,
            u256(market.fee),
            u256(a.wcspr),
            u256(a.long),
            u256(a.short),
            u256(a.allowance),
            u256(longValue),
            u256(shortValue),
            u256(longValue + shortValue),
            u256(sharePercentage(a.long, state.longTotalSupply)),
            u256(sharePercentage(a.short, state.shortTotalSupply)),
            new Config(
                new Address(config.longToken),
                new Address(config.shortToken),
                new Address(config.wcsprToken),
                new Address(config.feeCollector)
            )
        ),
    };
}
