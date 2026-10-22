//! Bootstraps the external dependencies of Casper Delta on a local NCTL network:
//! a WrappedNativeToken (WCSPR) and a configured StyksPriceFeed with an initial
//! CSPRUSD price. On testnet/mainnet these already exist and are passed via
//! `WCSPR_TOKEN_ADDRESS` and `PRICE_FEED_ADDRESS`.
use casper_delta_contracts::wrapped_native::WrappedNativeToken;
use odra::host::{HostEnv, NoArgs};
use odra::prelude::Addressable;
use odra_cli::{deploy::DeployScript, DeployedContractsContainer, DeployerExt, OdraCli};
use styks_contracts::styks_price_feed::StyksPriceFeedRole::{ConfigManager, PriceSupplier};
use styks_contracts::styks_price_feed::{StyksPriceFeed, StyksPriceFeedConfig};

const PRICE_FEED_ID: &str = "CSPRUSD";
const INITIAL_PRICE: u64 = 100;

pub struct NctlBootstrap;
impl DeployScript for NctlBootstrap {
    fn deploy(
        &self,
        env: &HostEnv,
        container: &mut DeployedContractsContainer,
    ) -> Result<(), odra_cli::deploy::Error> {
        let wcspr = WrappedNativeToken::load_or_deploy(env, NoArgs, container, 400_000_000_000)?;
        let mut price_feed =
            StyksPriceFeed::load_or_deploy(env, NoArgs, container, 400_000_000_000)?;

        let owner = env.get_account(0);
        env.set_gas(5_000_000_000);
        price_feed.grant_role(&ConfigManager.role_id(), &owner);
        price_feed.grant_role(&PriceSupplier.role_id(), &owner);
        // Wide heartbeat window so a single price push stays valid for a few hours locally.
        price_feed.set_config(StyksPriceFeedConfig {
            heartbeat_interval: 3600,
            heartbeat_tolerance: 1799,
            twap_window: 5,
            twap_tolerance: 4,
            price_feed_ids: vec![PRICE_FEED_ID.to_string()],
        });
        price_feed.add_to_feed(vec![(PRICE_FEED_ID.to_string(), INITIAL_PRICE)]);

        println!("WCSPR_TOKEN_ADDRESS={}", wcspr.address().to_string());
        println!("PRICE_FEED_ADDRESS={}", price_feed.address().to_string());
        Ok(())
    }
}

pub fn main() {
    OdraCli::new()
        .about("Bootstraps WCSPR and Styks price feed on NCTL")
        .deploy(NctlBootstrap)
        .contract::<WrappedNativeToken>()
        .contract::<StyksPriceFeed>()
        .build()
        .run();
}
