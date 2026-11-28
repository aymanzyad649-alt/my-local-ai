"""
تدريب LoRA (QLoRA) على أسلوبك — لموديل صغير يناسب كارت 6GB.

الاستخدام:
  1) ثبّت Python 3.10+ من python.org (علّم على "Add to PATH")
  2) pip install -r requirements.txt
  3) npm run export-dataset            (من فولدر المشروع)
  4) python finetune/train_qlora.py
  5) ادمج الأوزان وحوّلها لـ GGUF وشغّلها في Ollama (الخطوات في README)

ملاحظة: على RTX 3000 (6GB) التدريب بطيء — من ساعة لـ 6 ساعات لموديل 1.5B.
"""

import argparse
import os

import torch
from datasets import load_dataset
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import (
    AutoModelForCausalLM,
    AutoTokenizer,
    BitsAndBytesConfig,
    TrainingArguments,
)
from trl import SFTTrainer


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="Qwen/Qwen2.5-1.5B-Instruct")
    ap.add_argument("--data", default="dataset/train.jsonl")
    ap.add_argument("--out", default="out/lora")
    ap.add_argument("--epochs", type=float, default=3)
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--max-seq", type=int, default=1024)
    ap.add_argument("--rank", type=int, default=16)
    args = ap.parse_args()

    if not os.path.exists(args.data):
        raise SystemExit(f"مفيش ملف بيانات: {args.data} — شغّل npm run export-dataset الأول")

    print("GPU:", torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU فقط (بطيء جدًا)")
    if not torch.cuda.is_available():
        raise SystemExit("محتاج CUDA. ثبّت PyTorch بـ CUDA من pytorch.org")

    bnb = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_compute_dtype=torch.bfloat16,
        bnb_4bit_use_double_quant=True,
    )

    tokenizer = AutoTokenizer.from_pretrained(args.model, trust_remote_code=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(
        args.model,
        quantization_config=bnb,
        device_map="auto",
        trust_remote_code=True,
    )
    model = prepare_model_for_kbit_training(model)
    model = get_peft_model(
        model,
        LoraConfig(
            r=args.rank,
            lora_alpha=args.rank * 2,
            lora_dropout=0.05,
            bias="none",
            task_type="CAUSAL_LM",
            target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        ),
    )
    model.print_trainable_parameters()

    ds = load_dataset("json", data_files=args.data, split="train")

    def to_text(example):
        return {
            "text": tokenizer.apply_chat_template(
                example["messages"], tokenize=False, add_generation_prompt=False
            )
        }

    ds = ds.map(to_text, remove_columns=ds.column_names)

    train_args = TrainingArguments(
        output_dir=args.out,
        num_train_epochs=args.epochs,
        per_device_train_batch_size=1,
        gradient_accumulation_steps=8,
        gradient_checkpointing=True,
        learning_rate=args.lr,
        lr_scheduler_type="cosine",
        warmup_ratio=0.03,
        logging_steps=5,
        save_strategy="epoch",
        optim="paged_adamw_8bit",
        bf16=True,
        max_grad_norm=0.3,
        report_to="none",
    )

    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=ds,
        args=train_args,
        dataset_text_field="text",
        max_seq_length=args.max_seq,
        packing=False,
    )
    trainer.train()
    trainer.save_model(args.out)
    tokenizer.save_pretrained(args.out)
    print("\n✅ الأوزان اتحفظت في:", args.out)
    print("الخطوة الجاية: ادمج LoRA وحوّل لـ GGUF — شوف finetune/README.md")


if __name__ == "__main__":
    main()
