// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {UnderTheTable} from "../UnderTheTable.sol";

/// @title UnderTheTableHarness
/// @notice Test-only harness exposing deterministic bot persona assignment for unit tests.
contract UnderTheTableHarness is UnderTheTable {
    function setBotPersonasForTest(uint256 id, uint8 persona1, uint8 persona2) external {
        euint8 p1 = FHE.asEuint8(persona1);
        euint8 p2 = FHE.asEuint8(persona2);
        _botPersona[id][0] = p1;
        _botPersona[id][1] = p2;
        _botPersonasPacked[id] = FHE.add(p1, FHE.mul(p2, uint8(16)));
        FHE.allowThis(_botPersona[id][0]);
        FHE.allowThis(_botPersona[id][1]);
        FHE.allowThis(_botPersonasPacked[id]);
    }
}
