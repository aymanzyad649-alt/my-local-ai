"""دمج أوزان LoRA مع الموديل الأساسي لإنتاج موديل كامل."""
import argparse

import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="Qwen/Qwen2.5-1.5B-Instruct")
    ap.add_argument("--lora", default="out/lora")
    ap.add_argument("--out", default="out/merged")
    args = ap.parse_args()

    print("بنحمّل الموديل الأساسي…")
    base = AutoModelForCausalLM.from_pretrained(
        args.base, torch_dtype=torch.float16, device_map="cpu", trust_remote_code=True
    )
    tok = AutoTokenizer.from_pretrained(args.base, trust_remote_code=True)
    print("بندمج LoRA…")
    merged = PeftModel.from_pretrained(base, args.lora).merge_and_unload()
    merged.save_pretrained(args.out)
    tok.save_pretrained(args.out)
    print("✅ الموديل المدموج:", args.out)


if __name__ == "__main__":
    main()
