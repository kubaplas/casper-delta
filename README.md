# Casper Delta - Perpetual Swap Smart Contract
![logo.png](logo_smol.png)
## Introduction
Perpetual swap is a contract between two parties to bet on the price of an
asset. One party goes long and the other goes short.

## Oracle
The Market Contract is connected to the 3party oracle that provides current asset
price denominated in USD.

## Mechanics
There are two main components of the system:
- The Market contract that manages the funds.
- Two token contracts (Long and Short) that represents the long and short position.

When user deposits funds, all goes into the Market. User has to choose if he
wants to go long or short. The user receives the corresponding token that
represents the ownership of deposited funds. The Market keeps track of the total
amount of the asset for the long and short positions.

When the price changes the Market changes the amount of the asset for the long
and short positions. 

## Market Contract

The Market contract is initialized with:
- Long Token address,
- Short Token address,

The Market contract has the following functions:
- deposit_long(&self, amount: U256, price_data: OracleProof)
- deposit_short(&self, amount: U256, price_data: OracleProof)
- withdraw_long(&self, amount: U256, price_data: OracleProof)
- withdraw_short(&self, amount: U256, price_data: OracleProof)
- flip_long_to_short(&mut self, long_token_amount: U256, min_wcspr_out: U256)
- flip_short_to_long(&mut self, short_token_amount: U256, min_wcspr_out: U256)
- get_long_balance(&self, addr: Address) -> U256
- get_short_balance(&self, addr: Address) -> U256
- get_total_deposit(&self) -> U256
- get_partial_deposits(&self) -> (U256, U256)
- get_collected_fee(&self) -> U256
- withdraw_fee(&self, amount: U256)

## State Definition

The system is defined as:

$State = (P, L_{Long}, L_{Short}, T_{Long}, T_{Short})$

where:
- $P$ is the current price of the asset,
- $L_{Long}$ is the total amount of the asset for the long position,
- $L_{Short}$ is the total amount of the asset for the short position,
- $T_{Long}$ is the total supply for the long token,
- $T_{Short}$ is the total supply for the short token.

In addition:

- $D$ - liquidity deposit for the long or short position,
- $W$ - tokens amount to be exchanges for the asset.
- $L$ - the amount of the asset for the long or short position.
- $S$ - the total supply of the long or short token.


## Mechanics

Whenever new price $Price_{i+1}$ is received the system updates the $State$,
by rebalancing the liquidity between long and short positions.

If the new price is higher than the previous price, the short position loses
liquidity and the long position gains the same amount. And vice versa for a
price decrease.

Only the __matched exposure__ $M = min(L_{Long}, L_{Short})$ is at stake. The
smaller side has 1x exposure to the price move and the larger side has $M / L$
exposure. A side without token holders has no counterparty, so nothing moves.
This keeps the total liquidity constant and prevents a tiny position on a nearly
empty side from capturing the whole other side.

Then the system updates the total supply of the long or short token.

## Price goes up

Short position is losing liquidity and it is transferred to the long position.
The move is capped at 100% of the matched exposure. 

$\Delta L(i + 1) = M(i) \times min(1, \frac{P(i+1)}{P(i)} - 1)$

$L_{Short}(i+1) = L_{Short}(i) - \Delta L$

$L_{Long}(i+1) = L_{Long}(i) + \Delta L$

## Price goes down

Long position is losing liquidity and it is transferred to the short position.

$\Delta L(i + 1) = M(i) \times (1 - \frac{P(i+1)}{P(i)})$

$L_{Short}(i+1) = L_{Short}(i) + \Delta L$

$L_{Long}(i+1) = L_{Long}(i) - \Delta L$

## Token deposit

When user deposits funds $D$ into the short or long position, the system
calculates the new amount of the position and the new total supply of the long
or short token.

$L(i+1) = L(i) + D$

$\Delta T(i+1) = T(i) \times (\frac{L(i+1)}{L(i)} - 1)$

$T(i+1) = T(i) + \Delta S$

## Token withdraw

When user withdraws $W$ of $LONG$ or $SHORT$ tokens, the system calculates the
new amount of the position and the new total supply of the token.

$T(i+1) = T(i) - W$

$\Delta L(i+1) = L(i) \times \frac{W}{T(i)}$

$L(i+1) = L(i) - \Delta L$

## Position flip

A flip moves a position to the other side in one transaction: it withdraws $W$
tokens from one side and deposits the result into the other, at the same price.
The WCSPR never leaves the market, so no allowance is needed. Both the close
and the open fee are charged, so a flip costs the same as closing and reopening.
The transaction reverts when the net amount moved into the other side is below
`min_wcspr_out` (0 disables the check).

## Example 1: Price goes up by more then 100%

Given:

$P(i) = 0.01 \text{USD/CSPR}$

$P(i+1) = 0.03 \text{ USD/CSPR}$

$L_{Short}(i) = 100 \text { CSPR}$

$L_{Long}(i) = 200 \text { CSPR}$

Then:

$\Delta L(i+1) = min(200, 100) \times min(1, \frac{0.03}{0.01} - 1) = 100 \times 1 = 100 \text{ CSPR}$, less the one mote the short side keeps

$L_{Short}(i+1) = 1 \text{ mote}$

$L_{Long}(i+1) = 300 \text{ CSPR} - 1 \text{ mote}$

## Example 2: Price goes up by less then 100%

Given:

$P(i) = 0.01 \text{USD/CSPR}$

$P(i+1) = 0.014 \text{ USD/CSPR}$

$L_{Short}(i) = 100 \text { CSPR}$

$L_{Long}(i) = 200 \text { CSPR}$

Then:

$\Delta L(i+1) = min(200, 100) \times min(1, \frac{0.014}{0.01} - 1) = 100 \times 0.4 = 40 \text { CSPR}$

$L_{Short}(i+1) = 100 - 40 = 60 \text { CSPR}$

$L_{Long}(i+1) = 200 + 40 = 240 \text { CSPR}$

## Example 3: Price goes down

Given:

$P(i) = 0.02 \text{USD/CSPR}$

$P(i+1) = 0.015 \text{ USD/CSPR}$

$L_{Short}(i) = 100 \text { CSPR}$

$L_{Long}(i) = 200 \text { CSPR}$

Then:

$\Delta L(i+1) = min(200, 100) \times (1 - \frac{0.015}{0.02}) = 100 \times 0.25 = 25 \text{ CSPR}$

$L_{Short}(i+1) = 100 + 25 = 125 \text{ CSPR}$

$L_{Long}(i+1) = 200 - 25 = 175 \text{ CSPR}$

## Example 4: Liquidity deposit

Given:

$L(i) = 200 \text { CSPR}$

$D = 100 \text { CSPR}$

$T(i) = 1000 \text{ LONG}$

Then:

$L(i+1) = 200 + 100 = 300 \text{ CSPR}$

$\Delta T(i+1) = 1000 \times (\frac{300}{200} - 1) = 1000 \times 0.5 = 500 \text{ LONG}$

$T_{Long}(i+1) = 1000 + 500 = 1500 \text{ LONG}$

## Example 5: Liquidity withdraw

Given:

$L(i) = 400 \text { CSPR}$

$W = 100 \text { LONG}$

$T(i) = 1000 \text{ LONG}$

Then:

$T(i+1) = 1000 - 100 = 900 \text{ LONG}$

$\Delta L(i+1) = 400 \times (1 - \frac{900}{1000}) = 400 \times 0.1 = 40 \text{ CSPR}$

$L(i+1) = 400 - 40 = 360 \text{ CSPR}$

## Web client: reading the chain

`casper-delta-web` sends transactions through the generated wasm client (`casper_delta_client`), but it does not call the contracts' view entry points: those need a speculative-execution node, and no public one is available. It reads contract storage instead:

- `odra-storage-reader` (vendored in `casper-delta-web/vendor`, built from Odra 2.11.0 with `wasm-pack build --target web`) locates each field in storage and decodes it, using the contract schemas in `casper-delta-web/schemas` (`just web-schemas` copies them from `resources/`).
- `src/data/chainReader.ts` reads the market, the Styks price feed and the tokens at one state root hash.
- `src/data/marketMath.ts` redoes what the view entry points computed: the Styks TWAP and the rebalance to it, and position values.

`just test-web` checks that port against fixtures computed by the Rust code (`web_fixtures` in `system.rs`).
