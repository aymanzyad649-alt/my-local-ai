#!/usr/bin/env bash
set -e

npm install --no-fund --no-audit

if ! command -v ollama >/dev/null 2>&1; then
  curl -fsSL https://ollama.com/install.sh | sh
fi

nohup ollama serve >/tmp/ollama.log 2>&1 &

for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:11434/api/version >/dev/null; then
    break
  fi
  sleep 1
done

ollama pull qwen2.5:3b
ollama pull bge-m3
mkdir -p docs data/uploads
npm run index
