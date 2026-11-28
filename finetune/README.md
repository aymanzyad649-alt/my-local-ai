# المرحلة 2: تدريب الموديل على أسلوبك (LoRA)

المرحلة 1 (المعرفة + الذاكرة + الشخصية) شغالة من غير تدريب. التدريب هنا **اختياري** وبيخلّي الموديل يتكلم بأسلوبك ويجاوب على طريقة شغلك.

## المتطلبات

- كارت 6GB (RTX 3000 عندك) → أقصى حجم مناسب: **0.5B – 1.5B**
- Python 3.10 أو أحدث
- مساحة فاضية ~15GB
- بياناتك: محادثات كتير مع الموديل (100+ محادثة مثالية)

```powershell
# من فولدر المشروع
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install torch --index-url https://download.pytorch.org/whl/cu124
pip install -r finetune\requirements.txt
```

## الخطوات

```powershell
# 1) صدّر بياناتك (كلّم الموديل الأول كتير)
npm run export-dataset

# 2) درّب (ابدأ بساعة تقريبًا)
cd finetune
python train_qlora.py --model Qwen/Qwen2.5-1.5B-Instruct --epochs 3

# 3) ادمج الأوزان
python merge_lora.py --base Qwen/Qwen2.5-1.5B-Instruct --out out/merged
```

## 4) حوّله لصيغة Ollama

```powershell
git clone https://github.com/ggerganov/llama.cpp
cd llama.cpp
pip install -r requirements.txt
python convert_hf_to_gguf.py ..\finetune\out\merged --outfile my-style.gguf --outtype q4_K_M
```

بعدها اعمل ملف `Modelfile`:

```
FROM ./my-style.gguf
PARAMETER temperature 0.4
PARAMETER num_ctx 4096
SYSTEM """أنت مساعدي، بتتكلم بأسلوبي بالعربي المصري..."""
```

وسجّله في Ollama:

```powershell
ollama create my-style -f Modelfile
```

وأخيرًا من إعدادات التطبيق اختار الموديل `my-style` وخلاص. 🎉

## نصائح مهمة

- **متدرّبش على الأقل من 100 عيّنة** — الموديل هيحفظ مش هيتعلم.
- ابدأ بـ `--max-seq 512` لو الذاكرة بتقع، وبعدها زوّد.
- لو الـ loss واقف عند رقم ثابت، قلّل الـ `--lr` لـ 1e-4.
- خلي بالك: LoRA بيكتسب **الأسلوب** أكتر من الحقائق. الحقائق مكانها الـ RAG (مرحلة 1).
