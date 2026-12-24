# LingLink Registration Airdrop Disclosure (Testnet)

[简体中文](README.zh-CN.md)

This repository publishes the full roster of every published LingLink registration airdrop version on **BSC Testnet (chainId 97)**, so anyone can independently verify that the Merkle `root` active on chain matches the roster published here.

> This is a testnet repository. Rosters and tokens are for integration testing only and have no value. Mainnet rosters are published in a separate repository.

## Layout

```text
<airdrop-contract-address>/version-<versionNo>.json   one full roster per published version
scripts/verify.js                                      roster verifier (Node.js 18+, no dependencies)
```

- Each folder is a lowercase `RegistrationAirdrop` contract address. A replacement contract gets a new folder and its version numbers restart at 1.
- The number in the file name is the platform console version number, which may differ from the on-chain `rootVersion`; both are recorded in the file.
- Every version is a **full snapshot**: a new version only appends entries to the previous one; existing entries are never removed or changed.

| Contract | Note |
| --- | --- |
| `0x74bb20e8b9cacd477d343ea4f67959de4dc75d14` | Current testnet `RegistrationAirdrop` |

## Rules

- Files are exported by the platform console and uploaded **unedited**, without reformatting.
- Published files are **kept forever and never deleted or modified**; the Git history is the audit trail.
- When a disclosure link is saved, the platform reads the file from this repository and compares it entry by entry with the roster confirmed on chain. A file that does not match cannot be used.

## Format (`linglink-airdrop-manifest/v3`)

| Field | Meaning |
| --- | --- |
| `schema` | Always `linglink-airdrop-manifest/v3` |
| `chainId` / `contract` / `token` | Chain ID, airdrop contract, distributed token |
| `versionNo` / `rootVersion` | Console version number / on-chain `rootVersion` |
| `root` / `previousRoot` | Merkle roots of this and the previous version |
| `effectiveOpenAt` / `cohortIntervalSeconds` | Opening time (Unix seconds) / cohort unlock interval (seconds) |
| `entryCount` / `totalAmountWei` | Number of entries / total amount in smallest units |
| `publishedTxHash` / `publishedBlock` | Transaction and block of the `setMerkleRoot` publication |
| `entries[]` | Entries: `recipient`, `registrationNo`, `cohort`, `groupId`, `amountWei`, `unlockAt` |

Entries are ordered by `registrationNo`, lowercase `recipient`, then `groupId`. Files contain no proofs.

## Verify

Requires Node.js 18 or newer; nothing to install.

```bash
# First version
node scripts/verify.js <contract>/version-1.json --rpc https://data-seed-prebsc-1-s1.bnbchain.org:8545

# Later versions: also check that the previous version is only appended to
node scripts/verify.js <contract>/version-2.json --previous <contract>/version-1.json --rpc https://data-seed-prebsc-1-s1.bnbchain.org:8545
```

The script:

1. Recomputes each amount from `groupId` and each cohort and unlock time from the registration number, rejects duplicate wallet/task pairs, and checks the entry count and total amount;
2. Recomputes every leaf and the tree `root` and checks it equals the file's `root`;
3. With `--previous`, checks that all prior entries are preserved and that `previousRoot` and version numbers are consecutive;
4. With `--rpc`, compares the chain's **current** `merkleRoot()`, `previousRoot()`, `rootVersion()` and `unlockFor(cohort)`. Omit `--rpc` for versions that have already been replaced.

It passes only when it prints `OK: ...` and exits with code `0`.

The leaf algorithm matches the contract:

```text
leaf = keccak256(bytes.concat(keccak256(abi.encode(recipient, groupId, amountWei, unlockAt))))
pair = keccak256(min(a, b) || max(a, b))   // pair nodes in entry order at each level; an odd last node is promoted
```
