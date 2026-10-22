import { setGas, U256, Address } from "casper-delta-wasm-client";
import { DEFAULT_GAS_AMOUNT, CONTRACT_ADDRESSES } from "../config.js";
import * as dom from "../dom.js";
import { showError } from "../ui/modals.js";
import { sanitizeNumericInput } from "../ui/utils.js";
import { formatDisplay, formatWcspr, formatInputAmount, parseAmountToBigInt } from "../ui/formatters.js";
import { showTransactionPopup, disableTransactionButtons, currentTransaction } from "../transactions/monitor.js";
import { onTransactionSentFailure } from "../transactions/handlers.js";
import { transactionPreCheck } from "./operations.js";
import { connect } from "../wallet/connection.js";
import { connected, market, wcspr, consolidatedData, marketState } from "../data/state.js";
import { beginTransaction } from "../data/txHistory.js";

// ---------- Trade Panel ----------
// One panel for all four trades (open/close x long/short). The submit button always shows the
// next step: sign in, approve the market, or the trade itself.

type Side = "long" | "short";
type Mode = "open" | "close";

type Action =
    | { kind: "sign-in" }
    | { kind: "disabled"; label: string }
    | { kind: "approve"; amount: bigint }
    | { kind: "open"; amount: bigint }
    | { kind: "close"; tokens: bigint };

interface SideAccount {
    wcspr: bigint;
    allowance: bigint;
    tokens: bigint;
    value: bigint;
}

const UNLIMITED_APPROVAL = 2n ** 128n - 1n;
const UNLIMITED_APPROVAL_KEY = "casper-delta-unlimited-approval";
// The market charges amount / fee; 200 means 0.5%.
const DEFAULT_FEE_DIVISOR = 200n;

const SIDE_HINTS: Record<Side, string> = {
    long: "Profit when the CSPR price goes up.",
    short: "Profit when the CSPR price goes down.",
};

let side: Side = "long";
let mode: Mode = "open";
// Exact token amount picked with a percentage chip while closing, so "Max" burns the whole
// balance instead of a rounded WCSPR value converted back to tokens.
let closeTokensOverride: bigint | null = null;
let activePct: number | null = null;
// Why account data couldn't be loaded (e.g. stale price feed); shown on the button instead of "Loading…".
let accountUnavailableReason: string | null = null;

export function setAccountUnavailableReason(reason: string | null): void {
    accountUnavailableReason = reason;
}

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

// ---------- Derived values ----------

function sideAccount(): SideAccount | null {
    const data = consolidatedData?.addressMarketState;
    if (!connected || !data) return null;
    const isLong = side === "long";
    return {
        wcspr: data.wcspr_balance.toBigInt(),
        allowance: data.market_allowance.toBigInt(),
        tokens: (isLong ? data.long_token_balance : data.short_token_balance).toBigInt(),
        value: (isLong ? data.long_position_value : data.short_position_value).toBigInt(),
    };
}

function sidePool(): { liquidity: bigint; supply: bigint } | null {
    if (!marketState) return null;
    return side === "long"
        ? { liquidity: marketState.long_liquidity.toBigInt(), supply: marketState.long_total_supply.toBigInt() }
        : { liquidity: marketState.short_liquidity.toBigInt(), supply: marketState.short_total_supply.toBigInt() };
}

function feeDivisor(): bigint {
    const fee = consolidatedData?.addressMarketState.fee?.toBigInt();
    return fee && fee > 0n ? fee : DEFAULT_FEE_DIVISOR;
}

function enteredAmount(): bigint | null {
    return parseAmountToBigInt(dom.tradeAmountInput.value);
}

function tokensToClose(account: SideAccount, wcsprValue: bigint): bigint {
    // Clamp: balances may have changed (e.g. after a refresh) since the chip was clicked.
    if (closeTokensOverride !== null) return closeTokensOverride < account.tokens ? closeTokensOverride : account.tokens;
    if (account.value === 0n) return 0n;
    if (wcsprValue >= account.value) return account.tokens;
    return (wcsprValue * account.tokens) / account.value;
}

/**
 * Decide what the submit button does right now. Used both for rendering and on click,
 * so the button can never run a stale action.
 */
function resolveAction(): Action {
    if (!connected) return { kind: "sign-in" };
    if (currentTransaction) return { kind: "disabled", label: "Transaction in progress…" };

    const data = consolidatedData?.addressMarketState;
    const account = sideAccount();
    if (!data || !account) return { kind: "disabled", label: accountUnavailableReason ?? "Loading your balances…" };
    if (data.isPaused) return { kind: "disabled", label: "Market is paused" };

    const amount = enteredAmount();
    if (mode === "close") {
        if (account.tokens === 0n) return { kind: "disabled", label: `No ${side} position to close` };
        if (!amount) return { kind: "disabled", label: "Enter an amount" };
        const tokens = tokensToClose(account, amount);
        if (tokens === 0n) return { kind: "disabled", label: "Amount too small" };
        return { kind: "close", tokens };
    }

    if (!amount) return { kind: "disabled", label: "Enter an amount" };
    if (amount > account.wcspr) return { kind: "disabled", label: "Not enough WCSPR" };
    if (amount > account.allowance) return { kind: "approve", amount };
    return { kind: "open", amount };
}

// ---------- Rendering ----------

function renderPreview(account: SideAccount | null): void {
    const divisor = feeDivisor();
    dom.previewFeePct.textContent = `${(100 / Number(divisor)).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

    const amount = enteredAmount();
    const pool = sidePool();
    const tokenSymbol = side.toUpperCase();

    dom.previewReceiveLabel.textContent = mode === "open" ? "You get (est.)" : "You receive (est.)";
    dom.previewAfterLabel.textContent = `${capitalize(side)} position after`;

    if (!amount || !pool) {
        dom.previewFee.textContent = "—";
        dom.previewReceive.textContent = "—";
        dom.previewAfter.textContent = account ? formatWcspr(account.value) : "—";
        return;
    }

    if (mode === "open") {
        // Mirrors MarketState::on_deposit in the contract.
        const fee = amount / divisor;
        const net = amount - fee;
        const minted = pool.supply === 0n || pool.liquidity === 0n
            ? net
            : (pool.supply * (pool.liquidity + net)) / pool.liquidity - pool.supply;
        dom.previewFee.textContent = formatWcspr(fee);
        dom.previewReceive.textContent = `${formatDisplay(minted)} ${tokenSymbol}`;
        dom.previewAfter.textContent = account ? formatWcspr(account.value + net) : "—";
        return;
    }

    // Mirrors MarketState::on_withdraw in the contract.
    const tokens = account ? tokensToClose(account, amount) : 0n;
    const released = pool.supply === 0n || tokens > pool.supply
        ? 0n
        : pool.liquidity - (pool.liquidity * (pool.supply - tokens)) / pool.supply;
    const fee = released / divisor;
    dom.previewFee.textContent = formatWcspr(fee);
    dom.previewReceive.textContent = formatWcspr(released - fee);
    dom.previewAfter.textContent = account
        ? formatWcspr(account.value > released ? account.value - released : 0n)
        : "—";
}

function renderSubmit(action: Action): void {
    const btn = dom.tradeSubmitBtn;
    btn.classList.remove("btn-primary", "btn-long", "btn-short");
    const sideClass = side === "long" ? "btn-long" : "btn-short";

    switch (action.kind) {
        case "sign-in":
            btn.textContent = "Sign in to trade";
            btn.classList.add("btn-primary");
            btn.disabled = dom.connectBtn.disabled;
            break;
        case "disabled":
            btn.textContent = action.label;
            btn.classList.add(sideClass);
            btn.disabled = true;
            break;
        case "approve":
            btn.textContent = dom.unlimitedApprovalCheckbox.checked
                ? "Approve WCSPR"
                : `Approve ${formatWcspr(action.amount)}`;
            btn.classList.add("btn-primary");
            btn.disabled = false;
            break;
        case "open":
            btn.textContent = `Open ${side}`;
            btn.classList.add(sideClass);
            btn.disabled = false;
            break;
        case "close":
            btn.textContent = `Close ${side}`;
            btn.classList.add(sideClass);
            btn.disabled = false;
            break;
    }
    dom.approvalNote.classList.toggle("hidden", action.kind !== "approve");
}

/**
 * Re-render the whole panel from current state. Safe to call at any time.
 */
export function renderTradePanel(): void {
    dom.sideLongBtn.setAttribute("aria-pressed", String(side === "long"));
    dom.sideShortBtn.setAttribute("aria-pressed", String(side === "short"));
    dom.modeOpenBtn.setAttribute("aria-pressed", String(mode === "open"));
    dom.modeCloseBtn.setAttribute("aria-pressed", String(mode === "close"));
    dom.sideHint.textContent = SIDE_HINTS[side];

    const account = sideAccount();
    dom.tradeAvailableLabel.textContent = mode === "open" ? "Balance" : `${capitalize(side)} position`;
    dom.tradeAvailableValue.textContent = account
        ? formatWcspr(mode === "open" ? account.wcspr : account.value)
        : "—";

    const hasMax = !!account && (mode === "open" ? account.wcspr > 0n : account.tokens > 0n);
    dom.tradeAvailableBtn.disabled = !hasMax;
    dom.tradeChips.forEach(chip => {
        chip.disabled = !hasMax;
        chip.setAttribute("aria-pressed", String(Number(chip.dataset.pct) === activePct));
    });

    renderPreview(account);
    renderSubmit(resolveAction());
}

// ---------- User input ----------

function clearAmount(): void {
    dom.tradeAmountInput.value = "";
    closeTokensOverride = null;
    activePct = null;
}

function setSide(next: Side): void {
    if (side === next) return;
    side = next;
    clearAmount();
    renderTradePanel();
}

function setMode(next: Mode): void {
    if (mode === next) return;
    mode = next;
    clearAmount();
    renderTradePanel();
}

function applyPercentage(pct: number): void {
    const account = sideAccount();
    if (!account) return;
    const scale = (x: bigint) => (x * BigInt(pct)) / 100n;

    if (mode === "open") {
        closeTokensOverride = null;
        dom.tradeAmountInput.value = formatInputAmount(scale(account.wcspr));
    } else {
        closeTokensOverride = scale(account.tokens);
        dom.tradeAmountInput.value = formatInputAmount(scale(account.value));
    }
    activePct = pct;
    renderTradePanel();
}

// ---------- Transactions ----------

async function approve(amount: bigint): Promise<void> {
    if (!transactionPreCheck("Please sign in to approve the market")) return;
    const approval = dom.unlimitedApprovalCheckbox.checked ? UNLIMITED_APPROVAL : amount;

    beginTransaction({ kind: "approve", amount: approval === UNLIMITED_APPROVAL ? "Unlimited" : formatWcspr(approval) });
    showTransactionPopup("Market approval");
    disableTransactionButtons();
    try {
        setGas(DEFAULT_GAS_AMOUNT);
        await wcspr.approve(new Address(CONTRACT_ADDRESSES.market), new U256(approval.toString()));
    } catch (e: any) {
        onTransactionSentFailure(e, "Failed to approve the market");
    }
}

async function openPosition(amount: bigint): Promise<void> {
    if (!transactionPreCheck("Please sign in to trade")) return;
    const tradedSide = side;

    beginTransaction({ kind: `open-${tradedSide}`, amount: formatWcspr(amount) });
    showTransactionPopup(`Open ${tradedSide} position`);
    disableTransactionButtons();
    try {
        setGas(DEFAULT_GAS_AMOUNT);
        const value = new U256(amount.toString());
        await (tradedSide === "long" ? market.depositLong(value) : market.depositShort(value));
        clearAmount();
    } catch (e: any) {
        onTransactionSentFailure(e, `Failed to open ${tradedSide} position`);
    }
}

async function closePosition(tokens: bigint): Promise<void> {
    if (!transactionPreCheck("Please sign in to trade")) return;
    const tradedSide = side;

    beginTransaction({ kind: `close-${tradedSide}`, amount: `${formatDisplay(tokens)} ${tradedSide.toUpperCase()}` });
    showTransactionPopup(`Close ${tradedSide} position`);
    disableTransactionButtons();
    try {
        setGas(DEFAULT_GAS_AMOUNT);
        const value = new U256(tokens.toString());
        await (tradedSide === "long" ? market.withdrawLong(value) : market.withdrawShort(value));
        clearAmount();
    } catch (e: any) {
        onTransactionSentFailure(e, `Failed to close ${tradedSide} position`);
    }
}

async function submit(): Promise<void> {
    const action = resolveAction();
    switch (action.kind) {
        case "sign-in":
            try {
                await connect();
            } catch (e: any) {
                showError(`Sign in failed: ${e?.message || e}`);
            }
            return;
        case "approve":
            return approve(action.amount);
        case "open":
            return openPosition(action.amount);
        case "close":
            return closePosition(action.tokens);
        case "disabled":
            return;
    }
}

// ---------- Setup ----------

export function initTradePanel(): void {
    try {
        dom.unlimitedApprovalCheckbox.checked = localStorage.getItem(UNLIMITED_APPROVAL_KEY) === "true";
    } catch { }

    dom.sideLongBtn.addEventListener("click", () => setSide("long"));
    dom.sideShortBtn.addEventListener("click", () => setSide("short"));
    dom.modeOpenBtn.addEventListener("click", () => setMode("open"));
    dom.modeCloseBtn.addEventListener("click", () => setMode("close"));

    dom.tradeAmountInput.addEventListener("input", (e) => {
        sanitizeNumericInput(e);
        closeTokensOverride = null;
        activePct = null;
        renderTradePanel();
    });
    dom.tradeChips.forEach(chip => {
        chip.addEventListener("click", () => applyPercentage(Number(chip.dataset.pct)));
    });
    dom.tradeAvailableBtn.addEventListener("click", () => applyPercentage(100));

    dom.unlimitedApprovalCheckbox.addEventListener("change", () => {
        try {
            localStorage.setItem(UNLIMITED_APPROVAL_KEY, String(dom.unlimitedApprovalCheckbox.checked));
        } catch { }
        renderTradePanel();
    });

    dom.tradeSubmitBtn.addEventListener("click", submit);

    renderTradePanel();
}
