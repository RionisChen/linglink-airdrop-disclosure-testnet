# LingLink 注册空投名单公示

[English](README.md)

本仓库公开 LingLink 注册空投每个已发布版本的完整名单。任何人均可依据本仓库文件独立核验：链上 `RegistrationAirdrop` 合约当前生效的 Merkle `root`，与此处公开的名单完全一致。

## 适用网络

本仓库仅收录一条链的名单。所属网络以名单文件中的 `chainId` 字段为准：

| `chainId` | 网络 | 公共 RPC（示例） |
| --- | --- | --- |
| `56` | BNB Smart Chain 主网 | `https://bsc-dataseed.bnbchain.org` |
| `97` | BNB Smart Chain 测试网 | `https://data-seed-prebsc-1-s1.bnbchain.org:8545` |

测试网名单及代币仅用于测试，不具有任何价值。

## 目录结构

```text
<空投合约地址>/version-<版本号>.json   每个已发布版本一份完整名单
scripts/verify.js                     名单校验脚本（Node.js 18 及以上，无需安装依赖）
```

- 目录名为 `RegistrationAirdrop` 合约地址（小写）。更换合约时启用新目录，版本号重新从 `1` 开始。
- 文件名中的版本号为平台版本号，可能与链上 `rootVersion` 不同，两者均记录于文件内。
- 每个版本均为**完整快照**：新版本仅在上一版本基础上追加条目，已发布条目不会被删除或修改。

## 仓库规则

- 名单文件由平台导出后**原样上传**，不作任何修改或重新排版。
- 已发布文件**永久保留，不删除、不修改**；Git 提交记录即为变更留痕。
- `main` 分支受保护，禁止强制推送和删除。
- 平台保存公示地址时，会读取本仓库中的文件，并与链上已确认的名单逐项核对；内容不一致的文件不会被采用。

## 文件格式（`linglink-airdrop-manifest/v3`）

| 字段 | 含义 |
| --- | --- |
| `schema` | 格式标识，固定为 `linglink-airdrop-manifest/v3` |
| `chainId` / `contract` / `token` | 链 ID、空投合约地址、发放代币地址 |
| `versionNo` / `rootVersion` | 平台版本号 / 链上 `rootVersion` |
| `root` / `previousRoot` | 本版本与上一版本的 Merkle root；首个版本的 `previousRoot` 为全零 |
| `effectiveOpenAt` / `cohortIntervalSeconds` | 开放时间（Unix 秒）/ 批次解锁间隔（秒） |
| `entryCount` / `totalAmountWei` | 条目数 / 总金额（最小单位） |
| `publishedTxHash` / `publishedBlock` | 发布本版本 `setMerkleRoot` 的交易哈希与区块高度 |
| `entries[]` | 名单条目：`recipient`、`registrationNo`、`cohort`、`groupId`、`amountWei`、`unlockAt` |

条目依次按 `registrationNo`、小写 `recipient`、`groupId` 升序排列。文件不含 Merkle proof。

## 核验方法

需要 Node.js 18 或更高版本，无需安装依赖。

```bash
# 首个版本
node scripts/verify.js <合约地址>/version-1.json --rpc <RPC 地址>

# 后续版本：同时核对相对上一版本仅追加
node scripts/verify.js <合约地址>/version-2.json --previous <合约地址>/version-1.json --rpc <RPC 地址>
```

脚本执行以下检查：

1. 按 `groupId` 重算每条金额，按注册序号重算批次与解锁时间，确认同一钱包与任务不重复，并核对条目数与总金额；
2. 重算每片叶子及整棵树的 `root`，确认与文件中的 `root` 一致；
3. 提供 `--previous` 时，确认上一版本的全部条目均被保留，`previousRoot` 与上一版本 `root` 一致，且 `rootVersion` 连续；
4. 提供 `--rpc` 时，读取链上**当前**的 `merkleRoot()`、`previousRoot()`、`rootVersion()` 与 `unlockFor(cohort)` 进行比对。核验已被后续版本取代的历史文件时，请省略 `--rpc`。

仅当输出 `OK: ...` 且退出码为 `0` 时，核验通过。

叶子与树的计算方式与合约一致：

```text
leaf = keccak256(bytes.concat(keccak256(abi.encode(recipient, groupId, amountWei, unlockAt))))
pair = keccak256(min(a, b) || max(a, b))   // 每层按条目顺序两两配对，奇数个时最后一个节点直接上提
```
