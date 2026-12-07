use casper_delta_contracts::market::Market;
use casper_delta_contracts::system::MarketState;
use odra::casper_types::U256;
use odra::host::{Deployer, HostEnv, NoArgs};
use odra::prelude::Addressable;
use odra_cli::{
    cspr,
    scenario::{Args, Error, Scenario, ScenarioMetadata},
    CommandArg, ContractProvider, DeployedContractsContainer,
};

pub struct UpgradeMarket;

impl ScenarioMetadata for UpgradeMarket {
    const NAME: &'static str = "UpgradeMarket";
    const DESCRIPTION: &'static str =
        "Checks market solvency, then pauses, upgrades and verifies the Market contract";
}

fn abort(message: String) -> Error {
    odra_cli::log(format!("ABORTED: {}", message));
    Error::OdraError { message }
}

/// Checks the invariants the matched-exposure rebalance relies on.
fn check_invariants(state: &MarketState, held: U256) -> Result<(), Error> {
    let tracked = state.long_liquidity + state.short_liquidity;
    if tracked > held {
        return Err(abort(format!(
            "tracked liquidity {} exceeds the {} WCSPR motes held by the market",
            tracked, held
        )));
    }
    let sides = [
        ("long", state.long_liquidity, state.long_total_supply),
        ("short", state.short_liquidity, state.short_total_supply),
    ];
    for (side, liquidity, supply) in sides {
        if liquidity.is_zero() != supply.is_zero() {
            return Err(abort(format!(
                "{} side has liquidity {} and supply {}; resolve it manually before upgrading",
                side, liquidity, supply
            )));
        }
    }
    Ok(())
}

impl Scenario for UpgradeMarket {
    fn args(&self) -> Vec<CommandArg> {
        vec![]
    }

    fn run(
        &self,
        env: &HostEnv,
        container: &DeployedContractsContainer,
        _args: Args,
    ) -> Result<(), Error> {
        let mut market = container.contract_ref::<Market>(env)?;
        let market_address = market.address();

        // `get_address_market_state` reports the WCSPR balance of any address,
        // so it gives the market's own holdings without a separate token ref.
        let held = market
            .get_address_market_state(market_address)
            .wcspr_balance;
        let before = market.get_market_state();
        let config_before = market.get_config();
        odra_cli::log(format!("Market at {:?}", market_address));
        odra_cli::log(format!("State before upgrade: {:?}", before));
        odra_cli::log(format!("WCSPR held by the market: {}", held));
        check_invariants(&before, held)?;

        let was_paused = market.is_paused();
        if !was_paused {
            env.set_gas(cspr!(5));
            market.pause();
            odra_cli::log("Market paused.");
        }

        env.set_gas(cspr!(400));
        let mut market = Market::try_upgrade(env, market_address, NoArgs)?;
        odra_cli::log("Market upgraded.");

        // `update_price` is not guarded by the pause, so the price and liquidity split
        // may legitimately change between the reads. Supplies and config must not.
        let after = market.get_market_state();
        let held_after = market
            .get_address_market_state(market_address)
            .wcspr_balance;
        odra_cli::log(format!("State after upgrade: {:?}", after));
        if after.long_total_supply != before.long_total_supply
            || after.short_total_supply != before.short_total_supply
            || market.get_config() != config_before
        {
            return Err(abort(
                "token supplies or config changed during the upgrade; the market stays paused"
                    .to_string(),
            ));
        }
        check_invariants(&after, held_after)?;

        if !was_paused {
            env.set_gas(cspr!(5));
            market.unpause();
            odra_cli::log("Market unpaused.");
        }
        Ok(())
    }
}
