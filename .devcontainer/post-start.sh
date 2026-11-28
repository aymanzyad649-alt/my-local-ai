#!/usr/bin/env bash
set -e

if ! curl -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
  nohup ollama serve >/tmp/ollama.log 2>&1 &
  for i in $(seq 1 30); do
    curl -fsS http://127.0.0.1:11434/api/version >/dev/null 2>&1 && break
    sleep 1
  done
fi

if ! curl -fsS http://127.0.0.1:5180/api/health >/dev/null 2>&1; then
  nohup npm start >/tmp/my-local-ai.log 2>&1 &
fi
