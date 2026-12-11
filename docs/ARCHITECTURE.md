# Protocol Architecture

## 1. Table State Machine

`UnderTheTable` manages each table (`uint256 id`) as an explicit finite state machine:

```mermaid
stateDiagram-v2
    [*] --> Lobby: createGame()
    [*] --> Playing: createSoloGame()
    Lobby --> Playing: joinGame() [3rd seat]
    Lobby --> Cancelled: cancelGame() [creator only]
    Playing --> Playing: _resolveRound() [round < 4]
    Playing --> Revealing: _resolveRound() [round == 4]
    Revealing --> Done: finalize() [KMS proof verified]
```

- **`Lobby`:** Accepts up to 3 unique player addresses; transitions to `Playing` automatically upon the 3rd
  `joinGame()`.
- **`Playing`:** Accepts one encrypted `(encLeft, encRight)` move per seat per round. In Solo mode (`solo == true`),
  seat 0's `submitMove` triggers encrypted `_botMove` for seats 1 and 2 and resolves the round atomically. In
  multiplayer, `forceResolve` allows advancing a round after `block.timestamp >= deadline` using default `(5, 5)`
  allocations for missing seats.
- **`Revealing`:** Marks the 7 packed reveal handles publicly decryptable via `FHE.makePubliclyDecryptable`.
- **`Done`:** Verifies KMS signatures via `FHE.checkSignatures`, unpacks scores, 5-round history, and bot personalities
  into `Result`, and computes `winnersMask` (supporting ties).

---

## 2. Ring Indexing & Homomorphic Clamping

Seats `j ∈ {0, 1, 2}` form a directed ring:

- Left neighbour of seat `j`: `leftSeat = (j + 1) % 3`
- Right neighbour of seat `j`: `rightSeat = (j + 2) % 3`

Accordingly, seat `j` receives:

- `fromLeft = _pendingRight[id][(j + 1) % 3]`
- `fromRight = _pendingLeft[id][(j + 2) % 3]`

Every submission is clamped branchlessly in FHE:

```solidity
euint8 validL = FHE.min(rawL, uint8(10));
euint8 rem    = FHE.sub(uint8(10), validL);
euint8 validR = FHE.min(rawR, rem);
euint8 kept   = FHE.sub(uint8(10), FHE.add(validL, validR));
```

Round score update for seat `j`:

$$\text{gain}_j = \text{kept}_j + \text{fromLeft}_j + \text{fromRight}_j + h(r) \times (m_{j,\text{left}} + m_{j,\text{right}})$$

where $m$ is the matched amount of a pair, $\min(\text{what each side sent the other})$, and $h = (2, 2, 3, 3, 4)$ by
round.

The same rules live in `shared/engine.ts`, which drives practice mode. The parity tests check it against the contract
for all nine bot pairings.

---

## 3. FHE Access Control List (ACL) Matrix

| State Handle                                     | Type      | `FHE.allowThis` | Private `FHE.allow` | Public Decryptable                       |
| :----------------------------------------------- | :-------- | :-------------- | :------------------ | :--------------------------------------- |
| `_pendingLeft[id][j]` / `_pendingRight[id][j]`   | `euint8`  | Yes             | Never               | Never (packed into `_historyPacked`)     |
| `_total[id][j]`                                  | `euint16` | Yes             | `players[j]` only   | After Round 5 (`Revealing`)              |
| `_lastFromLeft[id][j]` / `_lastFromRight[id][j]` | `euint8`  | Yes             | `players[j]` only   | Never                                    |
| `_historyPacked[id][j]`                          | `euint64` | Yes             | Never               | After Round 5 (`Revealing`)              |
| `_botPersona[id][0..1]`                          | `euint8`  | Yes             | Never               | Never (packed into `_botPersonasPacked`) |
| `_botPersonasPacked[id]`                         | `euint8`  | Yes             | Never               | After Round 5 (`Revealing`)              |

---

## 4. 7-Handle Packed Reveal Layout

`revealHandles(id)` returns `bytes32[7]` in exact `FHE.checkSignatures` order:

| Index  | Handle                     | Type      | Encoding                                                                      |
| :----- | :------------------------- | :-------- | :---------------------------------------------------------------------------- |
| `0..2` | `_total[id][0..2]`         | `euint16` | Final score for seats 0, 1, 2 (`uint16`)                                      |
| `3..5` | `_historyPacked[id][0..2]` | `euint64` | 5 bytes (`r = 0..4`): byte `r` = `(toLeft & 0x0f) \| ((toRight & 0x0f) << 4)` |
| `6`    | `_botPersonasPacked[id]`   | `euint8`  | `personaSeat1 \| (personaSeat2 << 4)`                                         |

Packing 15 `(toLeft, toRight)` pairs and 2 bot personalities into 7 handles reduces KMS verification calldata and keeps
`finalize` execution at ~`855k` gas on Sepolia.

---

## 5. Client Architecture

- **Web Worker FHE Encryption:** `@zama-fhe/sdk` (`@zama-fhe/sdk/web`) offloads TFHE keygen and ZK proof generation to a
  dedicated Web Worker, requiring `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` headers (configured in `frontend/public/_headers`).
- **Fast Mode Session Signer:** For Solo tables, `frontend/src/lib/sessionWallet.ts` generates an ephemeral secp256k1
  keypair in `localStorage`, funds it once from the user's primary wallet (~`0.025 ETH`), signs all 5 encrypted moves
  and `finalize` automatically, and provides one-click sweep back to the primary wallet.
