# Contributing

## Prerequisites

- **Node.js** `>= 20` and **npm** `>= 7`
- **Foundry** (used by CI alongside Hardhat)

## Development Workflow

1. Install dependencies and compile contracts:
   ```bash
   npm ci
   npm run compile
   ```
2. Run the full test suite and coverage:
   ```bash
   npm test
   npm run coverage
   ```
3. Run all static analysis and formatting checks before opening a pull request:
   ```bash
   npm run prettier:check
   npm run lint
   npm run build:ts
   ```
4. For frontend changes:
   ```bash
   cd frontend
   npm ci
   npm run build
   ```

## Commit Convention

Commits follow [Conventional Commits](https://www.conventionalcommits.org/) (e.g., `feat(contracts): ...`,
`fix(frontend): ...`, `test(contracts): ...`, `docs: ...`).
