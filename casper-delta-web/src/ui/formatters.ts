import { U256, U512 } from "casper-delta-wasm-client";
import { TOKEN_DECIMALS } from "../config.js";

// ---------- Number Formatting Functions ----------

/**
 * Format a U256 or U512 value for display
 */
export function formatNumber(value: U256 | U512, decimals: number = TOKEN_DECIMALS): string {
    try {
        let formatter;
        if (value instanceof U256) {
            formatter = value.formatter(decimals);
        } else {
            formatter = value.formatter(decimals);
        }

        // For very small numbers, use higher precision
        const formatted4 = formatter.fmtWithPrecision(4);
        if (formatted4 === "0.0000") {
            // Try with higher precision for very small values
            const formatted9 = formatter.fmtWithPrecision(9);
            // If it's still zero with 9 decimals, return 0.0
            if (formatted9 === "0.000000000") {
                return "0.0";
            }
            return formatted9;
        }

        return formatted4;
    } catch (e) {
        console.error("Error formatting number:", e);
        return "0.0";
    }
}

/**
 * Format a token amount for reading (not for inputs): thousands separators, at most
 * 2 decimals, and compact notation (e.g. 3.49M) for large values.
 */
export function formatDisplay(value: U256 | bigint, decimals: number = TOKEN_DECIMALS): string {
    const raw = typeof value === "bigint" ? value : value.toBigInt();
    const n = Number(raw) / 10 ** decimals;
    if (n === 0) return "0";
    const abs = Math.abs(n);
    if (abs >= 1_000_000) {
        return n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 });
    }
    if (abs >= 1) {
        return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
    }
    return n.toLocaleString("en-US", { maximumSignificantDigits: 4 });
}

/**
 * Format a token amount with its unit, e.g. "1,234.5 WCSPR".
 */
export function formatWcspr(value: U256 | bigint): string {
    return `${formatDisplay(value)} WCSPR`;
}

/**
 * Formatter for allowance values that shows "MAX" for very large amounts
 */
export function formatAllowance(value: U256, decimals: number = TOKEN_DECIMALS): string {
    try {
        // Check if this is the max approval value we use (2^128 - 1)
        const maxApprovalValue = "340282366920938463463374607431768211455";
        const valueString = value.toString();

        // If it's the exact max value or any value larger than 10^30, show as MAX
        if (valueString === maxApprovalValue || valueString.length > 30) {
            return "Unlimited";
        }

        // For normal values, use standard formatting
        return formatDisplay(value, decimals);
    } catch (e) {
        console.error("Error formatting allowance:", e);
        return formatNumber(value, decimals);
    }
}

/**
 * Formatter specifically for dollar prices (WCSPR price in USD)
 * Simple implementation showing 3 significant decimals in the output.
 */
export function formatDollarPrice(value: U256, decimals: number = TOKEN_DECIMALS): string {
    try {
        // Default to provided decimals (usually 9), but fall back to common price scales 
        // (5 or 4 decimals) if the resulting value is suspiciously small.
        let floatValue = parseFloat(value.formatter(decimals).fmtWithPrecision(12));

        if (floatValue > 0 && floatValue < 0.0001) {
            const alt5 = parseFloat(value.formatter(5).fmtWithPrecision(12));
            if (alt5 >= 0.0001) floatValue = alt5;
            else {
                const alt4 = parseFloat(value.formatter(4).fmtWithPrecision(12));
                if (alt4 >= 0.0001) floatValue = alt4;
            }
        }

        if (floatValue === 0) return "$0.00";

        return "$" + floatValue.toLocaleString("en-US", {
            minimumSignificantDigits: 3,
            maximumSignificantDigits: 3,
        });
    } catch (e) {
        console.error("Error formatting dollar price:", e);
        return "$0.00";
    }
}

/**
 * Parse amount from HTML input
 */
export function parseAmount(input: HTMLInputElement): U256 | null {
    try {
        // Allow only digits and one dot
        const sanitized = input.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
        if (sanitized !== input.value) input.value = sanitized;
        const value = parseFloat(sanitized);
        if (isNaN(value) || value <= 0) return null;
        return parseAmountFromNumber(value);
    } catch (e) {
        console.error("Error parsing amount:", e);
        return null;
    }
}

/**
 * Convert a number to U256 with proper decimal handling
 */
export function parseAmountFromNumber(value: number): U256 {
    // Use string-based conversion to avoid floating point precision issues
    const amountStr = value.toFixed(TOKEN_DECIMALS);
    const [wholePart, decimalPart = ""] = amountStr.split(".");
    const paddedDecimalPart = decimalPart.padEnd(TOKEN_DECIMALS, "0");
    const fullAmountStr = wholePart + paddedDecimalPart;

    return new U256(fullAmountStr);
}

/**
 * Parse a decimal string (e.g. "12.5") into base units without going through floats.
 * Returns null for empty, malformed or non-positive input.
 */
export function parseAmountToBigInt(text: string, decimals: number = TOKEN_DECIMALS): bigint | null {
    const sanitized = text.trim().replace(/,/g, "");
    if (!/^\d*\.?\d*$/.test(sanitized) || sanitized === "" || sanitized === ".") return null;
    const [whole, fraction = ""] = sanitized.split(".");
    const value = BigInt((whole || "0") + fraction.slice(0, decimals).padEnd(decimals, "0"));
    return value > 0n ? value : null;
}

/**
 * Format base units as a plain decimal string suitable for an input field (no separators).
 */
export function formatInputAmount(value: bigint, decimals: number = TOKEN_DECIMALS): string {
    const base = 10n ** BigInt(decimals);
    const whole = value / base;
    const fraction = (value % base).toString().padStart(decimals, "0").replace(/0+$/, "");
    return fraction ? `${whole}.${fraction}` : whole.toString();
}
