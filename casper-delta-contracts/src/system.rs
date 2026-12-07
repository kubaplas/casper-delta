/// Responible for calculations and state of the Casper Shorts.
/// It realizes the design explained in `README.md`.
use odra::casper_types::U256;

// ## State Definition
//
// The system is defined as:
//
// $State = (P, L_{Long}, L_{Short}, T_{Long}, T_{Short})$
//
// where:
// - $P$ is the current price of the asset,
// - $L_{Long}$ is the total amount of the asset for the long position,
// - $L_{Short}$ is the total amount of the asset for the short position,
// - $T_{Long}$ is the total supply for the long token,
// - $T_{Short}$ is the total supply for the short token.
//
// In addition:
//
// - $D$ - liquidity deposit for the long or short position,
// - $W$ - tokens amount to be exchanges for the asset.
// - $L$ - the amount of the asset for the long or short position.
// - $S$ - the total supply of the long or short token.
//
// ## Mechanics
//
// Whenever new price $Price_{i+1}$ is received the system updates the $State$,
// by rebalancing the liquidity between long and short positions.
//
// If the new price is higher than the previous price, the short position loses
// liquidity and the long position gains the same amount. And vice versa for a
// price decrease.
//
// Only the matched exposure, $M = min(L_{Long}, L_{Short})$, is at stake: the
// smaller side has 1x exposure and the larger side has $M / L$ exposure. A side
// without token holders has no counterparty, so nothing moves. This keeps the
// total liquidity constant and prevents a tiny position on a nearly empty side
// from capturing the whole other side.
//
// Token supplies change only on deposits and withdrawals.

pub static ONE_DOLLAR: u64 = 10_000;
pub static ONE_CENT: u64 = 100;
pub static ONE_TENTH_CENT: u64 = 10;

#[odra::odra_type]
pub struct MarketState {
    pub long_total_supply: U256,
    pub short_total_supply: U256,
    pub long_liquidity: U256,
    pub short_liquidity: U256,
    price: U256,
}

impl MarketState {
    pub fn new(price: U256) -> Self {
        MarketState {
            long_total_supply: U256::zero(),
            short_total_supply: U256::zero(),
            long_liquidity: U256::zero(),
            short_liquidity: U256::zero(),
            price,
        }
    }

    pub fn price(&self) -> U256 {
        self.price
    }

    /// Applies a new price and moves liquidity from the losing side to the winning one.
    ///
    /// A zero quote is treated as invalid and ignored, so the last reference price is kept
    /// and the move is settled by the next valid price.
    pub fn update_price(&mut self, new_price: U256) {
        if new_price.is_zero() || new_price == self.price {
            return;
        }
        if new_price > self.price {
            self.on_price_goes_up(new_price);
        } else {
            self.on_price_goes_down(new_price);
        }
    }

    // ## Price goes up
    //
    // Short position is losing liquidity and it is transferred to the long position.
    // Only the matched exposure, $M = min(L_{Long}, L_{Short})$, takes part in the
    // transfer, and the move is capped at 100%.
    //
    // $\Delta L(i + 1) = M(i) \times min(1, \frac{P(i+1)}{P(i)} - 1)$
    // $L_{Short}(i+1) = L_{Short}(i) - \Delta L$
    // $L_{Long}(i+1) = L_{Long}(i) + \Delta L$
    pub fn on_price_goes_up(&mut self, new_price: U256) {
        let old_price = self.price;
        self.price = new_price;
        if old_price.is_zero() || new_price <= old_price {
            return;
        }
        let delta = self.matched_delta(new_price - old_price, old_price, self.short_liquidity);
        self.short_liquidity -= delta;
        self.long_liquidity += delta;
    }

    // ## Price goes down
    //
    // Long position is losing liquidity and it is transferred to the short position.
    //
    // $\Delta L(i + 1) = M(i) \times (1 - \frac{P(i+1)}{P(i)})$
    // $L_{Short}(i+1) = L_{Short}(i) + \Delta L$
    // $L_{Long}(i+1) = L_{Long}(i) - \Delta L$
    pub fn on_price_goes_down(&mut self, new_price: U256) {
        if new_price.is_zero() {
            return;
        }
        let old_price = self.price;
        self.price = new_price;
        if old_price.is_zero() || new_price >= old_price {
            return;
        }
        let delta = self.matched_delta(old_price - new_price, old_price, self.long_liquidity);
        self.long_liquidity -= delta;
        self.short_liquidity += delta;
    }

    /// Liquidity moved from the losing side: the matched exposure times the relative
    /// price move (capped at 100%).
    ///
    /// Nothing moves when either side has no token holders, because there is no
    /// counterparty. The losing side always keeps at least one mote, so a side with
    /// a positive supply never ends up with zero liquidity and stays priceable.
    fn matched_delta(&self, price_diff: U256, old_price: U256, loser_liquidity: U256) -> U256 {
        if self.long_total_supply.is_zero() || self.short_total_supply.is_zero() {
            return U256::zero();
        }
        let matched = self.long_liquidity.min(self.short_liquidity);
        if matched.is_zero() {
            return U256::zero();
        }
        let delta = if price_diff >= old_price {
            matched
        } else {
            matched * price_diff / old_price
        };
        // loser_liquidity >= matched >= 1, so this cannot underflow.
        delta.min(loser_liquidity - U256::one())
    }

    // ## Token deposit
    //
    // When user deposits funds $D$ into the short or long position, the system
    // calculates the new amount of the position and the new total supply of the long
    // or short token.
    //
    // $L(i+1) = L(i) + D$
    // $\Delta T(i+1) = T(i) \times (\frac{L(i+1)}{L(i)} - 1)$
    // $T(i+1) = T(i) + \Delta S$
    pub fn on_deposit(&mut self, side: Side, amount: U256) -> U256 {
        let (old_liquidity, old_token_supply) = match side {
            Side::Long => (self.long_liquidity, self.long_total_supply),
            Side::Short => (self.short_liquidity, self.short_total_supply),
        };
        let new_liqidity = old_liquidity + amount;

        let delta_token_supply = if old_token_supply.is_zero() || old_liquidity.is_zero() {
            amount
        } else {
            old_token_supply * new_liqidity / old_liquidity - old_token_supply
        };

        let new_token_supply = old_token_supply + delta_token_supply;

        match side {
            Side::Long => {
                self.long_liquidity = new_liqidity;
                self.long_total_supply = new_token_supply;
            }
            Side::Short => {
                self.short_liquidity = new_liqidity;
                self.short_total_supply = new_token_supply;
            }
        }

        delta_token_supply
    }

    //## Token withdraw
    //
    // When user withdraws $W$ of $LONG$ or $SHORT$ tokens, the system calculates the
    // new amount of the position and the new total supply of the token.
    //
    // $T(i+1) = T(i) - W$
    // $\Delta L(i+1) = L(i) \times \frac{W}{T(i)}$, rounded down
    // $L(i+1) = L(i) - \Delta L$
    pub fn on_withdraw(&mut self, side: Side, amount: U256) -> U256 {
        let (old_liquidity, old_token_supply) = match side {
            Side::Long => (self.long_liquidity, self.long_total_supply),
            Side::Short => (self.short_liquidity, self.short_total_supply),
        };
        let new_token_supply = old_token_supply - amount;
        // Round down for the withdrawer, so the last mote of a side cannot leave while
        // tokens remain. Withdrawing the whole supply pays out the whole liquidity.
        let delta_liquidity = if amount == old_token_supply {
            old_liquidity
        } else {
            old_liquidity * amount / old_token_supply
        };
        let new_liquidity = old_liquidity - delta_liquidity;

        match side {
            Side::Long => {
                self.long_liquidity = new_liquidity;
                self.long_total_supply = new_token_supply;
            }
            Side::Short => {
                self.short_liquidity = new_liquidity;
                self.short_total_supply = new_token_supply;
            }
        }

        delta_liquidity
    }
}
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Side {
    Long,
    Short,
}

impl Side {
    pub fn opposite(self) -> Side {
        match self {
            Side::Long => Side::Short,
            Side::Short => Side::Long,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CSPR: u64 = 1_000_000_000;

    fn state(
        long_liq: u64,
        short_liq: u64,
        long_sup: u64,
        short_sup: u64,
        price: u64,
    ) -> MarketState {
        MarketState {
            long_total_supply: U256::from(long_sup),
            short_total_supply: U256::from(short_sup),
            long_liquidity: U256::from(long_liq),
            short_liquidity: U256::from(short_liq),
            price: U256::from(price),
        }
    }

    fn total_liquidity(state: &MarketState) -> U256 {
        state.long_liquidity + state.short_liquidity
    }

    // ## Example 1: Price goes up by more then 100%
    // Given:
    // $P(i) = 0.01 \text{USD/CSPR}$
    // $P(i+1) = 0.03 \text{ USD/CSPR}$
    // $L_{Short}(i) = 100 \text { CSPR}$
    // $L_{Long}(i) = 200 \text { CSPR}$
    //
    // Then:
    // $M(i) = min(200, 100) = 100 \text{ CSPR}$
    // $\Delta L(i+1) = 100 \times min(1, \frac{0.03}{0.01} - 1) = 100 \text{ CSPR}$
    // The short side keeps its last mote, so it stays priceable:
    // $L_{Short}(i+1) = 1 \text{ mote}$
    // $L_{Long}(i+1) = 300 \text{ CSPR} - 1 \text{ mote}$
    #[test]
    fn example_1_when_price_goes_up_by_more_then_100_percent() {
        let mut state = state(200 * CSPR, 100 * CSPR, 200 * CSPR, 100 * CSPR, ONE_CENT);
        state.update_price(U256::from(3 * ONE_CENT));

        let expected = self::state(300 * CSPR - 1, 1, 200 * CSPR, 100 * CSPR, 3 * ONE_CENT);
        assert_eq!(state, expected);
    }

    // ## Example 2: Price goes up by less then 100%
    //
    // Given:
    // $P(i) = 0.01 \text{USD/CSPR}$
    // $P(i+1) = 0.014 \text{ USD/CSPR}$
    // $L_{Short}(i) = 100 \text { CSPR}$
    // $L_{Long}(i) = 200 \text { CSPR}$
    //
    // Then:
    // $\Delta L(i+1) = min(200, 100) \times min(1, \frac{0.014}{0.01} - 1) = 100 \times 0.4 = 40 \text { CSPR}$
    // $L_{Short}(i+1) = 100 - 40 = 60 \text { CSPR}$
    // $L_{Long}(i+1) = 200 + 40 = 240 \text { CSPR}$
    #[test]
    fn example_2_when_price_goes_up_by_less_then_100_percent() {
        let mut state = state(200, 100, 200, 100, ONE_CENT);
        state.update_price(U256::from(14 * ONE_TENTH_CENT));

        let expected = self::state(240, 60, 200, 100, 14 * ONE_TENTH_CENT);
        assert_eq!(state, expected);
    }

    // ## Example 3: Price goes down
    //
    // Given:
    // $P(i) = 0.02 \text{USD/CSPR}$
    // $P(i+1) = 0.015 \text{ USD/CSPR}$
    // $L_{Short}(i) = 100 \text { CSPR}$
    // $L_{Long}(i) = 200 \text { CSPR}$
    //
    // Then:
    // $\Delta L(i+1) = min(200, 100) \times (1 - \frac{0.015}{0.02}) = 100 \times 0.25 = 25 \text { CSPR}$
    // $L_{Short}(i+1) = 100 + 25 = 125 \text { CSPR}$
    // $L_{Long}(i+1) = 200 - 25 = 175 \text { CSPR}$
    #[test]
    fn example_3_when_price_goes_down() {
        let mut state = state(200, 100, 200, 100, 2 * ONE_CENT);
        state.update_price(U256::from(15 * ONE_TENTH_CENT));

        let expected = self::state(175, 125, 200, 100, 15 * ONE_TENTH_CENT);
        assert_eq!(state, expected);
    }

    #[test]
    fn larger_short_side_gains_only_the_matched_exposure() {
        // Longs are the smaller side; tripling the price moves all of their matched
        // exposure from the shorts, but no more.
        let mut state = state(100, 200, 100, 200, ONE_CENT);
        state.update_price(U256::from(3 * ONE_CENT));
        assert_eq!(state, self::state(200, 100, 100, 200, 3 * ONE_CENT));
    }

    #[test]
    fn dust_position_cannot_capture_the_other_side() {
        // One mote of shorts against 1000 CSPR of longs: a 20% drop moves nothing.
        let mut state = state(1000 * CSPR, 1, 1000 * CSPR, 1, ONE_CENT);
        state.update_price(U256::from(8 * ONE_TENTH_CENT));
        assert_eq!(
            state,
            self::state(1000 * CSPR, 1, 1000 * CSPR, 1, 8 * ONE_TENTH_CENT)
        );

        // 10 CSPR of shorts gains 20% of its own stake, not of the long side.
        let mut state = self::state(1000 * CSPR, 10 * CSPR, 1000 * CSPR, 10 * CSPR, ONE_CENT);
        state.update_price(U256::from(8 * ONE_TENTH_CENT));
        assert_eq!(
            state,
            self::state(
                998 * CSPR,
                12 * CSPR,
                1000 * CSPR,
                10 * CSPR,
                8 * ONE_TENTH_CENT
            )
        );
    }

    #[test]
    fn large_price_drop_keeps_total_liquidity() {
        // The old formula moved L * (P_old / P_new - 1) here, which inflated liquidity.
        let mut state = state(200, 100, 200, 100, ONE_DOLLAR);
        state.update_price(U256::one());
        assert_eq!(state, self::state(101, 199, 200, 100, 1));
        assert_eq!(total_liquidity(&state), U256::from(300));
    }

    #[test]
    fn side_without_holders_takes_nothing() {
        // Shorts withdrew everything: longs keep their liquidity on a drop.
        let mut state = state(300, 0, 300, 0, ONE_CENT);
        state.update_price(U256::from(5 * ONE_TENTH_CENT));
        assert_eq!(state, self::state(300, 0, 300, 0, 5 * ONE_TENTH_CENT));

        // A legacy orphan (liquidity with no supply) does not grow either.
        let mut state = self::state(300, 50, 300, 0, ONE_CENT);
        state.update_price(U256::from(5 * ONE_TENTH_CENT));
        assert_eq!(state, self::state(300, 50, 300, 0, 5 * ONE_TENTH_CENT));
    }

    #[test]
    fn zero_prices_do_not_move_liquidity() {
        // A zero quote is ignored and the reference price is kept.
        let mut state = state(200, 100, 200, 100, ONE_CENT);
        state.update_price(U256::zero());
        assert_eq!(state, self::state(200, 100, 200, 100, ONE_CENT));

        // A zero reference price is replaced without settling any PnL.
        let mut state = self::state(200, 100, 200, 100, 0);
        state.update_price(U256::from(ONE_CENT));
        assert_eq!(state, self::state(200, 100, 200, 100, ONE_CENT));
    }

    #[test]
    fn withdraw_rounds_down_and_keeps_the_last_mote() {
        let mut state = state(1, 0, 1_000_000 * CSPR, 0, ONE_CENT);
        let paid = state.on_withdraw(Side::Long, U256::from(500_000 * CSPR));
        assert_eq!(paid, U256::zero());
        assert_eq!(state.long_liquidity, U256::one());

        let paid = state.on_withdraw(Side::Long, U256::from(500_000 * CSPR));
        assert_eq!(paid, U256::one());
        assert_eq!(state, self::state(0, 0, 0, 0, ONE_CENT));
    }

    /// Checks that each side has a zero supply exactly when it has zero liquidity.
    fn assert_supply_liquidity_invariant(state: &MarketState) {
        assert_eq!(
            state.long_total_supply.is_zero(),
            state.long_liquidity.is_zero(),
            "{:?}",
            state
        );
        assert_eq!(
            state.short_total_supply.is_zero(),
            state.short_liquidity.is_zero(),
            "{:?}",
            state
        );
    }

    #[test]
    fn random_sequence_conserves_liquidity_and_invariant() {
        // Simple LCG so the test is deterministic and needs no extra crates.
        let mut seed: u64 = 0x2545_F491_4F6C_DD1D;
        let mut next = |bound: u64| {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (seed >> 33) % bound
        };

        let mut state = state(0, 0, 0, 0, ONE_CENT);
        // WCSPR held by the market, tracked independently of the state.
        let mut held = U256::zero();
        // Outstanding tokens per side, standing in for user balances.
        let mut tokens = [U256::zero(), U256::zero()];

        for _ in 0..5_000 {
            let side_idx = next(2) as usize;
            let side = if side_idx == 0 {
                Side::Long
            } else {
                Side::Short
            };
            match next(4) {
                0 => {
                    // Price moves between -60% and +150%.
                    let price = state.price().as_u64();
                    // Keep the price in a realistic range so the test itself cannot overflow.
                    let new_price = (price * (40 + next(211)) / 100).clamp(1, 1_000_000_000);
                    state.update_price(U256::from(new_price));
                }
                1 => {
                    let amount = U256::from(1 + next(1000 * CSPR));
                    let before = state.clone();
                    let minted = state.on_deposit(side, amount);
                    if minted.is_zero() {
                        // The market reverts deposits that would mint nothing.
                        state = before;
                    } else {
                        held += amount;
                        tokens[side_idx] += minted;
                    }
                }
                _ => {
                    if tokens[side_idx].is_zero() {
                        continue;
                    }
                    let amount = if next(4) == 0 {
                        tokens[side_idx]
                    } else {
                        U256::from(1 + next(tokens[side_idx].min(U256::from(u64::MAX)).as_u64()))
                    };
                    let paid = state.on_withdraw(side, amount);
                    held -= paid;
                    tokens[side_idx] -= amount;
                }
            }
            assert_eq!(total_liquidity(&state), held);
            assert_eq!(state.long_total_supply, tokens[0]);
            assert_eq!(state.short_total_supply, tokens[1]);
            assert_supply_liquidity_invariant(&state);
        }
    }

    // ## Example 4: Liquidity deposit
    //
    // Given:
    // $L(i) = 200 \text { CSPR}$
    // $D = 100 \text { CSPR}$
    // $T(i) = 1000 \text{ LONG}$
    //
    // Then:
    // $L(i+1) = 200 + 100 = 300 \text{ CSPR}$
    // $\Delta T(i+1) = 1000 \times (\frac{300}{200} - 1) = 1000 \times 0.5 = 500 \text{ LONG}$
    // $T_{Long}(i+1) = 1000 + 500 = 1500 \text{ LONG}$
    #[test]
    fn example_4_liquidity_deposit() {
        let mut state = MarketState {
            long_total_supply: U256::from(1000),
            short_total_supply: U256::zero(),
            long_liquidity: U256::from(200),
            short_liquidity: U256::zero(),
            price: U256::from(ONE_CENT),
        };
        state.on_deposit(Side::Long, U256::from(100));

        let expected = MarketState {
            long_total_supply: U256::from(1500),
            short_total_supply: U256::zero(),
            long_liquidity: U256::from(300),
            short_liquidity: U256::zero(),
            price: U256::from(ONE_CENT),
        };
        assert_eq!(state, expected);
    }

    // ## Example 5: Liquidity withdraw
    //
    // Given:
    // $L(i) = 400 \text { CSPR}$
    // $W = 100 \text { LONG}$
    // $T(i) = 1000 \text{ LONG}$
    //
    // Then:
    // $T(i+1) = 1000 - 100 = 900 \text{ LONG}$
    // $\Delta L(i+1) = 400 \times (1 - \frac{900}{1000}) = 400 \times 0.1 = 40 \text{ CSPR}$
    // $L(i+1) = 400 - 40 = 360 \text{ CSPR}$
    #[test]
    fn example_5_liquidity_withdraw() {
        let mut state = MarketState {
            long_total_supply: U256::from(1000),
            short_total_supply: U256::zero(),
            long_liquidity: U256::from(400),
            short_liquidity: U256::zero(),
            price: U256::from(ONE_CENT),
        };
        state.on_withdraw(Side::Long, U256::from(100));

        let expected = MarketState {
            long_total_supply: U256::from(900),
            short_total_supply: U256::zero(),
            long_liquidity: U256::from(360),
            short_liquidity: U256::zero(),
            price: U256::from(ONE_CENT),
        };
        assert_eq!(state, expected);
    }

    #[test]
    fn example_6_first_deposit() {
        let mut state = MarketState {
            long_total_supply: U256::zero(),
            short_total_supply: U256::zero(),
            long_liquidity: U256::zero(),
            short_liquidity: U256::zero(),
            price: U256::from(ONE_CENT),
        };
        state.on_deposit(Side::Long, U256::from(100));

        let expected = MarketState {
            long_total_supply: U256::from(100),
            short_total_supply: U256::zero(),
            long_liquidity: U256::from(100),
            short_liquidity: U256::zero(),
            price: U256::from(ONE_CENT),
        };
        assert_eq!(state, expected);
    }
}
