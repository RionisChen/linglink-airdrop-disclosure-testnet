# LingLink 注册空投名单公示（测试网）

[English](README.md)

本仓库公开 LingLink 注册空投在 **BSC 测试网（chainId 97）** 上每个已发布版本的完整名单，供任何人独立核验：链上生效的 Merkle `root` 与这里公开的名单完全一致。

> 这是测试网仓库，名单和代币仅用于联调，没有实际价值。主网名单另设仓库公示。

## 目录结构

```text
<空投合约地址>/version-<版本号>.json   每个已发布版本一份完整名单
scripts/verify.js                     名单校验脚本（Node.js 18+，无依赖）
```

- 目录名是 `RegistrationAirdrop` 合约地址（小写）。如果更换合约，新合约使用新目录，版本号重新从 1 开始。
- 文件名中的版本号是平台后台的版本号，与链上 `rootVersion` 不一定相同，两者都写在文件里。
- 每个版本都是**完整快照**：新版本只在上一版本基础上追加条目，已有条目不会被删除或修改。

| 合约 | 说明 |
| --- | --- |
| `0x74bb20e8b9cacd477d343ea4f67959de4dc75d14` | 当前测试网 `RegistrationAirdrop` |

## 仓库规则

- 文件由平台后台导出后**原样上传**，不做任何修改或重新排版。
- 已发布的文件**永久保留，不删除、不修改**；Git 提交记录即为留痕。
- 平台在保存公示地址时，会读取本仓库中的文件，并与链上已确认的名单逐项核对，不一致的文件无法被平台采用。

## 文件格式（`linglink-airdrop-manifest/v3`）

| 字段 | 含义 |
| --- | --- |
| `schema` | 固定为 `linglink-airdrop-manifest/v3` |
| `chainId` / `contract` / `token` | 链 ID、空投合约地址、发放代币地址 |
| `versionNo` / `rootVersion` | 后台版本号 / 链上 `rootVersion` |
| `root` / `previousRoot` | 本版本与上一版本的 Merkle root |
| `effectiveOpenAt` / `cohortIntervalSeconds` | 开放时间（Unix 秒）/ 批次解锁间隔（秒） |
| `entryCount` / `totalAmountWei` | 条目数 / 总金额（最小单位） |
| `publishedTxHash` / `publishedBlock` | 发布 `setMerkleRoot` 的交易哈希与区块 |
| `entries[]` | 名单条目：`recipient`、`registrationNo`、`cohort`、`groupId`、`amountWei`、`unlockAt` |

条目按 `registrationNo`、小写 `recipient`、`groupId` 排序，文件中不含 proof。

## 如何核验

需要 Node.js 18 或更高版本，不用安装任何依赖。

```bash
# 首个版本
node scripts/verify.js <合约地址>/version-1.json --rpc https://data-seed-prebsc-1-s1.bnbchain.org:8545

# 后续版本：同时核对相对上一版本只追加
node scripts/verify.js <合约地址>/version-2.json --previous <合约地址>/version-1.json --rpc https://data-seed-prebsc-1-s1.bnbchain.org:8545
```

脚本会：

1. 按 `groupId` 重算每条金额，按注册序号重算批次和解锁时间，检查钱包与任务没有重复，核对条目数与总金额；
2. 重算每片叶子和整棵树的 `root`，确认等于文件中的 `root`；
3. 提供 `--previous` 时，确认上一版本的全部条目都被保留，且 `previousRoot`、版本号前后衔接；
4. 提供 `--rpc` 时，读取链上**当前**的 `merkleRoot()`、`previousRoot()`、`rootVersion()` 和 `unlockFor(cohort)` 进行比对。历史版本已被新版本替换时请省略 `--rpc`。

输出 `OK: ...` 且退出码为 `0` 才算通过。

叶子算法与合约一致：

```text
leaf = keccak256(bytes.concat(keccak256(abi.encode(recipient, groupId, amountWei, unlockAt))))
pair = keccak256(min(a, b) || max(a, b))   // 每一层按条目顺序两两配对，奇数个时最后一个直接上提
```
