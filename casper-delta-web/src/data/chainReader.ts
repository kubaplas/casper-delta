// Reads the market's state straight from contract storage.
//
// The contracts' view entry points used to be called through a speculative-execution node, but
// that service is gone. Instead, `odra-storage-reader` maps a storage field to the dictionary item
// or named key that holds it, the node's plain JSON-RPC returns the bytes, and the reader decodes
// them with the contract's schema (`/schemas/*_schema.json`). What the view entry points computed
// on top of storage (applying the Styks TWAP, position values) is redone in `marketMath.ts`.
import initStorageReader, { StorageReader } from "odra-storage-reader";
import {
    Address,
    AddressMarketState,
    Config,
    MarketState,
    U256,
} from "casper-delta-wasm-client";
import { CONTRACT_ADDRESSES, RPC_URL, isProductionMode } from "../config.js";
import {
    applyPrice,
    positionValue,
    sharePercentage,
    twapPrice,
    type MarketValues,
    type StyksConfig,
} from "./marketMath.js";

/** The node's answer for a key that was never written. */
const QUERY_FAILED = -32003;

type Location =
    | { kind: "dictionary"; dictionaryName: string; dictionaryItemKey: string }
    | { kind: "named_key"; name: string };

class RpcError extends Error {
    constructor(readonly code: number, message: string) {
        super(message);
    }
}

let rpcId = 0;

async function rpc<T = any>(method: string, params: object): Promise<T> {
    const response = await fetch(`${RPC_URL}/rpc`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    if (!response.ok) throw new Error(`RPC ${method} failed: HTTP ${response.status}`);
    const body = await response.json();
    if (body.error) {
        throw new RpcError(body.error.code, `RPC ${method} failed: ${body.error.message} ${body.error.data ?? ""}`);
    }
    return body.result;
}

/** One contract's storage, read at a fixed state root hash. */
class ContractStorage {
    private constructor(
        private readonly reader: StorageReader,
        private readonly contractHash: string
    ) {}

    /** Resolves `packageHash` (`hash-...`) to its current contract version. */
    static async open(schemaFile: string, packageHash: string, stateRoot: string): Promise<ContractStorage> {
        const schema = await fetch(`schemas/${schemaFile}`).then((r) => {
            if (!r.ok) throw new Error(`Missing contract schema ${schemaFile}`);
            return r.text();
        });
        const reader = new StorageReader(schema);
        const pkg = await rpc("query_global_state", {
            state_identifier: { StateRootHash: stateRoot },
            key: packageHash,
            path: [],
        });
        return new ContractStorage(reader, reader.currentContractHash(pkg.stored_value));
    }

    /** The full path of the one readable field whose path ends with `suffix`. */
    path(suffix: string): string {
        const matches = (this.reader.readableFields() as { path: string }[])
            .map((f) => f.path)
            .filter((p) => p === suffix || p.endsWith(`.${suffix}`));
        if (matches.length !== 1) throw new Error(`Expected one storage field ending with ${suffix}`);
        return matches[0];
    }

    /** The decoded value, formatted like odra-cli does, or `null` if it was never written. */
    async read(stateRoot: string, path: string, keys: string[] = []): Promise<string | null> {
        const location: Location = this.reader.locate(path, keys);
        try {
            const result =
                location.kind === "named_key"
                    ? await rpc("query_global_state", {
                          state_identifier: { StateRootHash: stateRoot },
                          key: this.contractHash,
                          path: [location.name],
                      })
                    : await rpc("state_get_dictionary_item", {
                          state_root_hash: stateRoot,
                          dictionary_identifier: {
                              ContractNamedKey: {
                                  key: this.contractHash,
                                  dictionary_name: location.dictionaryName,
                                  dictionary_item_key: location.dictionaryItemKey,
                              },
                          },
                      });
            return this.reader.decode(result.stored_value.CLValue, location);
        } catch (e) {
            if (e instanceof RpcError && e.code === QUERY_FAILED) return null;
            throw e;
        }
    }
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

// ---------- Market snapshot ----------

/** Everything the UI needs from the market, independent of the connected account. */
export interface MarketSnapshot {
    stateRoot: string;
    /** The stored state with the current TWAP applied, as the view entry points returned it. */
    state: MarketValues;
    isPaused: boolean;
    fee: bigint;
    config: { longToken: string; shortToken: string; wcsprToken: string; feeCollector: string };
}

/** Thrown when Styks has too few recent prices; the contract reverts with `User(8011)` then. */
export class PriceFeedStaleError extends Error {
    constructor() {
        super("Price feed out of date: User(8011)");
    }
}

let readerReady: Promise<unknown> | null = null;
let marketStorage: Promise<ContractStorage> | null = null;
let styksStorage: Promise<{ storage: ContractStorage; feedId: string }> | null = null;
const tokenStorage = new Map<string, Promise<ContractStorage>>();

/** Drops a failed lazy load so the next refresh retries it. */
function cached<T>(promise: Promise<T>, reset: () => void): Promise<T> {
    promise.catch(reset);
    return promise;
}

async function latestStateRoot(): Promise<string> {
    const result = await rpc<{ state_root_hash: string }>("chain_get_state_root_hash", {});
    return result.state_root_hash;
}

export async function readMarket(): Promise<MarketSnapshot> {
    readerReady ??= cached(initStorageReader(), () => (readerReady = null));
    await readerReady;
    const stateRoot = await latestStateRoot();

    marketStorage ??= cached(
        ContractStorage.open("market_schema.json", CONTRACT_ADDRESSES.market, stateRoot),
        () => (marketStorage = null)
    );
    const market = await marketStorage;

    const [stateRaw, paused, fee, longToken, shortToken, wcsprToken, feeCollector, priceFeed, feedId] =
        await Promise.all(
            ["state", "is_paused", "fee", "long_token", "short_token", "wcspr_token", "fee_collector", "price_feed", "price_feed_id"]
                .map((field) => market.read(stateRoot, market.path(field)))
        );

    styksStorage ??= cached(
        ContractStorage.open("styks_price_feed_schema.json", keyToAddress(priceFeed), stateRoot).then(
            (storage) => {
                if (!feedId) throw new Error("Market has no price feed id");
                return { storage, feedId };
            }
        ),
        () => (styksStorage = null)
    );
    const styks = await styksStorage;
    const [styksConfig, lastHeartbeat, prices] = await Promise.all([
        styks.storage.read(stateRoot, "config"),
        styks.storage.read(stateRoot, "last_heartbeat"),
        styks.storage.read(stateRoot, "twap_store", [styks.feedId]),
    ]);

    const nowSecs = BigInt(Math.floor(Date.now() / 1000));
    const twap = twapPrice(
        parseStyksConfig(styksConfig),
        nowSecs,
        lastHeartbeat === null ? null : optionU64(lastHeartbeat),
        parsePriceList(prices)
    );
    if (twap === null) throw new PriceFeedStaleError();

    return {
        stateRoot,
        state: applyPrice(parseMarketValues(stateRaw), twap),
        isPaused: paused === "true",
        fee: big(fee),
        config: {
            longToken: keyToAddress(longToken),
            shortToken: keyToAddress(shortToken),
            wcsprToken: keyToAddress(wcsprToken),
            feeCollector: keyToAddress(feeCollector),
        },
    };
}

function openToken(schemaFile: string, packageHash: string, stateRoot: string): Promise<ContractStorage> {
    const id = `${schemaFile}:${packageHash}`;
    let storage = tokenStorage.get(id);
    if (!storage) {
        storage = cached(ContractStorage.open(schemaFile, packageHash, stateRoot), () => tokenStorage.delete(id));
        tokenStorage.set(id, storage);
    }
    return storage;
}

// ---------- Wasm client objects ----------

const u256 = (value: bigint) => new U256(value.toString());

export function toMarketState(s: MarketValues): MarketState {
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
    const snapshot = await readMarket();
    return { marketState: toMarketState(snapshot.state), isPaused: snapshot.isPaused };
}

/** `Market::get_address_market_state`, rebuilt from storage. */
export async function readAddressMarketState(account: Address): Promise<AddressMarketState> {
    const snapshot = await readMarket();
    const { stateRoot, state, config } = snapshot;
    const owner = addressKey(account);
    // The competition deployment trades a faucet token with a different storage layout.
    const wcsprSchema = isProductionMode() ? "wrapped_native_token_schema.json" : "faucetable_wcspr_schema.json";

    const [wcspr, longToken, shortToken] = await Promise.all([
        openToken(wcsprSchema, config.wcsprToken, stateRoot),
        openToken("position_token_schema.json", config.longToken, stateRoot),
        openToken("position_token_schema.json", config.shortToken, stateRoot),
    ]);
    const [wcsprBalance, allowance, longBalance, shortBalance] = (
        await Promise.all([
            wcspr.read(stateRoot, wcspr.path("token.balances"), [owner]),
            wcspr.read(stateRoot, wcspr.path("token.allowances"), [`${owner}:${CONTRACT_ADDRESSES.market}`]),
            longToken.read(stateRoot, longToken.path("token.balances"), [owner]),
            shortToken.read(stateRoot, shortToken.path("token.balances"), [owner]),
        ])
    ).map(big);

    const longValue = positionValue(longBalance, state.longLiquidity, state.longTotalSupply);
    const shortValue = positionValue(shortBalance, state.shortLiquidity, state.shortTotalSupply);

    return new AddressMarketState(
        toMarketState(state),
        snapshot.isPaused,
        u256(snapshot.fee),
        u256(wcsprBalance),
        u256(longBalance),
        u256(shortBalance),
        u256(allowance),
        u256(longValue),
        u256(shortValue),
        u256(longValue + shortValue),
        u256(sharePercentage(longBalance, state.longTotalSupply)),
        u256(sharePercentage(shortBalance, state.shortTotalSupply)),
        new Config(
            new Address(config.longToken),
            new Address(config.shortToken),
            new Address(config.wcsprToken),
            new Address(config.feeCollector)
        )
    );
}
