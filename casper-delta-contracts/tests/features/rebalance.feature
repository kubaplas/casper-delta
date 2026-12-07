Feature: Matched-exposure rebalance

    Scenario: A dust short gains only on its own stake
        When Alice goes long with 300 WCSPR
        And Bob goes short with 1 WCSPR
        And price changes to 0.008 USD
        # 20% of the matched 0.995 WCSPR moves, not 20% of the long side.
        Then SHORT liquidity is 1.194 WCSPR
        And LONG liquidity is 298.301 WCSPR
        When Bob closes all SHORT
        Then Bob has 1000.18803 WCSPR
        And MarketContract has 298.301 WCSPR

    Scenario: A side without holders takes nothing
        When Alice goes long with 300 WCSPR
        And price changes to 0.008 USD
        Then LONG liquidity is 298.5 WCSPR
        When Bob goes short with 1 WCSPR
        And Bob closes all SHORT
        Then Bob has 999.990025 WCSPR
        When Alice closes all LONG
        Then Alice has 997.0075 WCSPR
        And MarketContract has 0 WCSPR

    Scenario: A price drop above 50% keeps the market solvent
        When Alice goes long with 300 WCSPR
        And Bob goes short with 300 WCSPR
        And price changes to 0.004 USD
        Then LONG liquidity is 119.4 WCSPR
        And SHORT liquidity is 477.6 WCSPR
        And the market is solvent
        When Alice closes all LONG
        And Bob closes all SHORT
        Then Alice has 818.803 WCSPR
        And Bob has 1175.212 WCSPR
        And MarketContract has 0 WCSPR

    Scenario: The smaller long side has 1x exposure
        When Alice goes long with 100 WCSPR
        And Bob goes short with 300 WCSPR
        And price changes to 0.012 USD
        # The matched exposure is the long side's 99.5 WCSPR; +20% moves 19.9.
        Then LONG liquidity is 119.4 WCSPR
        And SHORT liquidity is 278.6 WCSPR

    Scenario: Tokens minted outside the market cannot be withdrawn
        When Bob goes long with 100 WCSPR
        And Admin mints 1000 LONG to Alice
        Then Alice cannot close 1000 LONG
        And LONG liquidity is 99.5 WCSPR

    Scenario: Deposits that would mint no tokens are refused
        When Alice goes long with 0.000000001 WCSPR
        And Bob goes short with 300 WCSPR
        And price changes to 0.03 USD
        # One LONG mote is now worth two WCSPR motes.
        Then LONG liquidity is 0.000000002 WCSPR
        And Bob cannot go LONG with 0.000000001 WCSPR
