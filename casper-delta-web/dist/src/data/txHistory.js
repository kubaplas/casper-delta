import { CHAIN_NAME } from "../config.js";
const STORAGE_PREFIX = "casper-delta-tx-history";
const MAX_ENTRIES = 100;
let account = null;
let entries = [];
// The transaction currently in flight: described when the user starts it, hash added once sent.
let active = null;
const listeners = new Set();
function storageKey(acc) {
    return `${STORAGE_PREFIX}:${CHAIN_NAME}:${acc.toLowerCase()}`;
}
function load(acc) {
    try {
        const raw = localStorage.getItem(storageKey(acc));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter(e => e && typeof e.hash === "string") : [];
    }
    catch {
        return [];
    }
}
function save() {
    if (!account)
        return;
    try {
        localStorage.setItem(storageKey(account), JSON.stringify(entries));
    }
    catch {
        // Storage full or blocked: history just won't persist.
    }
}
function changed() {
    save();
    listeners.forEach(fn => fn());
}
/**
 * Switch history to the given account (public key), or clear it when signed out.
 */
export function setHistoryAccount(publicKey) {
    if (publicKey === account)
        return;
    account = publicKey;
    entries = publicKey ? load(publicKey) : [];
    active = null;
    listeners.forEach(fn => fn());
}
export function getHistory() {
    return entries;
}
export function onHistoryChange(fn) {
    listeners.add(fn);
}
export function clearHistory() {
    entries = [];
    changed();
}
// ---------- Transaction lifecycle ----------
/** Called when the user starts a transaction, before the wallet is asked to sign. */
export function beginTransaction(description) {
    active = { description, hash: null };
}
/** Called when the signed transaction was submitted to the network. */
export function markTransactionSent(hash) {
    if (!active || !hash || active.hash || !account)
        return;
    active.hash = hash;
    entries = [
        { ...active.description, hash, status: "pending", sentAt: Date.now() },
        ...entries.filter(e => e.hash !== hash),
    ].slice(0, MAX_ENTRIES);
    changed();
}
/** Called with the final outcome. Without a hash, applies to the transaction in flight. */
export function finishTransaction(status, error, hash) {
    const target = hash || active?.hash;
    active = null;
    if (!target)
        return;
    const entry = entries.find(e => e.hash === target);
    if (!entry)
        return;
    entry.status = status;
    if (error)
        entry.error = error;
    changed();
}
/** Called when a transaction never reached the network (rejected signature, wallet error). */
export function abandonTransaction() {
    active = null;
}
