# LingLink Registration Airdrop Disclosure

[简体中文](README.zh-CN.md)

This repository publishes the full roster of every published LingLink registration airdrop version. Anyone can use these files to independently verify that the Merkle `root` currently active in the on-chain `RegistrationAirdrop` contract matches the roster published here.

## Network

This repository holds rosters for a single chain. The network is identified by the `chainId` field in each roster file:

| `chainId` | Network | Public RPC (example) |
| --- | --- | --- |
| `56` | BNB Smart Chain Mainnet | `https://bsc-dataseed.bnbchain.org` |
| `97` | BNB Smart Chain Testnet | `https://data-seed-prebsc-1-s1.bnbchain.org:8545` |

Testnet rosters and tokens are for testing only and have no value.

## Layout

```text
<airdrop-contract-address>/version-<versionNo>.json   one full roster per published version
scripts/verify.js                                      roster verifier (Node.js 18 or newer, no dependencies)
```

- Each folder is a lowercase `RegistrationAirdrop` contract address. A replacement contract gets a new folder, and its version numbers restart at `1`.
- The number in the file name is the platform version number, which may differ from the on-chain `rootVersion`; both are recorded in the file.
- Every version is a **full snapshot**: a new version only appends entries to the previous one; published entries are never removed or modified.

## Rules

- Roster files are exported by the platform and uploaded **unedited**, without reformatting.
- Published files are **kept permanently and never deleted or modified**; the Git history is the audit trail.
- The `main` branch is protected against force pushes and deletion.
- When a disclosure link is saved, the platform reads the file from this repository and compares it entry by entry with the roster confirmed on chain. A file that does not match is not accepted.

## Format (`linglink-airdrop-manifest/v3`)

| Field | Meaning |
| --- | --- |
| `schema` | Format identifier, always `linglink-airdrop-manifest/v3` |
| `chainId` / `contract` / `token` | Chain ID, airdrop contract address, distributed token address |
| `versionNo` / `rootVersion` | Platform version number / on-chain `rootVersion` |
| `root` / `previousRoot` | Merkle roots of this and the previous version; all zeros for the first version |
| `effectiveOpenAt` / `cohortIntervalSeconds` | Opening time (Unix seconds) / cohort unlock interval (seconds) |
| `entryCount` / `totalAmountWei` | Number of entries / total amount in smallest units |
| `publishedTxHash` / `publishedBlock` | Transaction hash and block number of the `setMerkleRoot` publication |
| `entries[]` | Entries: `recipient`, `registrationNo`, `cohort`, `groupId`, `amountWei`, `unlockAt` |

Entries are sorted ascending by `registrationNo`, lowercase `recipient`, then `groupId`. Files contain no Merkle proofs.

## Verification

Requires Node.js 18 or newer; no dependencies need to be installed.

```bash
# First version
node scripts/verify.js <contract>/version-1.json --rpc <rpc-url>

# Later versions: also check that the previous version is only appended to
node scripts/verify.js <contract>/version-2.json --previous <contract>/version-1.json --rpc <rpc-url>
```

The script performs the following checks:

1. Recomputes each amount from `groupId` and each cohort and unlock time from the registration number, rejects duplicate wallet/task pairs, and checks the entry count and total amount;
2. Recomputes every leaf and the tree `root`, and checks that it equals the `root` in the file;
3. With `--previous`, checks that every prior entry is preserved, that `previousRoot` equals the previous `root`, and that `rootVersion` is consecutive;
4. With `--rpc`, compares the chain's **current** `merkleRoot()`, `previousRoot()`, `rootVersion()` and `unlockFor(cohort)`. Omit `--rpc` when verifying a historical file that a later version has superseded.

Verification passes only when the script prints `OK: ...` and exits with code `0`.

Leaves and the tree are computed exactly as in the contract:

```text
leaf = keccak256(bytes.concat(keccak256(abi.encode(recipient, groupId, amountWei, unlockAt))))
pair = keccak256(min(a, b) || max(a, b))   // pair nodes in entry order at each level; an odd last node is promoted unchanged
```
