#!/usr/bin/env bash
# マスコット用AIを、このPCの中からだけ使える設定で動かす。止めるとき: systemctl --user stop techgare-mascot-ai
set -euo pipefail
systemd-run --user --unit=techgare-mascot-ai --collect \
  /usr/bin/llama-server -m "$HOME/models/gemma-4-12b/gemma-4-12B-it-QAT-Q4_0.gguf" \
  --host 127.0.0.1 --port 8091 -ngl 999 -c 16384 --parallel 1 --jinja
