// ---------- DOM Element References ----------
// All DOM elements are initialized and exported for use throughout the application
const byId = (id) => document.getElementById(id);
// Connection elements
export const connectBtn = byId("connect-btn");
export const disconnectBtn = byId("disconnect-btn");
export const disconnectSection = byId("disconnect-section");
export const addressSpan = byId("address");
export const addressDropdownBtn = byId("address-dropdown-btn");
export const addressDropdownMenu = byId("address-dropdown-menu");
export const switchAccountBtn = byId("switch-account-btn");
// Theme toggle
export const themeToggle = byId("theme-toggle");
// Market card
export const currentPriceSpan = byId("current-price");
export const marketPausedBadge = byId("market-paused-badge");
export const refreshBtn = byId("refresh-btn");
export const longLiquiditySpan = byId("long-liquidity");
export const shortLiquiditySpan = byId("short-liquidity");
export const totalMarketValueSpan = byId("total-market-value");
export const longShareSpan = byId("long-share");
export const shortShareSpan = byId("short-share");
export const ratioBar = byId("ratio-bar");
export const ratioLong = byId("ratio-long");
export const ratioShort = byId("ratio-short");
// Account card
export const accountSignedOut = byId("account-signed-out");
export const accountSignedIn = byId("account-signed-in");
export const accountSignInBtn = byId("account-sign-in");
export const wcsprBalanceSpan = byId("wcspr-balance");
export const longPositionValue = byId("long-position-value");
export const shortPositionValue = byId("short-position-value");
export const totalPositionValueSpan = byId("total-position-value");
export const allowanceLine = byId("allowance-line");
export const marketAllowanceSpan = byId("market-allowance");
// Recent activity card
export const activitySection = byId("activity-section");
export const activityList = byId("activity-list");
export const activityEmpty = byId("activity-empty");
export const activityClearBtn = byId("activity-clear");
export const activityMoreBtn = byId("activity-more");
// Trade panel
export const sideLongBtn = byId("side-long");
export const sideShortBtn = byId("side-short");
export const sideHint = byId("side-hint");
export const modeOpenBtn = byId("mode-open");
export const modeCloseBtn = byId("mode-close");
export const tradeAmountInput = byId("trade-amount");
export const tradeAvailableBtn = byId("trade-available");
export const tradeAvailableLabel = byId("trade-available-label");
export const tradeAvailableValue = byId("trade-available-value");
export const tradeChips = Array.from(document.querySelectorAll("button[data-pct]"));
export const previewFeePct = byId("preview-fee-pct");
export const previewFee = byId("preview-fee");
export const previewReceiveLabel = byId("preview-receive-label");
export const previewReceive = byId("preview-receive");
export const previewAfterLabel = byId("preview-after-label");
export const previewAfter = byId("preview-after");
export const previewWrapRow = byId("preview-wrap-row");
export const previewWrap = byId("preview-wrap");
export const stepsNote = byId("steps-note");
export const stepsTitle = byId("steps-title");
export const stepsText = byId("steps-text");
export const unlimitedApprovalRow = byId("unlimited-approval-row");
export const unlimitedApprovalCheckbox = byId("unlimited-approval");
export const tradeSubmitBtn = byId("trade-submit");
// Wallet tools (faucet or wrap/unwrap)
export const walletTools = byId("wallet-tools");
export const faucetSection = byId("faucet-section");
export const wrapUnwrapSection = byId("wrap-unwrap-section");
export const faucetBtn = byId("faucet-btn");
export const wrapCsprBtn = byId("wrap-cspr-btn");
export const unwrapCsprBtn = byId("unwrap-cspr-btn");
export const wrapAmountInput = byId("wrap-amount");
export const unwrapAmountInput = byId("unwrap-amount");
export const unwrapMaxBtn = byId("unwrap-max-btn");
export const csprBalanceSpan = byId("cspr-balance");
export const wcsprBalanceUnwrap = byId("wcspr-balance-unwrap");
// Trading guide
export const tradingGuide = byId("trading-guide");
export const guideFaucet = byId("guide-faucet");
export const guideWrap = byId("guide-wrap");
// Notification elements
export const txSection = byId("tx-section");
export const txLinkAnchor = byId("tx-link");
// Error modal elements
export const errorModalOverlay = byId("error-modal-overlay");
export const errorModalMessage = byId("error-modal-message");
export const errorModalPanel = byId("error-modal-panel");
export const errorModalClose = byId("error-modal-close");
// Transaction progress elements
export const txProgressOverlay = byId("tx-progress-overlay");
export const txProgressSpinner = byId("tx-progress-spinner");
export const txProgressStatus = byId("tx-progress-status");
export const txProgressHash = byId("tx-progress-hash");
export const txProgressBar = byId("tx-progress-bar");
export const txProgressTime = byId("tx-progress-time");
export const txProgressPanel = byId("tx-progress-panel");
