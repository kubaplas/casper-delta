import { CHAIN_NAME } from "../config.js";

// ---------- Transaction History ----------
// Transactions sent from this app, kept in localStorage per network and account.
// It only knows about transactions made in this browser.

// Flips are named after the target side, so the activity list marks them with that side.
export type TxKind =
    | "open-long" | "open-short" | "close-long" | "close-short" | "flip-to-long" | "flip-to-short"
    | "approve" | "wrap" | "unwrap" | "faucet";
export type TxStatus = "pending" | "success" | "failed" | "expired";

export interface TxDescription {
    kind: TxKind;
    /** Human-readable amount, e.g. "300 WCSPR" or "198.5 LONG". */
    amount: string;
}

export interface TxEntry extends TxDescription {
    hash: string;
    status: TxStatus;
    /** Unix ms when the transaction was sent. */
    sentAt: number;
    error?: string;
}

const STORAGE_PREFIX = "casper-delta-tx-history";
const MAX_ENTRIES = 100;

let account: string | null = null;
let entries: TxEntry[] = [];
// The transaction currently in flight: described when the user starts it, hash added once sent.
let active: { description: TxDescription; hash: string | null } | null = null;
const listeners = new Set<() => void>();

function storageKey(acc: string): string {
    return `${STORAGE_PREFIX}:${CHAIN_NAME}:${acc.toLowerCase()}`;
}

function load(acc: string): TxEntry[] {
    try {
        const raw = localStorage.getItem(storageKey(acc));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter(e => e && typeof e.hash === "string") : [];
    } catch {
        return [];
    }
}

function save(): void {
    if (!account) return;
    try {
        localStorage.setItem(storageKey(account), JSON.stringify(entries));
    } catch {
        // Storage full or blocked: history just won't persist.
    }
}

function changed(): void {
    save();
    listeners.forEach(fn => fn());
}

/**
 * Switch history to the given account (public key), or clear it when signed out.
 */
export function setHistoryAccount(publicKey: string | null): void {
    if (publicKey === account) return;
    account = publicKey;
    entries = publicKey ? load(publicKey) : [];
    active = null;
    listeners.forEach(fn => fn());
}

export function getHistory(): readonly TxEntry[] {
    return entries;
}

export function onHistoryChange(fn: () => void): void {
    listeners.add(fn);
}

export function clearHistory(): void {
    entries = [];
    changed();
}

// ---------- Transaction lifecycle ----------

/** Called when the user starts a transaction, before the wallet is asked to sign. */
export function beginTransaction(description: TxDescription): void {
    active = { description, hash: null };
}

/** Called when the signed transaction was submitted to the network. */
export function markTransactionSent(hash: string): void {
    if (!active || !hash || active.hash || !account) return;
    active.hash = hash;
    entries = [
        { ...active.description, hash, status: "pending" as TxStatus, sentAt: Date.now() },
        ...entries.filter(e => e.hash !== hash),
    ].slice(0, MAX_ENTRIES);
    changed();
}

/** Called with the final outcome. Without a hash, applies to the transaction in flight. */
export function finishTransaction(status: TxStatus, error?: string, hash?: string | null): void {
    const target = hash || active?.hash;
    active = null;
    if (!target) return;
    const entry = entries.find(e => e.hash === target);
    if (!entry) return;
    entry.status = status;
    if (error) entry.error = error;
    changed();
}

/** Called when a transaction never reached the network (rejected signature, wallet error). */
export function abandonTransaction(): void {
    active = null;
}
