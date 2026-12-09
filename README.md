# Under the Table

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

[![CI](https://github.com/bunnyyxtan/under-the-table/actions/workflows/ci.yml/badge.svg)](https://github.com/bunnyyxtan/under-the-table/actions/workflows/ci.yml)
![Solidity](https://img.shields.io/badge/Solidity-0.8.27-363636?logo=solidity)
![FHEVM](https://img.shields.io/badge/Zama-FHEVM%20v0.11-F4C542)
![Network](https://img.shields.io/badge/Network-Ethereum%20Sepolia-3C3C3D)
![License](https://img.shields.io/badge/License-BSD--3--Clause--Clear-blue)

**Under the Table** is a confidential multi-party trust and betrayal game protocol built on **Zama FHEVM** (Ethereum
Sepolia). Three seats allocate encrypted chips across five rounds with asymmetric payoff multipliers (`1×` kept, `2×`
received in Rounds 1–4, `3×` in Round 5) and a verifiable 7-handle KMS threshold reveal.

- **Live Web Client:** https://under-the-table.bunnyyxtan.workers.dev
- **Sepolia Contract (`UnderTheTable`):**
  [`0x2541aF53E5cC44f59Ea264604BEEc7B0b6eD181F`](https://sepolia.etherscan.io/address/0x2541aF53E5cC44f59Ea264604BEEc7B0b6eD181F)
- **Architecture Specification:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

---

## Overview & Cryptographic Motivation

In classical public-state blockchains, all transaction calldata and contract storage are globally readable. Any
multi-party allocation game with hidden alliances collapses immediately into deterministic tit-for-tat play because
participants can observe and front-run counterparty allocations on-chain.

**Under the Table** eliminates this information leakage using Fully Homomorphic Encryption (FHE):

1. **Client-Side Encryption:** Every player move `(toLeft, toRight)` is encrypted in-browser via `@zama-fhe/sdk`
   (`euint8` ciphertexts + ZK proof of knowledge) before submission.
2. **Branchless Homomorphic Evaluation:** The smart contract clamps inputs (`toLeft + toRight <= 10`), updates running
   `euint16` scores, and evaluates autonomous bot strategies using `FHE.min`, `FHE.gt`, `FHE.eq`, and `FHE.select`
   without decrypting intermediate state.
3. **Asymmetric Private Visibility (`myHandles`):** Each seat's ACL grants private decryption solely for its own
   cumulative score (`euint16`) and bilateral inflows from the previous round (`lastFromLeft`, `lastFromRight`).
4. **Packed Threshold Reveal:** At the end of Round 5, only **7 packed ciphertexts** become publicly decryptable and are
   verified on-chain via `FHE.checkSignatures`.

---

## Protocol Mechanics

- **Table Topology:** 3 seats arranged in a directed ring (`left = (j + 1) % 3`, `right = (j + 2) % 3`), played over 5
  rounds.
- **Allocation & Clamping:** Each seat starts every round with `10` chips and submits encrypted `(toLeft, toRight)`
  values. The contract enforces `validL = min(rawL, 10)` and `validR = min(rawR, 10 - validL)`, deriving
  `kept = 10 - validL - validR`.
- **Payoff Multipliers:**
  - Kept chips score **`1×`** for the sender.
  - Received chips score **`2×`** for the receiver in Rounds 1–4, and **`3×`** in Round 5.
- **Autonomous FHE Counterparties (Solo Mode):** `createSoloGame` draws two encrypted bot personalities
  (`FHE.rem(FHE.randEuint8(), 3)`):
  - **Generous (`0`):** Shares broadly with both neighbours and tips extra toward whoever sent more last round.
  - **Grudger (`1`):** Reciprocates neighbours who sent `> 0` chips last round, and zeroes out anyone who sent `0`.
  - **Snake (`2`):** Cooperates warmly in Rounds 1–4 to cultivate trust, then keeps all 10 chips `(0, 0)` in Round 5's
    `3×` finale.

---

## Repository Architecture

```text
under-the-table/
├── contracts/
│   ├── UnderTheTable.sol              # Core FHEVM state machine & 7-handle packed reveal
│   └── test/UnderTheTableHarness.sol  # Deterministic persona harness for unit testing
├── docs/
│   └── ARCHITECTURE.md                # State machine, ACL matrix, bit-packing & client spec
├── deploy/
│   └── deploy.ts                      # Hardhat-deploy script for UnderTheTable
├── scripts/
│   └── playSepolia.ts                 # End-to-end Sepolia Fast-Mode runner & gas profiler
├── test/
│   ├── UnderTheTable.ts               # 18 FHEVM mock unit & integration tests
│   └── UnderTheTableSepolia.ts        # Sepolia deployment smoke test
├── frontend/                          # React + Vite + wagmi + @zama-fhe/sdk web client
├── SECURITY.md                        # Threat model & cryptographic invariants
└── CONTRIBUTING.md                    # Development & verification standards
```

---

## Deployments & Gas Benchmarks

Verified on Ethereum Sepolia via [`scripts/playSepolia.ts`](scripts/playSepolia.ts) against
[`0x2541aF53E5cC44f59Ea264604BEEc7B0b6eD181F`](https://sepolia.etherscan.io/address/0x2541aF53E5cC44f59Ea264604BEEc7B0b6eD181F):

| Operation                     | Transaction Hash                                                                                                               |     Gas Used |
| :---------------------------- | :----------------------------------------------------------------------------------------------------------------------------- | -----------: |
| Deploy `UnderTheTable`        | [`0xe9ab73b7...ca405af`](https://sepolia.etherscan.io/tx/0xe9ab73b74292fcf7ac90a9eab5c25578e8df0cf3b9ebe13ee50097e4eca405af)   | `21,841,708` |
| `createSoloGame(#1)`          | [`0xba1d4c83...61317a6e`](https://sepolia.etherscan.io/tx/0xba1d4c8338919c562d3ebafdca2498fe905fafd5cfd33f7ccae248ac61317a6e)  |  `2,695,144` |
| `submitMove` R1 `(5,3)`       | [`0x670e0e44...724706288`](https://sepolia.etherscan.io/tx/0x670e0e4472b218b917c2581915c12c70e338e8d2081728b2a5fc440724706288) |  `4,224,916` |
| `submitMove` R2 `(7,1)`       | [`0xeec64d09...d25ac163`](https://sepolia.etherscan.io/tx/0xeec64d09c595e052ce17e2c7a9c5cc5537e3dc7c90b7464d4b27f2f8d25ac163)  |  `3,962,120` |
| `submitMove` R3 `(6,2)`       | [`0x0cd712ab...639d31d`](https://sepolia.etherscan.io/tx/0x0cd712abd99460a27d22f64a53210939fc0bd8dae1340097195cf057f639d31d)   |  `3,962,140` |
| `submitMove` R4 `(4,4)`       | [`0x06f245d8...96877b1`](https://sepolia.etherscan.io/tx/0x06f245d8d893f9ed16ea98316512e178cb6c68ef1a73ce064c04ed7bc96877b1)   |  `3,962,140` |
| `submitMove` R5 `(0,0)`       | [`0xc9d929e1...81e7e57`](https://sepolia.etherscan.io/tx/0xc9d929e19647b302fd03d126d912cc62d05bde1d888edd0dd5208183181e7e57)   |  `4,668,509` |
| `finalize` (7 packed handles) | [`0x2d247a6d...c120572`](https://sepolia.etherscan.io/tx/0x2d247a6d256b26ff757f4423e2f40f8a3c23a8621c38b408d8fc04327c120572)   |    `855,037` |

- **Session Gas Budget:** ~`0.025 Sepolia ETH` covers a full 5-round Solo table and `finalize` (supported natively in
  Fast Mode via an ephemeral browser session key with one-click ETH sweep back to the user's primary wallet).

---

## Development & Verification

### Smart Contracts & Tests

```bash
npm ci
npm run compile
npm test          # 18 FHEVM mock unit & integration tests
npm run lint      # Solhint, ESLint, and Prettier checks
npm run coverage  # Solidity coverage report
```

### Web Client

```bash
cd frontend
npm ci
npm run build     # TypeScript check + Vite production bundle (with COOP/COEP headers)
```

---

## Security & Contributing

- Security model, ACL invariants, and vulnerability reporting: [SECURITY.md](SECURITY.md)
- Contribution workflow and code quality standards: [CONTRIBUTING.md](CONTRIBUTING.md)
- License: [BSD-3-Clause-Clear](LICENSE)
