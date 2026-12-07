Feature: Flipping a position to the other side

    Scenario: Flipping a whole long position into short
        When Alice goes long with 300 WCSPR
        And Alice flips the whole LONG position
        # Close fee 1.4925, open fee 1.4850375: the same as closing and reopening.
        Then Alice has 0 LONG
        And Alice has 295.5224625 SHORT
        And Alice has 700 WCSPR
        And FeeCollector has 4.4775375 WCSPR
        And MarketContract has 295.5224625 WCSPR
        And LONG liquidity is 0 WCSPR
        And SHORT liquidity is 295.5224625 WCSPR

    Scenario: Flipping part of a long position into an existing short side
        When Alice goes long with 300 WCSPR
        And Bob goes short with 100 WCSPR
        And Alice flips 100 LONG to the other side
        Then Alice has 198.5 LONG
        And Alice has 99.0025 SHORT
        And FeeCollector has 2.9975 WCSPR
        And MarketContract has 397.0025 WCSPR
        And the market is solvent

    Scenario: Flipping short into long
        When Bob goes short with 200 WCSPR
        And Bob flips 99.5 SHORT to the other side
        Then Bob has 99.5 SHORT
        And Bob has 98.5074875 LONG
        And Bob has 800 WCSPR

    Scenario: After flipping a whole side, price moves do not touch the rest
        When Alice goes long with 300 WCSPR
        And Bob goes short with 300 WCSPR
        And Alice flips the whole LONG position
        And price changes to 0.02 USD
        Then SHORT liquidity is 594.0224625 WCSPR
        When Alice closes all SHORT
        And Bob closes all SHORT
        Then MarketContract has 0 WCSPR

    Scenario: Flipping into the minority side changes the matched exposure
        When Alice goes long with 100 WCSPR
        And Bob goes short with 300 WCSPR
        And Bob flips 100 SHORT to the other side
        Then LONG liquidity is 198.5025 WCSPR
        And SHORT liquidity is 198.5 WCSPR
        When price changes to 0.012 USD
        Then LONG liquidity is 238.2025 WCSPR
        And SHORT liquidity is 158.8 WCSPR

    Scenario: Slippage protection
        When Alice goes long with 300 WCSPR
        Then Alice cannot flip 100 LONG expecting at least 99.1 WCSPR
        When Alice flips 100 LONG expecting at least 99 WCSPR
        Then Alice has 99.0025 SHORT

    Scenario: Invalid flips are refused
        When Alice goes long with 300 WCSPR
        And Bob goes long with 300 WCSPR
        Then Alice cannot flip 0 LONG to the other side
        And Alice cannot flip 400 LONG to the other side
        And Alice cannot flip 1 SHORT to the other side
        And Alice has 298.5 LONG

    Scenario: Flipping worthless tokens is refused
        When Alice goes long with 300 WCSPR
        And Bob goes short with 300 WCSPR
        And price changes to 0.03 USD
        # Shorts keep one mote, so 1 SHORT is worth less than a mote.
        Then Bob cannot flip 1 SHORT to the other side
        And Bob has 298.5 SHORT

    Scenario: Flipping is refused while the market is paused
        When Alice goes long with 300 WCSPR
        Given Admin paused the market
        Then Alice cannot flip 100 LONG to the other side

    Scenario: Nobody can close or open a position for someone else
        When Alice goes long with 300 WCSPR
        Then Bob tries to close Alice's 100 LONG and fails
        And Bob tries to open LONG with Alice's 100 WCSPR and fails
        And Alice has 298.5 LONG
        And Alice has 700 WCSPR
        # Sending LONG to the WCSPR contract still closes the position.
        When Alice transfers 100 LONG to WCSPRContract
        Then Alice has 198.5 LONG
        And Alice has 799.5 WCSPR
