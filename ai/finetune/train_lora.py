#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""UUcampus AI 店长 LoRA 微调验证脚本（Qwen3.5-2B / RTX 4060 8GB）。

实验目的：验证「官网 FAQ → JSONL → LoRA 微调 → 前后对比评测」链路可跑通。
数据只有 65 条训练 / 11 条验证，结果仅用于技术验证，不代表生产级模型。
"""
import json
import math
import os
import re
import time

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForImageTextToText, AutoTokenizer

MODEL_DIR = r"E:\LocalModels\Qwen3.5-2B-Base"
DATA_DIR = r"E:\AI-Training\uucampus"
ADAPTER_DIR = r"E:\AI-Training\uucampus\adapter"
MAX_LEN = 192
EPOCHS = 3
LR = 2e-4
GRAD_ACCUM = 4
SEED = 42

torch.manual_seed(SEED)


def load_rows(path):
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def build_examples(rows, tok):
    examples = []
    for row in rows:
        msgs = row["messages"]
        prompt_text = tok.apply_chat_template(msgs[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
        full_text = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False, enable_thinking=False)
        prompt_ids = tok(prompt_text, add_special_tokens=False)["input_ids"]
        input_ids = tok(full_text, add_special_tokens=False)["input_ids"]
        if input_ids[: len(prompt_ids)] != prompt_ids:
            raise RuntimeError("prompt is not prefix of full conversation")
        input_ids = input_ids[:MAX_LEN]
        prompt_len = min(len(prompt_ids), MAX_LEN)
        labels = [-100] * prompt_len + input_ids[prompt_len:]
        examples.append({"input_ids": input_ids, "labels": labels, "attention_mask": [1] * len(input_ids), "business": row["business"]})
    return examples


def collate(batch, pad_id):
    max_len = max(len(x["input_ids"]) for x in batch)
    input_ids, labels, attention_mask = [], [], []
    for x in batch:
        pad_n = max_len - len(x["input_ids"])
        input_ids.append(x["input_ids"] + [pad_id] * pad_n)
        labels.append(x["labels"] + [-100] * pad_n)
        attention_mask.append(x["attention_mask"] + [0] * pad_n)
    return {
        "input_ids": torch.tensor(input_ids, dtype=torch.long, device="cuda"),
        "labels": torch.tensor(labels, dtype=torch.long, device="cuda"),
        "attention_mask": torch.tensor(attention_mask, dtype=torch.long, device="cuda"),
    }


@torch.no_grad()
def eval_loss(model, examples, pad_id):
    model.eval()
    total_loss = 0.0
    total_batches = 0
    for ex in examples:
        batch = collate([ex], pad_id)
        out = model(**batch)
        total_loss += float(out.loss.detach().cpu())
        total_batches += 1
    model.train()
    return total_loss / max(total_batches, 1)


@torch.no_grad()
def generate_answer(model, tok, messages, max_new_tokens=96):
    model.eval()
    prompt_text = tok.apply_chat_template(messages[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    enc = tok(prompt_text, return_tensors="pt", add_special_tokens=False)
    enc = {k: v.to("cuda") for k, v in enc.items()}
    old_cache = model.config.use_cache
    model.config.use_cache = True
    try:
        ids = model.generate(
            **enc,
            max_new_tokens=max_new_tokens,
            do_sample=False,
            eos_token_id=[tok.eos_token_id, 248044],
            pad_token_id=tok.eos_token_id,
        )
    finally:
        model.config.use_cache = old_cache
    text = tok.decode(ids[0][enc["input_ids"].shape[1]:], skip_special_tokens=True).strip()
    text = re.sub(r"^<think>.*?</think>\s*", "", text, flags=re.S)
    return text


def main():
    t0 = time.time()
    free, total = torch.cuda.mem_get_info()
    print(f"GPU free {free/2**30:.2f}GB / {total/2**30:.2f}GB", flush=True)
    tok = AutoTokenizer.from_pretrained(MODEL_DIR, trust_remote_code=True)
    if tok.pad_token_id is None:
        tok.pad_token = tok.eos_token
    pad_id = tok.pad_token_id
    train_rows = load_rows(os.path.join(DATA_DIR, "train.jsonl"))
    val_rows = load_rows(os.path.join(DATA_DIR, "val.jsonl"))
    train_ex = build_examples(train_rows, tok)
    val_ex = build_examples(val_rows, tok)
    print(f"train={len(train_ex)} val={len(val_ex)}", flush=True)

    print("loading base model...", flush=True)
    model = AutoModelForImageTextToText.from_pretrained(
        MODEL_DIR,
        dtype=torch.bfloat16,
        low_cpu_mem_usage=True,
        device_map=None,
        use_kernels=False,
    )
    if hasattr(model, "set_use_kernels"):
        model.set_use_kernels(False)
    model.to("cuda")
    model.config.use_cache = False
    if hasattr(model, "enable_input_require_grads"):
        model.enable_input_require_grads()
        model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    free, total = torch.cuda.mem_get_info()
    print(f"after load GPU free {free/2**30:.2f}GB", flush=True)

    target_modules = [
        n for n, m in model.named_modules()
        if isinstance(m, torch.nn.Linear) and "language_model" in n and not n.endswith("lm_head")
    ]
    print("lora target modules:", len(target_modules), target_modules[:3], target_modules[-3:], flush=True)
    lora_config = LoraConfig(
        r=8,
        lora_alpha=16,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=target_modules or "all-linear",
    )
    model = get_peft_model(model, lora_config)
    model.print_trainable_parameters()
    trainable_params = sum(p.numel() for p in model.parameters() if p.requires_grad)

    # 基线（LoRA 初始 B=0，等价于基座）
    base_loss = eval_loss(model, val_ex, pad_id)
    print(f"base val_loss={base_loss:.4f}", flush=True)

    sample_rows = val_rows[:2]
    before = [{"q": r["messages"][1]["content"], "base": generate_answer(model, tok, r["messages"])} for r in sample_rows]
    print("base generation done", flush=True)

    optimizer = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=LR, weight_decay=0.01)
    steps_per_epoch = math.ceil(len(train_ex) / GRAD_ACCUM)
    total_steps = steps_per_epoch * EPOCHS
    warmup = max(1, total_steps // 10)

    def lr_lambda(step):
        if step < warmup:
            return step / warmup
        progress = (step - warmup) / max(1, total_steps - warmup)
        return 0.1 + 0.9 * 0.5 * (1 + math.cos(math.pi * progress))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)
    model.train()
    best_loss = float("inf")
    history = []
    global_step = 0
    for epoch in range(EPOCHS):
        order = torch.randperm(len(train_ex)).tolist()
        optimizer.zero_grad()
        running = 0.0
        for i, idx in enumerate(order):
            batch = collate([train_ex[idx]], pad_id)
            with torch.autocast("cuda", dtype=torch.bfloat16):
                out = model(**batch)
                loss = out.loss / GRAD_ACCUM
            loss.backward()
            running += float(out.loss.detach().cpu())
            if (i + 1) % GRAD_ACCUM == 0 or i == len(order) - 1:
                torch.nn.utils.clip_grad_norm_([p for p in model.parameters() if p.requires_grad], 1.0)
                optimizer.step()
                scheduler.step()
                optimizer.zero_grad()
                global_step += 1
        val_loss = eval_loss(model, val_ex, pad_id)
        train_loss = running / len(order)
        history.append({"epoch": epoch + 1, "train_loss": round(train_loss, 4), "val_loss": round(val_loss, 4)})
        print(f"epoch {epoch+1}/{EPOCHS} train_loss={train_loss:.4f} val_loss={val_loss:.4f} elapsed={time.time()-t0:.0f}s", flush=True)
        if val_loss < best_loss:
            best_loss = val_loss
            os.makedirs(ADAPTER_DIR, exist_ok=True)
            model.save_pretrained(ADAPTER_DIR)
            print("saved best adapter", flush=True)

    # 加载最佳 adapter 做前后对比
    model.load_adapter(ADAPTER_DIR, adapter_name="best")
    model.set_adapter("best")
    tuned_loss = eval_loss(model, val_ex, pad_id)
    after = [{"q": r["messages"][1]["content"], "tuned": generate_answer(model, tok, r["messages"])} for r in sample_rows]

    metrics = {
        "model": "Qwen/Qwen3.5-2B",
        "method": "LoRA r=8 alpha=16 language_model linear layers, 3 epochs, lr=2e-4, assistant-only loss",
        "train_samples": len(train_ex),
        "val_samples": len(val_ex),
        "trainable_params": trainable_params,
        "total_params": sum(p.numel() for p in model.parameters()),
        "base_val_loss": round(base_loss, 4),
        "tuned_val_loss": round(tuned_loss, 4),
        "best_val_loss": round(best_loss, 4),
        "history": history,
        "elapsed_sec": round(time.time() - t0, 1),
        "gpu": torch.cuda.get_device_name(0),
        "samples": [{"q": b["q"], "base": b["base"], "tuned": a["tuned"]} for b, a in zip(before, after)],
    }
    with open(os.path.join(DATA_DIR, "metrics.json"), "w", encoding="utf-8") as f:
        json.dump(metrics, f, ensure_ascii=False, indent=2)
    print("METRICS", json.dumps(metrics, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()