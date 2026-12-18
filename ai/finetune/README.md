# UUCAMPUS AI 店长微调实验（仅技术验证）

## 结论

- 已跑通「官网 FAQ + 提示词已知事实 → JSONL → Qwen3.5-2B LoRA → 验证集 loss / 生成样例对比」全链路。
- **这只是实验，不可上线**：数据只有 93 条，微调后模型会把业务事实说错（见 `metrics.json` 里的 samples），线上仍用 Dify 提示词 + 知识库兜底。
- 本目录只保存脚本、小数据集与指标，不提交模型权重和 adapter。

## 公开数据集调研

| 数据集 | 规模 | 问题 |
| --- | --- | --- |
| ModelScope `QingshanAI/ecom-after-sale-synthetic` | 997 条电商售后合成对话（Apache 2.0） | 通用电商售后，不是校园业务，量太小 |
| ModelScope `DatatangBeijing/90000sets-Multi-domainCustomerServiceDialogueTextData` | 9 万组多领域客服对话 | 数据版权需商业授权，且非校园域 |
| JDDC 2.0（京东） | 约 24.6 万会话 / 300 万句 | 电商多轮多模态，领域不匹配 |
| CSDS / FOCUS | 中文客服摘要 | 任务不匹配（摘要不是问答） |
| DomainRAG 高校教务问答 | 评测集 | 偏高校教务检索评测，不能直接当店铺客服训练集 |

判断：没有 UUcampus 专属公开数据集。拿通用客服数据微调，学到的会是通用客服话术，业务事实仍要靠 RAG/提示词；通用数据最多用于「语气预训练」或做评测参考。

## 自建实验数据

`build_dataset.py` 从两个来源构造问答对（均为中文短句）：

1. 官网 FAQPage JSON-LD：76 条（来源：`uucampus-site` 的 FAQ/业务页）
2. 提示词已知事实：17 条（bookcycle / zhipin / shuba 官网暂无 FAQ，仅用 `ai/prompts/` 里已有事实，不编价格和库存）

合计 93 条，覆盖 10 个业务；按业务分层 85/15 切分：`train.jsonl` 79 条，`val.jsonl` 14 条。

## 训练配置与结果

- 基座：`Qwen/Qwen3.5-2B`（本地 `E:\LocalModels\Qwen3.5-2B-Base`）
- 方法：LoRA `r=8, alpha=16`，只挂 `language_model` 的 186 个 Linear 层，可训练参数 8,409,600（0.38%）
- 训练：3 epoch，lr `2e-4`，grad_accum 4，max_len 192，只在 assistant token 上算 loss
- 硬件：RTX 4060 Laptop 8GB；总耗时 181.2 秒
- 验证 loss：基座 `4.3154` → 最佳 `3.4822`（第 2 epoch），第 3 epoch 回升到 `3.6137`（开始过拟合）
- 生成样例（见 `metrics.json`）：微调后回答变短了，但出现事实编造（把洗衣机故障答成「断电/门卡住」，把 UU 优选答成「校内外卖与计费」）

## 局限

- 93 条数据只够验证管线，不足以做业务微调；正式做需要至少数千条真实/审核过的业务问答 + 独立评测集。
- 8GB 显存跑 9B 基座只能推理，普通 LoRA 放不下；2B 结果不代表 9B。
- 下一步正确顺序：先用 Dify 提示词 + RAG 上线收集真实对话 → 人工抽检标注 → 建评测集 → 再决定是否用 LoRA 调语气/格式。

## 复现

脚本里路径按本机 E 盘环境写死（`MODEL_DIR` / `DATA_DIR`），复现前先改这两处；需要已安装 `torch`、`transformers`、`peft`、`datasets`、`accelerate`。

```bash
python build_dataset.py
python train_lora.py
```

`train_lora.py` 已关闭 Hugging Face hub kernels（`use_kernels=False`），避免离线环境加载自定义 CUDA kernel 失败。