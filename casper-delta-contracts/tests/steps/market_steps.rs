use cucumber::{then, when};
use odra::casper_types::U256;
use odra::prelude::Addressable;

use crate::common::{
    params::{Account, Amount, Price, TokenKind},
    world::CasperShortsWorld,
};

#[when(expr = "{account} goes long with {amount} WCSPR")]
fn go_long(world: &mut CasperShortsWorld, account: Account, amount: Amount) {
    world.go_long(account, amount.value());
}

#[when(expr = "{account} goes short with {amount} WCSPR")]
fn go_short(world: &mut CasperShortsWorld, account: Account, amount: Amount) {
    world.go_short(account, amount.value());
}

// When Alice withdraws 50 LONG
#[when(expr = "{account} withdraws {amount} {token_kind}")]
fn withdraw_long(
    world: &mut CasperShortsWorld,
    account: Account,
    amount: Amount,
    token: TokenKind,
) {
    match token {
        TokenKind::LONG => world.withdraw_long(account, amount.value()),
        TokenKind::SHORT => world.withdraw_short(account, amount.value()),
        TokenKind::WCSPR => panic!("Cannot withdraw using WCSPR"),
    }
}

#[when(expr = "price changes to {price} USD")]
fn set_price(world: &mut CasperShortsWorld, price: Price) {
    world.set_price(price.value());
}

#[then(expr = "price is {price} USD")]
fn check_price(world: &mut CasperShortsWorld, price: Price) {
    let market_state = world.get_market_state();
    assert_eq!(market_state.price(), price.value());
}

#[when(expr = "{account} transfers {amount} {token_kind} to {account}")]
#[then(expr = "{account} transfers {amount} {token_kind} to {account}")]
fn transfer(
    world: &mut CasperShortsWorld,
    sender: Account,
    amount: Amount,
    token: TokenKind,
    receiver: Account,
) {
    world.transfer(token, sender, amount.value(), receiver);
}

#[then(expr = "{account} cannot transfer {amount} {token_kind} to {account}")]
fn cannot_transfer(
    world: &mut CasperShortsWorld,
    sender: Account,
    amount: Amount,
    token: TokenKind,
    receiver: Account,
) {
    let result = world.try_transfer(token, sender, amount.value(), receiver);
    assert!(result.is_err());
}

#[when(expr = "{account} closes all {token_kind}")]
fn withdraw_all(world: &mut CasperShortsWorld, account: Account, token: TokenKind) {
    let amount = world.balance_of(token, account);
    match token {
        TokenKind::LONG => world.withdraw_long(account, amount),
        TokenKind::SHORT => world.withdraw_short(account, amount),
        TokenKind::WCSPR => panic!("Cannot withdraw using WCSPR"),
    }
}

#[then(expr = "{account} cannot go {token_kind} with {amount} WCSPR")]
fn cannot_go(world: &mut CasperShortsWorld, account: Account, token: TokenKind, amount: Amount) {
    let result = world.try_go(account, token, amount.value());
    assert!(
        result.is_err(),
        "Opening a {:?} position should fail",
        token
    );
}

#[when(expr = "Admin mints {amount} {token_kind} to {account}")]
fn admin_mints(world: &mut CasperShortsWorld, amount: Amount, token: TokenKind, account: Account) {
    world.mint_as_admin(token, account, amount.value());
}

#[then(expr = "{token_kind} liquidity is {amount} WCSPR")]
fn check_liquidity(world: &mut CasperShortsWorld, token: TokenKind, amount: Amount) {
    let state = world.get_market_state();
    let liquidity = match token {
        TokenKind::LONG => state.long_liquidity,
        TokenKind::SHORT => state.short_liquidity,
        TokenKind::WCSPR => panic!("WCSPR has no liquidity"),
    };
    let diff = liquidity.abs_diff(amount.value());
    assert!(
        diff < U256::from(10_000),
        "{:?} liquidity is {} motes but expected {}",
        token,
        liquidity,
        amount
    );
}

#[then("the market is solvent")]
fn market_is_solvent(world: &mut CasperShortsWorld) {
    let state = world.get_market_state();
    let held = world.balance_of(TokenKind::WCSPR, Account::MarketContract);
    assert!(
        state.long_liquidity + state.short_liquidity <= held,
        "Tracked liquidity {} exceeds held WCSPR {}",
        state.long_liquidity + state.short_liquidity,
        held
    );
}

#[then(expr = "{account} cannot close {amount} {token_kind}")]
fn cannot_close(world: &mut CasperShortsWorld, account: Account, amount: Amount, token: TokenKind) {
    let result = world.try_close(account, token, amount.value());
    assert!(result.is_err(), "Closing {:?} should fail", token);
}

#[when(expr = "{account} flips {amount} {token_kind} to the other side")]
fn flip(world: &mut CasperShortsWorld, account: Account, amount: Amount, token: TokenKind) {
    world
        .try_flip(account, token, amount.value(), U256::zero())
        .expect("Flip failed");
}

#[when(expr = "{account} flips the whole {token_kind} position")]
fn flip_all(world: &mut CasperShortsWorld, account: Account, token: TokenKind) {
    let amount = world.balance_of(token, account);
    world
        .try_flip(account, token, amount, U256::zero())
        .expect("Flip failed");
}

#[when(expr = "{account} flips {amount} {token_kind} expecting at least {amount} WCSPR")]
fn flip_with_minimum(
    world: &mut CasperShortsWorld,
    account: Account,
    amount: Amount,
    token: TokenKind,
    minimum: Amount,
) {
    world
        .try_flip(account, token, amount.value(), minimum.value())
        .expect("Flip failed");
}

#[then(expr = "{account} cannot flip {amount} {token_kind} to the other side")]
fn cannot_flip(world: &mut CasperShortsWorld, account: Account, amount: Amount, token: TokenKind) {
    let result = world.try_flip(account, token, amount.value(), U256::zero());
    assert!(result.is_err(), "Flipping {:?} should fail", token);
}

#[then(expr = "{account} cannot flip {amount} {token_kind} expecting at least {amount} WCSPR")]
fn cannot_flip_with_minimum(
    world: &mut CasperShortsWorld,
    account: Account,
    amount: Amount,
    token: TokenKind,
    minimum: Amount,
) {
    let result = world.try_flip(account, token, amount.value(), minimum.value());
    assert!(result.is_err(), "Flipping {:?} should fail", token);
}

#[then(expr = "{account} tries to close {account}'s {amount} LONG and fails")]
fn cannot_close_for_other(
    world: &mut CasperShortsWorld,
    caller: Account,
    owner: Account,
    amount: Amount,
) {
    let owner = world.address(owner);
    world.odra_env.set_caller(world.address(caller));
    let result = world.market.try_withdraw_long_from(&owner, amount.value());
    assert!(
        result.is_err(),
        "Closing another account's position should fail"
    );
}

#[then(expr = "{account} tries to open LONG with {account}'s {amount} WCSPR and fails")]
fn cannot_open_for_other(
    world: &mut CasperShortsWorld,
    caller: Account,
    owner: Account,
    amount: Amount,
) {
    let owner_address = world.address(owner);
    world.odra_env.set_caller(owner_address);
    world
        .wcspr_token
        .approve(&world.market.address(), &amount.value());
    world.odra_env.set_caller(world.address(caller));
    let result = world
        .market
        .try_deposit_long_from(&owner_address, amount.value());
    assert!(
        result.is_err(),
        "Spending another account's allowance should fail"
    );
}
