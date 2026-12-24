# Hivesmind: Under the Table

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

[![CI](https://github.com/bunnyyxtan/hivesmind/actions/workflows/ci.yml/badge.svg)](https://github.com/bunnyyxtan/hivesmind/actions/workflows/ci.yml)
![Solidity](https://img.shields.io/badge/Solidity-0.8.27-363636?logo=solidity)
![FHEVM](https://img.shields.io/badge/Zama-FHEVM%20v0.11-F4C542)
![Network](https://img.shields.io/badge/Network-Ethereum%20Sepolia-3C3C3D)
![License](https://img.shields.io/badge/License-BSD--3--Clause--Clear-blue)

**Under the Table** is a confidential multi-party trust and betrayal game protocol built on **Zama FHEVM** (Ethereum
Sepolia). Three seats allocate encrypted chips across five rounds with a handshake bonus that pays only when both
partners give, and a verifiable 7-handle KMS threshold reveal.

- **Live Web Client:** https://hivesmind.xyz
- **Sepolia Contract (`UnderTheTable`):**
  [`0x220FA10F3CcC87D954DB4AEF9175869d843b8B78`](https://sepolia.etherscan.io/address/0x220FA10F3CcC87D954DB4AEF9175869d843b8B78)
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
- **Scoring:** a kept chip is 1 point and a received chip is 1 point. On top, each pair scores a **handshake**:
  `min(what A sent B, what B sent A)` times `2, 2, 3, 3, 4` over the five rounds, paid to both. Giving only pays if the
  other side gives too, and neither can see the other's move.
- **Autonomous FHE Counterparties (Solo Mode):** `createSoloGame` draws two encrypted bot personalities
  (`FHE.rem(FHE.randEuint8(), 3)`):
  - **Loyalist (`0`):** Opens with the other bot, then gives 7 or 8 to whoever sent it more and 1 to the other. Never
    keeps everything.
  - **Kingmaker (`1`):** Gives 4 or 5 to whoever has the lower score and 3 to the other. Keeps all ten in Round 5.
  - **Mirror (`2`):** Opens by courting the human, then returns what it received plus two. Keeps all ten in Round 5.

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
│   ├── UnderTheTable.ts               # 24 FHEVM mock unit & integration tests
│   └── UnderTheTableSepolia.ts        # Sepolia deployment smoke test
├── frontend/                          # React + Vite + wagmi + @zama-fhe/sdk web client
├── SECURITY.md                        # Threat model & cryptographic invariants
└── CONTRIBUTING.md                    # Development & verification standards
```

---

## Deployments & Gas

Deployed on Ethereum Sepolia:
[`0x220FA10F3CcC87D954DB4AEF9175869d843b8B78`](https://sepolia.etherscan.io/address/0x220FA10F3CcC87D954DB4AEF9175869d843b8B78)

| Operation              | Transaction                                                                                                                   |     Gas Used |
| :--------------------- | :---------------------------------------------------------------------------------------------------------------------------- | -----------: |
| Deploy `UnderTheTable` | [`0x28a6cd36...82e493e7`](https://sepolia.etherscan.io/tx/0x28a6cd36c02ad9a452a6cdecde654f698c4df330715ffac9c929750e82e493e7) | `24,127,412` |

- Per-move gas for a full game can be measured with [`scripts/playSepolia.ts`](scripts/playSepolia.ts).
- **Session key:** Fast Mode tops up `0.025` Sepolia ETH to a browser key so Solo moves sign automatically, with a
  one-click withdrawal of the remainder.

---

## Development & Verification

### Smart Contracts & Tests

```bash
npm ci
npm run compile
npm test          # 24 FHEVM mock unit & integration tests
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
- License: [BSD-3-Clause-Clear](LICENSE). The project started from Zama's FHEVM Hardhat template, so Zama's notice stays
  alongside the HivesMind copyright.
