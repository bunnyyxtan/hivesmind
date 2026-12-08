# Security Model

## Cryptographic & Protocol Invariants

`UnderTheTable` enforces the following invariants across all game phases:

1. **No Plaintext Branching on Ciphertexts:** All clamping (`FHE.min`), bot personality selection (`FHE.eq`,
   `FHE.select`), and reciprocity comparisons (`FHE.gt`) execute homomorphically on encrypted types (`euint8`,
   `euint16`, `ebool`). No execution path reverts or branches on decrypted values.
2. **Strict Per-Seat ACL Isolation:** `FHE.allow` is granted exclusively to `g.players[j]` for `_total[id][j]`,
   `_lastFromLeft[id][j]`, and `_lastFromRight[id][j]`. No player can user-decrypt another seat's balance, inflows, or
   secret bot personalities prior to `Phase.Revealing`.
3. **KMS Proof Verification:** `finalize()` reconstructs the deterministic 7-handle list from `revealHandles(id)` and
   verifies the threshold KMS signature via `FHE.checkSignatures(list, abiEncodedClear, decryptionProof)` before writing
   `Result` or transitioning to `Phase.Done`.
4. **Overflow Safety:** Cumulative scores use `euint16` / `uint16` (max possible theoretical score per game is `270`,
   well within `65,535`).
5. **Liveness / Anti-Stall Protection:** Multiplayer rounds expose `forceResolve(id)` after
   `block.timestamp >= g.deadline`, substituting deterministic `(5, 5)` allocations for absent seats so no single player
   can permanently freeze a table.

## Reporting a Vulnerability

If you discover a security issue in the smart contracts or client integration, please open a private security advisory
on GitHub or contact the maintainers directly before public disclosure.
