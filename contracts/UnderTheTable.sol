// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8, euint16, euint64, ebool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title UnderTheTable
/// @notice 3 seats, 5 rounds. Every round each seat starts with 10 chips and secretly submits TWO encrypted
///         numbers: toLeft and toRight (clamped homomorphically so toLeft + toRight <= 10).
///         Kept chips and received chips score 1 point each. On top of that, a "handshake" pays both partners:
///         min(what I sent you, what you sent me) x the round bonus (2, 2, 3, 3, 4).
///         So giving only pays if the other side gives too, and nobody can see the other side.
///         Each seat can decrypt only its own running total and what it received from each neighbour last round.
///         Solo mode: seat 0 is you, seats 1 and 2 are on-chain bots with encrypted random personalities
///         (Loyalist, Kingmaker, Mirror) that react to inflows and scores in pure FHE.
///         After round 5, 7 packed handles become publicly decryptable and are verified on-chain
///         via FHE.checkSignatures.
contract UnderTheTable is ZamaEthereumConfig {
    uint8 public constant SEATS = 3;
    uint8 public constant ROUNDS = 5;
    uint8 public constant CHIPS = 10;
    uint8 public constant DEFAULT_GIVE = 5; // used for a seat that missed the round deadline (5 left, 5 right, 0 kept)

    uint8 public constant PERSONA_LOYALIST = 0;
    uint8 public constant PERSONA_KINGMAKER = 1;
    uint8 public constant PERSONA_MIRROR = 2;

    // Reveal order (7 handles):
    //   [0..2] total[seat]         (euint16)
    //   [3..5] historyPacked[seat] (euint64: 5 bytes, byte r = (toLeft & 0x0f) | ((toRight & 0x0f) << 4))
    //   [6]    botPersonasPacked   (euint8:  persona1 | (persona2 << 4))
    uint8 public constant REVEAL_COUNT = 7;

    enum Phase {
        None,
        Lobby,
        Playing,
        Revealing,
        Done,
        Cancelled
    }

    struct Game {
        address[3] players;
        address creator;
        bool solo; // seats 1 and 2 are bots
        uint8 joined;
        Phase phase;
        uint8 round; // 0..4 currently being played
        uint8 submittedMask; // bit i = seat i has a move for this round
        uint32 roundSeconds;
        uint64 deadline;
    }

    struct Result {
        uint16[3] totals;
        uint8[15] toLeft; // round-major: toLeft[round * 3 + seat]
        uint8[15] toRight; // round-major: toRight[round * 3 + seat]
        uint8[2] botPersonas; // [personaSeat1, personaSeat2] (0=Loyalist, 1=Kingmaker, 2=Mirror)
        uint8 winnersMask; // bit i = seat i is a winner (ties share)
    }

    uint256 public nextGameId = 1;

    mapping(uint256 => Game) internal _games;
    mapping(uint256 => Result) internal _results;

    mapping(uint256 => euint8[3]) internal _pendingLeft;
    mapping(uint256 => euint8[3]) internal _pendingRight;
    mapping(uint256 => euint16[3]) internal _total;
    mapping(uint256 => euint8[3]) internal _lastFromLeft;
    mapping(uint256 => euint8[3]) internal _lastFromRight;
    mapping(uint256 => euint64[3]) internal _historyPacked;

    mapping(uint256 => euint8[2]) internal _botPersona;
    mapping(uint256 => euint8) internal _botPersonasPacked;

    event GameCreated(uint256 indexed id, address indexed creator, bool solo, uint32 roundSeconds);
    event Joined(uint256 indexed id, address indexed player, uint8 seat);
    event Started(uint256 indexed id);
    event MoveSubmitted(uint256 indexed id, uint8 round, uint8 seat);
    event RoundResolved(uint256 indexed id, uint8 round, uint8 submittedMask);
    event RevealReady(uint256 indexed id);
    event Finished(uint256 indexed id, uint16[3] totals, uint8 winnersMask);
    event Cancelled(uint256 indexed id);

    error WrongPhase();
    error NotPlayer();
    error AlreadySubmitted();
    error TooEarly();
    error NotCreator();
    error AlreadyJoined();
    error BadRoundSeconds();

    // ===================================================================== lobby

    /// @param roundSeconds time allowed per round (30 s .. 7 days)
    function createGame(uint32 roundSeconds) external returns (uint256 id) {
        id = _create(msg.sender, roundSeconds, false);
        _games[id].players[0] = msg.sender;
        _games[id].joined = 1;
        _botPersonasPacked[id] = FHE.asEuint8(0);
        FHE.allowThis(_botPersonasPacked[id]);
        emit Joined(id, msg.sender, 0);
    }

    /// @notice Solo table: you are seat 0, seats 1 and 2 are on-chain bots. Starts immediately.
    function createSoloGame(uint32 roundSeconds) external returns (uint256 id) {
        id = _create(msg.sender, roundSeconds, true);
        Game storage g = _games[id];
        g.players[0] = msg.sender;
        g.joined = 1;

        euint8 p1 = FHE.rem(FHE.randEuint8(), 3);
        euint8 p2 = FHE.rem(FHE.randEuint8(), 3);
        _botPersona[id][0] = p1;
        _botPersona[id][1] = p2;
        _botPersonasPacked[id] = FHE.add(p1, FHE.mul(p2, uint8(16)));
        FHE.allowThis(_botPersona[id][0]);
        FHE.allowThis(_botPersona[id][1]);
        FHE.allowThis(_botPersonasPacked[id]);

        emit Joined(id, msg.sender, 0);
        _start(id);
    }

    function _create(address creator, uint32 roundSeconds, bool solo) internal returns (uint256 id) {
        if (roundSeconds < 30 || roundSeconds > 7 days) revert BadRoundSeconds();
        id = nextGameId++;
        Game storage g = _games[id];
        g.creator = creator;
        g.solo = solo;
        g.phase = Phase.Lobby;
        g.roundSeconds = roundSeconds;
        emit GameCreated(id, creator, solo, roundSeconds);
    }

    function joinGame(uint256 id) external {
        Game storage g = _games[id];
        if (g.phase != Phase.Lobby) revert WrongPhase();
        for (uint8 i = 0; i < g.joined; i++) {
            if (g.players[i] == msg.sender) revert AlreadyJoined();
        }
        uint8 seat = g.joined;
        g.players[seat] = msg.sender;
        g.joined = seat + 1;
        emit Joined(id, msg.sender, seat);
        if (g.joined == SEATS) _start(id);
    }

    function cancelGame(uint256 id) external {
        Game storage g = _games[id];
        if (g.phase != Phase.Lobby) revert WrongPhase();
        if (msg.sender != g.creator) revert NotCreator();
        g.phase = Phase.Cancelled;
        emit Cancelled(id);
    }

    function _start(uint256 id) internal {
        Game storage g = _games[id];
        g.phase = Phase.Playing;
        g.deadline = uint64(block.timestamp) + g.roundSeconds;

        euint16 zero16 = FHE.asEuint16(0);
        euint8 zero8 = FHE.asEuint8(0);
        for (uint8 i = 0; i < SEATS; i++) {
            _total[id][i] = zero16;
            _lastFromLeft[id][i] = zero8;
            _lastFromRight[id][i] = zero8;
            FHE.allowThis(_total[id][i]);
            FHE.allowThis(_lastFromLeft[id][i]);
            FHE.allowThis(_lastFromRight[id][i]);
            if (g.players[i] != address(0)) {
                FHE.allow(_total[id][i], g.players[i]);
                FHE.allow(_lastFromLeft[id][i], g.players[i]);
                FHE.allow(_lastFromRight[id][i], g.players[i]);
            }
        }
        emit Started(id);
    }

    // ===================================================================== play

    /// @notice Submit your encrypted (toLeft, toRight) split for the current round.
    ///         Clamped homomorphically so toLeft + toRight <= 10. Kept = 10 - toLeft - toRight.
    function submitMove(uint256 id, externalEuint8 encLeft, externalEuint8 encRight, bytes calldata proof) external {
        Game storage g = _games[id];
        if (g.phase != Phase.Playing) revert WrongPhase();
        uint8 seat = _seatOf(g, msg.sender);
        if (seat == SEATS) revert NotPlayer();
        uint8 bit = uint8(1) << seat;
        if (g.submittedMask & bit != 0) revert AlreadySubmitted();

        euint8 rawL = FHE.fromExternal(encLeft, proof);
        euint8 rawR = FHE.fromExternal(encRight, proof);
        euint8 validL = FHE.min(rawL, uint8(CHIPS));
        euint8 rem = FHE.sub(uint8(CHIPS), validL);
        euint8 validR = FHE.min(rawR, rem);

        _pendingLeft[id][seat] = validL;
        _pendingRight[id][seat] = validR;
        FHE.allowThis(validL);
        FHE.allowThis(validR);

        g.submittedMask |= bit;
        emit MoveSubmitted(id, g.round, seat);

        if (g.solo) {
            _botMove(id, 1, g.round);
            _botMove(id, 2, g.round);
            g.submittedMask = 0x07;
            _resolveRound(id);
        } else if (g.submittedMask == 0x07) {
            _resolveRound(id);
        }
    }

    /// @notice Anyone can advance a stalled round once its deadline has passed.
    ///         Missing seats default to (5 left, 5 right, 0 kept).
    function forceResolve(uint256 id) external {
        Game storage g = _games[id];
        if (g.phase != Phase.Playing) revert WrongPhase();
        if (block.timestamp < g.deadline) revert TooEarly();
        for (uint8 i = 0; i < SEATS; i++) {
            if (g.submittedMask & (uint8(1) << i) == 0) {
                euint8 def = FHE.asEuint8(DEFAULT_GIVE);
                _pendingLeft[id][i] = def;
                _pendingRight[id][i] = def;
                FHE.allowThis(def);
            }
        }
        _resolveRound(id);
    }

    /// @dev Points per matched chip, paid to both partners.
    function _handshake(uint8 r) internal pure returns (uint16) {
        if (r < 2) return 2;
        return r < 4 ? 3 : 4;
    }

    /// @dev Gives `big` to the left neighbour and `small` to the right one when `toLeft`, else the reverse.
    function _split(ebool toLeft, euint8 big, uint8 small) internal returns (euint8 toL, euint8 toR) {
        euint8 s = FHE.asEuint8(small);
        toL = FHE.select(toLeft, big, s);
        toR = FHE.select(toLeft, s, big);
    }

    /// @dev Backs whoever gave it more last round. A tie stays with the other bot. Never cashes out.
    function _loyalistMove(uint256 id, uint8 seat, uint8 r, euint8 noise) internal returns (euint8, euint8) {
        bool partnerIsLeft = (seat + 1) % SEATS != 0; // the other bot, not the human in seat 0
        ebool toLeft = FHE.asEbool(partnerIsLeft);
        if (r > 0) {
            euint8 fromL = _lastFromLeft[id][seat];
            euint8 fromR = _lastFromRight[id][seat];
            toLeft = partnerIsLeft ? FHE.ge(fromL, fromR) : FHE.gt(fromL, fromR);
        }
        return _split(toLeft, FHE.add(noise, 7), 1);
    }

    /// @dev Backs whoever is behind. Keeps everything in the last round.
    function _kingmakerMove(uint256 id, uint8 seat, uint8 r, euint8 noise) internal returns (euint8, euint8) {
        if (r == ROUNDS - 1) {
            euint8 zero = FHE.asEuint8(0);
            return (zero, zero);
        }
        bool partnerIsLeft = (seat + 1) % SEATS != 0;
        ebool toLeft = FHE.asEbool(partnerIsLeft);
        if (r > 0) {
            euint16 scoreL = _total[id][(seat + 1) % SEATS];
            euint16 scoreR = _total[id][(seat + 2) % SEATS];
            toLeft = partnerIsLeft ? FHE.le(scoreL, scoreR) : FHE.lt(scoreL, scoreR);
        }
        return _split(toLeft, FHE.add(noise, 4), 3);
    }

    /// @dev Opens by courting the human, then returns what it was given plus two. Keeps all in the last round.
    function _mirrorMove(uint256 id, uint8 seat, uint8 r, euint8 noise) internal returns (euint8, euint8) {
        if (r == 0) {
            return _split(FHE.asEbool((seat + 1) % SEATS == 0), FHE.add(noise, 4), 2);
        }
        if (r == ROUNDS - 1) {
            euint8 zero = FHE.asEuint8(0);
            return (zero, zero);
        }
        euint8 toL = FHE.add(FHE.min(FHE.add(_lastFromLeft[id][seat], 2), 4), noise);
        euint8 toR = FHE.min(FHE.add(_lastFromRight[id][seat], 2), 4);
        return (toL, toR);
    }

    /// @dev Evaluates all three personalities and selects under encryption, so gas reveals nothing.
    ///      Every branch gives at most 10 chips in total, so `kept` cannot underflow.
    function _botMove(uint256 id, uint8 seat, uint8 r) internal {
        euint8 persona = _botPersona[id][seat - 1];
        euint8 noise = FHE.randEuint8(2); // 0 or 1

        (euint8 loyL, euint8 loyR) = _loyalistMove(id, seat, r, noise);
        (euint8 kinL, euint8 kinR) = _kingmakerMove(id, seat, r, noise);
        (euint8 mirL, euint8 mirR) = _mirrorMove(id, seat, r, noise);

        ebool isLoyalist = FHE.eq(persona, PERSONA_LOYALIST);
        ebool isKingmaker = FHE.eq(persona, PERSONA_KINGMAKER);

        euint8 botL = FHE.select(isLoyalist, loyL, FHE.select(isKingmaker, kinL, mirL));
        euint8 botR = FHE.select(isLoyalist, loyR, FHE.select(isKingmaker, kinR, mirR));

        _pendingLeft[id][seat] = botL;
        _pendingRight[id][seat] = botR;
        FHE.allowThis(botL);
        FHE.allowThis(botR);
    }

    function _resolveRound(uint256 id) internal {
        Game storage g = _games[id];
        uint8 r = g.round;

        // bonus[j] belongs to the pair (j, j+1): what both give each other, times the round multiplier
        euint16[3] memory bonus;
        for (uint8 j = 0; j < SEATS; j++) {
            euint8 matched = FHE.min(_pendingLeft[id][j], _pendingRight[id][(j + 1) % SEATS]);
            bonus[j] = FHE.mul(FHE.asEuint16(matched), _handshake(r));
        }

        for (uint8 j = 0; j < SEATS; j++) {
            uint8 leftSeat = (j + 1) % SEATS;
            uint8 rightSeat = (j + 2) % SEATS;

            // Left neighbour (j+1) gives to its right -> j
            euint8 fromL = _pendingRight[id][leftSeat];
            // Right neighbour (j+2) gives to its left -> j
            euint8 fromR = _pendingLeft[id][rightSeat];

            euint8 givenByJ = FHE.add(_pendingLeft[id][j], _pendingRight[id][j]);
            euint8 kept = FHE.sub(uint8(CHIPS), givenByJ);

            euint16 chips = FHE.asEuint16(FHE.add(kept, FHE.add(fromL, fromR)));
            euint16 gain = FHE.add(chips, FHE.add(bonus[j], bonus[rightSeat]));

            _total[id][j] = FHE.add(_total[id][j], gain);
            _lastFromLeft[id][j] = fromL;
            _lastFromRight[id][j] = fromR;

            FHE.allowThis(_total[id][j]);
            FHE.allowThis(_lastFromLeft[id][j]);
            FHE.allowThis(_lastFromRight[id][j]);
            if (g.players[j] != address(0)) {
                FHE.allow(_total[id][j], g.players[j]);
                FHE.allow(_lastFromLeft[id][j], g.players[j]);
                FHE.allow(_lastFromRight[id][j], g.players[j]);
            }

            // Pack (toLeft, toRight) for seat j in round r into byte r of _historyPacked[id][j]
            euint8 packedRound = FHE.or(_pendingLeft[id][j], FHE.shl(_pendingRight[id][j], 4));
            euint64 shifted = FHE.shl(FHE.asEuint64(packedRound), r * 8);
            _historyPacked[id][j] = (r == 0) ? shifted : FHE.or(_historyPacked[id][j], shifted);
            FHE.allowThis(_historyPacked[id][j]);
        }

        uint8 mask = g.submittedMask;
        emit RoundResolved(id, r, mask);
        g.submittedMask = 0;

        if (r + 1 < ROUNDS) {
            g.round = r + 1;
            g.deadline = uint64(block.timestamp) + g.roundSeconds;
        } else {
            g.phase = Phase.Revealing;
            for (uint8 j = 0; j < SEATS; j++) {
                FHE.makePubliclyDecryptable(_total[id][j]);
                FHE.makePubliclyDecryptable(_historyPacked[id][j]);
            }
            FHE.makePubliclyDecryptable(_botPersonasPacked[id]);
            emit RevealReady(id);
        }
    }

    // ===================================================================== reveal

    /// @notice Returns the 7 publicly-decryptable handles in exact finalize() order.
    function revealHandles(uint256 id) public view returns (bytes32[7] memory h) {
        for (uint8 i = 0; i < SEATS; i++) {
            h[i] = FHE.toBytes32(_total[id][i]);
            h[3 + i] = FHE.toBytes32(_historyPacked[id][i]);
        }
        h[6] = FHE.toBytes32(_botPersonasPacked[id]);
    }

    /// @notice Verifies the KMS decryption proof for the 7 handles and records the final result.
    function finalize(uint256 id, bytes calldata abiEncodedClear, bytes calldata decryptionProof) external {
        Game storage g = _games[id];
        if (g.phase != Phase.Revealing) revert WrongPhase();

        bytes32[7] memory h = revealHandles(id);
        bytes32[] memory list = new bytes32[](REVEAL_COUNT);
        for (uint8 i = 0; i < REVEAL_COUNT; i++) list[i] = h[i];
        FHE.checkSignatures(list, abiEncodedClear, decryptionProof);

        uint256[7] memory clear = abi.decode(abiEncodedClear, (uint256[7]));
        Result storage res = _results[id];

        uint16 best = 0;
        for (uint8 i = 0; i < SEATS; i++) {
            uint16 t = uint16(clear[i]);
            res.totals[i] = t;
            if (t > best) best = t;

            uint64 hist = uint64(clear[3 + i]);
            for (uint8 r = 0; r < ROUNDS; r++) {
                uint8 b = uint8((hist >> (r * 8)) & 0xff);
                res.toLeft[r * SEATS + i] = b & 0x0f;
                res.toRight[r * SEATS + i] = (b >> 4) & 0x0f;
            }
        }

        uint8 personasByte = uint8(clear[6]);
        res.botPersonas[0] = personasByte & 0x0f;
        res.botPersonas[1] = (personasByte >> 4) & 0x0f;

        uint8 mask = 0;
        for (uint8 i = 0; i < SEATS; i++) {
            if (res.totals[i] == best) mask |= uint8(1) << i;
        }
        res.winnersMask = mask;

        g.phase = Phase.Done;
        emit Finished(id, res.totals, mask);
    }

    // ===================================================================== views

    function getGame(uint256 id) external view returns (Game memory) {
        return _games[id];
    }

    function getResult(uint256 id) external view returns (Result memory) {
        return _results[id];
    }

    /// @notice Returns caller's own encrypted handles: (runningTotal, lastFromLeft, lastFromRight).
    function myHandles(uint256 id) external view returns (bytes32 total, bytes32 lastFromLeft, bytes32 lastFromRight) {
        uint8 seat = _seatOf(_games[id], msg.sender);
        if (seat == SEATS) revert NotPlayer();
        return (
            FHE.toBytes32(_total[id][seat]),
            FHE.toBytes32(_lastFromLeft[id][seat]),
            FHE.toBytes32(_lastFromRight[id][seat])
        );
    }

    function _seatOf(Game storage g, address who) internal view returns (uint8) {
        for (uint8 i = 0; i < SEATS; i++) {
            if (g.players[i] == who) return i;
        }
        return SEATS;
    }
}
