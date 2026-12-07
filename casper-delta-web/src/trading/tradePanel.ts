import { setGas, U256, U512, Address } from "casper-delta-wasm-client";
import { DEFAULT_GAS_AMOUNT, CONTRACT_ADDRESSES, isProductionMode } from "../config.js";
import * as dom from "../dom.js";
import { isWalletReady } from "../wallet/casper.js";
import { showError } from "../ui/modals.js";
import { sanitizeNumericInput } from "../ui/utils.js";
import { formatDisplay, formatWcspr, formatInputAmount, parseAmountToBigInt } from "../ui/formatters.js";
import { showTransactionPopup, disableTransactionButtons, currentTransaction } from "../transactions/monitor.js";
import { onTransactionSentFailure, setTransactionOutcomeHandler, checkSendResult } from "../transactions/handlers.js";
import { transactionPreCheck } from "./operations.js";
import { connect } from "../wallet/connection.js";
import { connected, market, wcspr, consolidatedData, marketState, csprBalance } from "../data/state.js";
import { beginTransaction } from "../data/txHistory.js";

// ---------- Trade Panel ----------
// One panel for all trades (open/close/flip x long/short). The submit button always shows the
// next step: sign in, wrap missing CSPR, approve the market, or the trade itself.

type Side = "long" | "short";
type Mode = "open" | "close" | "flip";

type Action =
    | { kind: "sign-in" }
    | { kind: "disabled"; label: string }
    | { kind: "wrap"; amount: bigint; plan: OpenPlan }
    | { kind: "approve"; amount: bigint }
    | { kind: "open"; amount: bigint }
    | { kind: "close"; tokens: bigint }
    | { kind: "flip"; tokens: bigint; minOut: bigint };

interface SideAccount {
    wcspr: bigint;
    /** Native CSPR in the main purse (motes); 0 until loaded. */
    cspr: bigint;
    allowance: bigint;
    tokens: bigint;
    value: bigint;
}

/** The transactions needed to open a position of a given size. */
interface OpenPlan {
    /** CSPR to wrap into WCSPR first (0 when the WCSPR balance covers it). */
    wrap: bigint;
    approve: boolean;
    /** Number of transactions to sign, including the trade itself. */
    transactions: number;
}

const UNLIMITED_APPROVAL = 2n ** 128n - 1n;
const UNLIMITED_APPROVAL_KEY = "casper-delta-unlimited-approval";
// The market charges amount / fee; 200 means 0.5%.
const DEFAULT_FEE_DIVISOR = 200n;
// Network fee paid per transaction (testnet/mainnet charge the full payment amount).
const TX_FEE = DEFAULT_GAS_AMOUNT;
// CSPR kept in the wallet when wrapping, to pay for closing the position and unwrapping later.
const EXIT_RESERVE = 10_000_000_000n; // 10 CSPR

// A flip reverts if the WCSPR moved into the other side ends up more than this below the
// preview, e.g. because a price update lands first. In basis points: 100 = 1%.
const FLIP_SLIPPAGE_BPS = 100n;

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
// A multi-step open (wrap -> approve -> open) in progress. After each step succeeds, the next
// one is started automatically, as long as the user hasn't changed the trade in the meantime.
let flow: { side: Side; amount: bigint; lastStep: Action["kind"]; startedAt: number } | null = null;
const FLOW_TIMEOUT_MS = 10 * 60 * 1000;
// False until startup has finished (clients loaded, wallet session restored or not).
let ready = false;

export function setTradePanelReady(): void {
    ready = true;
    renderTradePanel();
}

// Why account data couldn't be loaded (e.g. stale price feed); shown on the button instead of "Loading…".
let accountUnavailableReason: string | null = null;

export function setAccountUnavailableReason(reason: string | null): void {
    accountUnavailableReason = reason;
}

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);
const opposite = (s: Side): Side => (s === "long" ? "short" : "long");

// ---------- Derived values ----------

function sideAccount(): SideAccount | null {
    const data = consolidatedData?.addressMarketState;
    if (!connected || !data) return null;
    const isLong = side === "long";
    return {
        wcspr: data.wcspr_balance.toBigInt(),
        cspr: csprBalance?.toBigInt() ?? 0n,
        allowance: data.market_allowance.toBigInt(),
        tokens: (isLong ? data.long_token_balance : data.short_token_balance).toBigInt(),
        value: (isLong ? data.long_position_value : data.short_position_value).toBigInt(),
    };
}

interface Pool {
    liquidity: bigint;
    supply: bigint;
}

function sidePool(of: Side = side): Pool | null {
    if (!marketState) return null;
    return of === "long"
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

/** Wrapping is only possible with the real wrapped token (production mode), not the faucet token. */
function canWrap(): boolean {
    return isProductionMode() && "deposit" in wcspr;
}

/**
 * Largest position that can be opened: WCSPR plus whatever CSPR can be wrapped after paying
 * the fees for wrap, approve and open, and keeping EXIT_RESERVE for closing later.
 */
function maxOpenAmount(account: SideAccount): bigint {
    if (!canWrap()) return account.wcspr;
    // Fees for wrap + open; an approval adds one more unless the allowance already covers the total.
    const spareWithoutApproval = account.cspr - 2n * TX_FEE - EXIT_RESERVE;
    const spare = account.allowance >= account.wcspr + spareWithoutApproval
        ? spareWithoutApproval
        : spareWithoutApproval - TX_FEE;
    return spare > 0n ? account.wcspr + spare : account.wcspr;
}

function openPlan(account: SideAccount, amount: bigint): OpenPlan {
    const wrap = amount > account.wcspr ? amount - account.wcspr : 0n;
    const approve = amount > account.allowance;
    return { wrap, approve, transactions: 1 + (wrap > 0n ? 1 : 0) + (approve ? 1 : 0) };
}

/** Mirrors MarketState::on_withdraw in the contract: WCSPR released for burning `tokens`. */
function releasedFor(pool: Pool, tokens: bigint): bigint {
    if (pool.supply === 0n || tokens > pool.supply) return 0n;
    if (tokens === pool.supply) return pool.liquidity;
    return (pool.liquidity * tokens) / pool.supply;
}

/** Mirrors MarketState::on_deposit in the contract: tokens minted for depositing `net`. */
function mintedFor(pool: Pool, net: bigint): bigint {
    if (pool.supply === 0n || pool.liquidity === 0n) return net;
    return (pool.supply * (pool.liquidity + net)) / pool.liquidity - pool.supply;
}

/** A pool whose tokens have no liquidity behind them; the contract refuses deposits into it. */
function isWipedOut(pool: Pool): boolean {
    return pool.liquidity === 0n && pool.supply > 0n;
}

interface FlipQuote {
    fee: bigint;
    /** Net WCSPR moved into the other side. */
    moved: bigint;
    minted: bigint;
}

/** Mirrors Market::flip_unchecked: a close fee, then an open fee on what is left. */
function quoteFlip(tokens: bigint): FlipQuote | null {
    const from = sidePool();
    const to = sidePool(opposite(side));
    if (!from || !to) return null;
    const divisor = feeDivisor();
    const released = releasedFor(from, tokens);
    const closeFee = released / divisor;
    const afterClose = released - closeFee;
    const openFee = afterClose / divisor;
    const moved = afterClose - openFee;
    return { fee: closeFee + openFee, moved, minted: mintedFor(to, moved) };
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
    if (!ready) return { kind: "disabled", label: "Loading…" };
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

    if (mode === "flip") {
        if (account.tokens === 0n) return { kind: "disabled", label: `No ${side} position to flip` };
        const target = sidePool(opposite(side));
        if (target && isWipedOut(target)) return { kind: "disabled", label: `The ${opposite(side)} side is closed` };
        if (!amount) return { kind: "disabled", label: "Enter an amount" };
        const tokens = tokensToClose(account, amount);
        const quote = tokens > 0n ? quoteFlip(tokens) : null;
        if (!quote || quote.moved === 0n || quote.minted === 0n) return { kind: "disabled", label: "Amount too small" };
        const minOut = (quote.moved * (10_000n - FLIP_SLIPPAGE_BPS)) / 10_000n;
        return { kind: "flip", tokens, minOut };
    }

    if (!amount) return { kind: "disabled", label: "Enter an amount" };
    if (amount > maxOpenAmount(account)) {
        return { kind: "disabled", label: canWrap() ? "Not enough WCSPR + CSPR" : "Not enough WCSPR" };
    }
    const plan = openPlan(account, amount);
    if (plan.wrap > 0n) return { kind: "wrap", amount: plan.wrap, plan };
    if (plan.approve) return { kind: "approve", amount };
    return { kind: "open", amount };
}

// ---------- Rendering ----------

function renderPreview(account: SideAccount | null): void {
    const divisor = feeDivisor();
    dom.previewFeePct.textContent = `${(100 / Number(divisor)).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

    const amount = enteredAmount();
    const pool = sidePool();
    const tokenSymbol = side.toUpperCase();

    dom.previewReceiveLabel.textContent = mode === "close" ? "You receive (est.)" : "You get (est.)";

    const wrap = mode === "open" && amount && account && amount > account.wcspr ? amount - account.wcspr : 0n;
    dom.previewWrapRow.hidden = wrap === 0n;
    dom.previewWrap.textContent = `${formatDisplay(wrap)} CSPR`;
    dom.previewAfterLabel.textContent = `${capitalize(mode === "flip" ? opposite(side) : side)} position after`;

    if (mode === "flip") {
        // Fee covers both legs: closing this side and opening the other.
        dom.previewFeePct.textContent = `2 × ${dom.previewFeePct.textContent}`;
        const target = opposite(side);
        const targetValue = targetPositionValue();
        const quote = amount && account ? quoteFlip(tokensToClose(account, amount)) : null;
        if (!quote) {
            dom.previewFee.textContent = "—";
            dom.previewReceive.textContent = "—";
            dom.previewAfter.textContent = targetValue === null ? "—" : formatWcspr(targetValue);
            return;
        }
        dom.previewFee.textContent = formatWcspr(quote.fee);
        dom.previewReceive.textContent = `${formatDisplay(quote.minted)} ${target.toUpperCase()}`;
        dom.previewAfter.textContent = targetValue === null ? "—" : formatWcspr(targetValue + quote.moved);
        return;
    }

    if (!amount || !pool) {
        dom.previewFee.textContent = "—";
        dom.previewReceive.textContent = "—";
        dom.previewAfter.textContent = account ? formatWcspr(account.value) : "—";
        return;
    }

    if (mode === "open") {
        const fee = amount / divisor;
        const net = amount - fee;
        const minted = mintedFor(pool, net);
        dom.previewFee.textContent = formatWcspr(fee);
        dom.previewReceive.textContent = `${formatDisplay(minted)} ${tokenSymbol}`;
        dom.previewAfter.textContent = account ? formatWcspr(account.value + net) : "—";
        return;
    }

    const tokens = account ? tokensToClose(account, amount) : 0n;
    const released = releasedFor(pool, tokens);
    const fee = released / divisor;
    dom.previewFee.textContent = formatWcspr(fee);
    dom.previewReceive.textContent = formatWcspr(released - fee);
    dom.previewAfter.textContent = account
        ? formatWcspr(account.value > released ? account.value - released : 0n)
        : "—";
}

/** Current value of the user's position on the other side, the one a flip moves into. */
function targetPositionValue(): bigint | null {
    const data = consolidatedData?.addressMarketState;
    if (!connected || !data) return null;
    return (side === "long" ? data.short_position_value : data.long_position_value).toBigInt();
}

function renderSubmit(action: Action): void {
    const btn = dom.tradeSubmitBtn;
    btn.classList.remove("btn-primary", "btn-long", "btn-short");
    const sideClass = side === "long" ? "btn-long" : "btn-short";

    switch (action.kind) {
        case "sign-in":
            btn.textContent = "Sign in to trade";
            btn.classList.add("btn-primary");
            btn.disabled = !isWalletReady();
            break;
        case "disabled":
            btn.textContent = action.label;
            btn.classList.add(sideClass);
            btn.disabled = true;
            break;
        case "wrap":
            btn.textContent = `Wrap ${formatDisplay(action.amount)} CSPR`;
            btn.classList.add("btn-primary");
            btn.disabled = false;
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
        case "flip":
            btn.textContent = `Flip ${side} to ${opposite(side)}`;
            btn.classList.add(side === "long" ? "btn-short" : "btn-long");
            btn.disabled = false;
            break;
    }
    renderStepsNote(action);
}

/**
 * Explain the extra transactions when the trade can't be sent in one go.
 */
function renderStepsNote(action: Action): void {
    const showNote = action.kind === "wrap" || action.kind === "approve";
    dom.stepsNote.classList.toggle("hidden", !showNote);
    if (!showNote) return;

    const approveNext = action.kind === "approve" || (action.kind === "wrap" && action.plan.approve);
    dom.unlimitedApprovalRow.hidden = !approveNext;

    if (action.kind === "approve") {
        dom.stepsTitle.textContent = "Approval needed first";
        dom.stepsText.textContent = "You'll sign two transactions: one to let the market use your WCSPR, then the trade itself.";
        return;
    }

    const { plan } = action;
    const steps = [`wrap ${formatDisplay(plan.wrap)} CSPR into WCSPR`];
    if (plan.approve) steps.push("approve the market to use your WCSPR");
    steps.push(`open the ${side} position`);
    const list = steps.length === 2 ? steps.join(", then ") : `${steps.slice(0, -1).join(", ")}, then ${steps[steps.length - 1]}`;
    const fees = formatDisplay(TX_FEE * BigInt(plan.transactions));

    dom.stepsTitle.textContent = `Not enough WCSPR: ${plan.transactions} transactions needed`;
    dom.stepsText.textContent =
        `Steps: ${list}. Each one starts automatically when the previous one confirms; ` +
        `your wallet asks you to sign each. Network fees are about ${fees} CSPR, ` +
        `and at least ${formatDisplay(EXIT_RESERVE)} CSPR stays in your wallet for closing the position and unwrapping later.`;
}

/**
 * Re-render the whole panel from current state. Safe to call at any time.
 */
export function renderTradePanel(): void {
    dom.sideLongBtn.setAttribute("aria-pressed", String(side === "long"));
    dom.sideShortBtn.setAttribute("aria-pressed", String(side === "short"));
    dom.modeOpenBtn.setAttribute("aria-pressed", String(mode === "open"));
    dom.modeCloseBtn.setAttribute("aria-pressed", String(mode === "close"));
    dom.modeFlipBtn.setAttribute("aria-pressed", String(mode === "flip"));
    dom.sideHint.textContent = SIDE_HINTS[side];

    const account = sideAccount();
    const maxOpen = account ? maxOpenAmount(account) : 0n;
    const includesCspr = !!account && maxOpen > account.wcspr;
    dom.tradeAvailableLabel.textContent = mode !== "open"
        ? `${capitalize(side)} position`
        : includesCspr ? "Available" : "Balance";
    dom.tradeAvailableValue.textContent = account
        ? formatWcspr(mode === "open" ? maxOpen : account.value)
        : "—";
    dom.tradeAvailableBtn.title = mode === "open" && account && includesCspr
        ? `${formatWcspr(account.wcspr)} + ${formatDisplay(maxOpen - account.wcspr)} CSPR that can be wrapped ` +
          `(keeps ${formatDisplay(EXIT_RESERVE)} CSPR for closing later, plus network fees)`
        : "Use maximum";

    const hasMax = !!account && (mode === "open" ? maxOpen > 0n : account.tokens > 0n);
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
    flow = null;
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
    flow = null;
    const scale = (x: bigint) => (x * BigInt(pct)) / 100n;

    if (mode === "open") {
        closeTokensOverride = null;
        dom.tradeAmountInput.value = formatInputAmount(scale(maxOpenAmount(account)));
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
        checkSendResult(await wcspr.approve(new Address(CONTRACT_ADDRESSES.market), new U256(approval.toString())));
    } catch (e: any) {
        onTransactionSentFailure(e, "Failed to approve the market");
    }
}

async function wrapForTrade(amount: bigint): Promise<void> {
    if (!transactionPreCheck("Please sign in to trade")) return;
    if (!("deposit" in wcspr)) return;

    beginTransaction({ kind: "wrap", amount: `${formatDisplay(amount)} CSPR` });
    showTransactionPopup("Wrap CSPR");
    disableTransactionButtons();
    try {
        setGas(DEFAULT_GAS_AMOUNT);
        // The amount stays in the input: once the wrap lands, the button moves on to the next step.
        checkSendResult(await wcspr.deposit(new U512(amount.toString())));
    } catch (e: any) {
        onTransactionSentFailure(e, "Failed to wrap CSPR");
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
        checkSendResult(await (tradedSide === "long" ? market.depositLong(value) : market.depositShort(value)));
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
        checkSendResult(await (tradedSide === "long" ? market.withdrawLong(value) : market.withdrawShort(value)));
        clearAmount();
    } catch (e: any) {
        onTransactionSentFailure(e, `Failed to close ${tradedSide} position`);
    }
}

async function flipPosition(tokens: bigint, minOut: bigint): Promise<void> {
    if (!transactionPreCheck("Please sign in to trade")) return;
    const from = side;
    const to = opposite(from);

    beginTransaction({ kind: `flip-to-${to}`, amount: `${formatDisplay(tokens)} ${from.toUpperCase()}` });
    showTransactionPopup(`Flip ${from} to ${to}`);
    disableTransactionButtons();
    try {
        setGas(DEFAULT_GAS_AMOUNT);
        const amount = new U256(tokens.toString());
        const minimum = new U256(minOut.toString());
        checkSendResult(await (from === "long"
            ? market.flipLongToShort(amount, minimum)
            : market.flipShortToLong(amount, minimum)));
        clearAmount();
    } catch (e: any) {
        onTransactionSentFailure(e, `Failed to flip ${from} to ${to}`);
    }
}

async function submit(): Promise<void> {
    const action = resolveAction();
    // Wrap and approve are only steps towards opening; remember the trade so it can continue.
    const amount = enteredAmount();
    flow = (action.kind === "wrap" || action.kind === "approve") && amount
        ? { side, amount, lastStep: action.kind, startedAt: Date.now() }
        : null;
    return runAction(action);
}

/**
 * Called after every transaction. If it was a successful step of a multi-step open,
 * start the next step; otherwise stop the sequence.
 */
function continueFlow(succeeded: boolean): void {
    const current = flow;
    flow = null;
    if (!current || !succeeded) return;
    if (Date.now() - current.startedAt > FLOW_TIMEOUT_MS) return;
    if (mode !== "open" || side !== current.side || enteredAmount() !== current.amount) return;

    const next = resolveAction();
    const isStep = next.kind === "wrap" || next.kind === "approve" || next.kind === "open";
    // Never repeat the step that just ran (e.g. balances not refreshed yet would ask to wrap again).
    if (!isStep || next.kind === current.lastStep) return;

    if (next.kind !== "open") {
        flow = { ...current, lastStep: next.kind };
    }
    runAction(next);
}

async function runAction(action: Action): Promise<void> {
    switch (action.kind) {
        case "sign-in":
            try {
                await connect();
            } catch (e: any) {
                showError(`Sign in failed: ${e?.message || e}`);
            }
            return;
        case "wrap":
            return wrapForTrade(action.amount);
        case "approve":
            return approve(action.amount);
        case "open":
            return openPosition(action.amount);
        case "close":
            return closePosition(action.tokens);
        case "flip":
            return flipPosition(action.tokens, action.minOut);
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
    dom.modeFlipBtn.addEventListener("click", () => setMode("flip"));

    dom.tradeAmountInput.addEventListener("input", (e) => {
        sanitizeNumericInput(e);
        flow = null;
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
    setTransactionOutcomeHandler(continueFlow);

    renderTradePanel();
}
