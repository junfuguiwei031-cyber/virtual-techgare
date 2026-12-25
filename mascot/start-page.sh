#!/usr/bin/env bash
# 試し用ページを、このPCの中からだけ使える設定（TRIAL=1、招待なし）で動かす。止めるとき: systemctl --user stop techgare-mascot-page
set -euo pipefail
systemd-run --user --unit=techgare-mascot-page --collect --setenv=TRIAL=1 --setenv=PYTHONDONTWRITEBYTECODE=1 \
  /usr/bin/python3 "$HOME/techgare-mascot/server.py"
