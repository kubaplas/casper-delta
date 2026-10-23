import { setGas } from "casper-delta-wasm-client";
import { DEFAULT_GAS_AMOUNT } from "../config.js";
import * as dom from "../dom.js";
import { showError, clearError, hideTransaction } from "../ui/modals.js";
import { parseAmount, formatInputAmount, formatWcspr, formatDisplay } from "../ui/formatters.js";
import { showTransactionPopup, disableTransactionButtons } from "../transactions/monitor.js";
import { onTransactionSentFailure, checkSendResult } from "../transactions/handlers.js";
import { connected, address, wcspr, balances } from "../data/state.js";
import { beginTransaction } from "../data/txHistory.js";
import { currentTransaction } from "../transactions/monitor.js";

// ---------- Transaction Pre-check ----------

/**
 * Pre-check before executing a transaction
 */
export function transactionPreCheck(errorMessage: string): boolean {
    if (!connected || !address) {
        showError(errorMessage);
        return false;
    }

    if (currentTransaction) {
        showError("Please wait for the current transaction to complete");
        return false;
    }

    clearError();
    hideTransaction();
    return true;
}

// ---------- Wallet Operations ----------

/**
 * Request faucet
 */
export async function requestFaucet(): Promise<void> {
    if (!transactionPreCheck("Please connect your wallet to use the faucet")) {
        return;
    }

    // Check if wcspr is FaucetableWcsprWasmClient (has faucet method)
    if (!('faucet' in wcspr)) {
        showError("Faucet is only available in competition mode");
        return;
    }

    // Show popup immediately when user clicks the button
    beginTransaction({ kind: "faucet", amount: "" });
    showTransactionPopup("Faucet request");

    // Disable all buttons immediately before wallet interaction
    disableTransactionButtons();
    try {
        setGas(DEFAULT_GAS_AMOUNT);
        checkSendResult(await wcspr.faucet());
    } catch (e: any) {
        onTransactionSentFailure(e, "Failed to request faucet");
    }
}

/**
 * Wrap CSPR to WCSPR (production mode only)
 */
export async function wrapCspr(): Promise<void> {
    if (!transactionPreCheck("Please connect your wallet to wrap CSPR")) {
        return;
    }

    const amount = parseAmount(dom.wrapAmountInput);
    if (!amount) {
        showError("Please enter a valid amount");
        return;
    }

    // Convert U256 to U512 for the payable deposit call
    const amountU512 = amount.toBigInt();
    const attachedValue = new (await import("casper-delta-wasm-client")).U512(amountU512.toString());

    // Show popup immediately when user clicks the button
    beginTransaction({ kind: "wrap", amount: `${formatDisplay(amount)} CSPR` });
    showTransactionPopup("Wrap CSPR");

    // Disable all buttons immediately before wallet interaction
    disableTransactionButtons();

    try {
        setGas(DEFAULT_GAS_AMOUNT);
        // Check if wcspr is WrappedNativeTokenWasmClient (has deposit method)
        if ('deposit' in wcspr && typeof wcspr.deposit === 'function') {
            checkSendResult(await wcspr.deposit(attachedValue));
            dom.wrapAmountInput.value = "";
        } else {
            throw new Error("Wrap functionality not available in this mode");
        }
    } catch (e: any) {
        onTransactionSentFailure(e, "Failed to wrap CSPR");
    }
}

/**
 * Unwrap WCSPR to CSPR (production mode only)
 */
export async function unwrapCspr(): Promise<void> {
    if (!transactionPreCheck("Please connect your wallet to unwrap WCSPR")) {
        return;
    }

    const amount = parseAmount(dom.unwrapAmountInput);
    if (!amount) {
        showError("Please enter a valid amount");
        return;
    }

    // Check balance
    if (!balances) {
        showError("Balances not loaded yet. Please refresh.");
        return;
    }

    if (amount.gt(balances.wcspr)) {
        showError(`Not enough WCSPR. You have ${formatWcspr(balances.wcspr)}.`);
        return;
    }

    // Show popup immediately when user clicks the button
    beginTransaction({ kind: "unwrap", amount: formatWcspr(amount) });
    showTransactionPopup("Unwrap CSPR");

    // Disable all buttons immediately before wallet interaction
    disableTransactionButtons();

    try {
        setGas(DEFAULT_GAS_AMOUNT);
        // Check if wcspr is WrappedNativeTokenWasmClient (has withdraw method)
        if ('withdraw' in wcspr && typeof wcspr.withdraw === 'function') {
            checkSendResult(await wcspr.withdraw(amount));
            dom.unwrapAmountInput.value = "";
        } else {
            throw new Error("Unwrap functionality not available in this mode");
        }
    } catch (e: any) {
        onTransactionSentFailure(e, "Failed to unwrap CSPR");
    }
}

/**
 * Set unwrap amount to maximum WCSPR balance
 */
export function setUnwrapMax(): void {
    if (!balances) {
        showError("Balances not loaded yet. Please refresh.");
        return;
    }

    // Set the unwrap amount input to the maximum WCSPR balance
    dom.unwrapAmountInput.value = formatInputAmount(balances.wcspr.toBigInt());
}
