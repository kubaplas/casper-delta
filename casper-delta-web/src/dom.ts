// ---------- DOM Element References ----------
// All DOM elements are initialized and exported for use throughout the application

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Connection elements
export const connectBtn = byId<HTMLButtonElement>("connect-btn");
export const disconnectBtn = byId<HTMLButtonElement>("disconnect-btn");
export const disconnectSection = byId<HTMLDivElement>("disconnect-section");
export const addressSpan = byId<HTMLSpanElement>("address");
export const addressDropdownBtn = byId<HTMLButtonElement>("address-dropdown-btn");
export const addressDropdownMenu = byId<HTMLDivElement>("address-dropdown-menu");
export const switchAccountBtn = byId<HTMLButtonElement>("switch-account-btn");

// Theme toggle
export const themeToggle = byId<HTMLButtonElement>("theme-toggle");

// Market card
export const currentPriceSpan = byId<HTMLSpanElement>("current-price");
export const marketPausedBadge = byId<HTMLSpanElement>("market-paused-badge");
export const refreshBtn = byId<HTMLButtonElement>("refresh-btn");
export const longLiquiditySpan = byId<HTMLDivElement>("long-liquidity");
export const shortLiquiditySpan = byId<HTMLDivElement>("short-liquidity");
export const totalMarketValueSpan = byId<HTMLDivElement>("total-market-value");
export const longShareSpan = byId<HTMLSpanElement>("long-share");
export const shortShareSpan = byId<HTMLSpanElement>("short-share");
export const ratioBar = byId<HTMLDivElement>("ratio-bar");
export const ratioLong = byId<HTMLDivElement>("ratio-long");
export const ratioShort = byId<HTMLDivElement>("ratio-short");

// Account card
export const accountSignedOut = byId<HTMLDivElement>("account-signed-out");
export const accountSignedIn = byId<HTMLDivElement>("account-signed-in");
export const accountSignInBtn = byId<HTMLButtonElement>("account-sign-in");
export const wcsprBalanceSpan = byId<HTMLDivElement>("wcspr-balance");
export const longPositionValue = byId<HTMLDivElement>("long-position-value");
export const shortPositionValue = byId<HTMLDivElement>("short-position-value");
export const totalPositionValueSpan = byId<HTMLDivElement>("total-position-value");
export const allowanceLine = byId<HTMLSpanElement>("allowance-line");
export const marketAllowanceSpan = byId<HTMLSpanElement>("market-allowance");

// Recent activity card
export const activitySection = byId<HTMLElement>("activity-section");
export const activityList = byId<HTMLUListElement>("activity-list");
export const activityEmpty = byId<HTMLParagraphElement>("activity-empty");
export const activityClearBtn = byId<HTMLButtonElement>("activity-clear");
export const activityMoreBtn = byId<HTMLButtonElement>("activity-more");

// Trade panel
export const sideLongBtn = byId<HTMLButtonElement>("side-long");
export const sideShortBtn = byId<HTMLButtonElement>("side-short");
export const sideHint = byId<HTMLParagraphElement>("side-hint");
export const modeOpenBtn = byId<HTMLButtonElement>("mode-open");
export const modeCloseBtn = byId<HTMLButtonElement>("mode-close");
export const tradeAmountInput = byId<HTMLInputElement>("trade-amount");
export const tradeAvailableBtn = byId<HTMLButtonElement>("trade-available");
export const tradeAvailableLabel = byId<HTMLSpanElement>("trade-available-label");
export const tradeAvailableValue = byId<HTMLSpanElement>("trade-available-value");
export const tradeChips = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-pct]"));
export const previewFeePct = byId<HTMLSpanElement>("preview-fee-pct");
export const previewFee = byId<HTMLElement>("preview-fee");
export const previewReceiveLabel = byId<HTMLElement>("preview-receive-label");
export const previewReceive = byId<HTMLElement>("preview-receive");
export const previewAfterLabel = byId<HTMLElement>("preview-after-label");
export const previewAfter = byId<HTMLElement>("preview-after");
export const previewWrapRow = byId<HTMLDivElement>("preview-wrap-row");
export const previewWrap = byId<HTMLElement>("preview-wrap");
export const stepsNote = byId<HTMLDivElement>("steps-note");
export const stepsTitle = byId<HTMLParagraphElement>("steps-title");
export const stepsText = byId<HTMLParagraphElement>("steps-text");
export const unlimitedApprovalRow = byId<HTMLLabelElement>("unlimited-approval-row");
export const unlimitedApprovalCheckbox = byId<HTMLInputElement>("unlimited-approval");
export const tradeSubmitBtn = byId<HTMLButtonElement>("trade-submit");

// Wallet tools (faucet or wrap/unwrap)
export const walletTools = byId<HTMLElement>("wallet-tools");
export const faucetSection = byId<HTMLDivElement>("faucet-section");
export const wrapUnwrapSection = byId<HTMLDivElement>("wrap-unwrap-section");
export const faucetBtn = byId<HTMLButtonElement>("faucet-btn");
export const wrapCsprBtn = byId<HTMLButtonElement>("wrap-cspr-btn");
export const unwrapCsprBtn = byId<HTMLButtonElement>("unwrap-cspr-btn");
export const wrapAmountInput = byId<HTMLInputElement>("wrap-amount");
export const unwrapAmountInput = byId<HTMLInputElement>("unwrap-amount");
export const unwrapMaxBtn = byId<HTMLButtonElement>("unwrap-max-btn");
export const csprBalanceSpan = byId<HTMLSpanElement>("cspr-balance");
export const wcsprBalanceUnwrap = byId<HTMLSpanElement>("wcspr-balance-unwrap");

// Trading guide
export const tradingGuide = byId<HTMLDetailsElement>("trading-guide");
export const guideFaucet = byId<HTMLLIElement>("guide-faucet");
export const guideWrap = byId<HTMLLIElement>("guide-wrap");

// Notification elements
export const txSection = byId<HTMLDivElement>("tx-section");
export const txLinkAnchor = byId<HTMLAnchorElement>("tx-link");

// Error modal elements
export const errorModalOverlay = byId<HTMLDivElement>("error-modal-overlay");
export const errorModalMessage = byId<HTMLParagraphElement>("error-modal-message");
export const errorModalPanel = byId<HTMLDivElement>("error-modal-panel");
export const errorModalClose = byId<HTMLButtonElement>("error-modal-close");

// Transaction progress elements
export const txProgressOverlay = byId<HTMLDivElement>("tx-progress-overlay");
export const txProgressSpinner = byId<HTMLDivElement>("tx-progress-spinner");
export const txProgressStatus = byId<HTMLSpanElement>("tx-progress-status");
export const txProgressHash = byId<HTMLSpanElement>("tx-progress-hash");
export const txProgressBar = byId<HTMLDivElement>("tx-progress-bar");
export const txProgressTime = byId<HTMLSpanElement>("tx-progress-time");
export const txProgressPanel = byId<HTMLDivElement>("tx-progress-panel");
