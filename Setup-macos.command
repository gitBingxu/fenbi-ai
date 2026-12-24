#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

ROOT="$PWD"
SOURCE="$ROOT/Study-macos.swift"
BIN="$ROOT/Study-macos"

if ! command -v swiftc >/dev/null 2>&1; then
  echo "未找到 swiftc。请先安装 Xcode Command Line Tools：" >&2
  echo "  xcode-select --install" >&2
  echo "安装完成后重新双击本脚本。" >&2
  exit 1
fi

ARCH="$(uname -m)"
case "$ARCH" in
  arm64|x86_64) ;;
  *)
    echo "不支持的 CPU 架构：${ARCH}" >&2
    exit 1
    ;;
esac

TARGET="${ARCH}-apple-macos12.0"
echo "正在编译 macOS 本机助手（${TARGET}）…"
swiftc -O -swift-version 5 -target "$TARGET" -o "$BIN" "$SOURCE"
chmod +x "$BIN"

if command -v codesign >/dev/null 2>&1; then
  codesign --force --sign - "$BIN" >/dev/null 2>&1 || true
fi

json_escape() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  printf '%s' "$value"
}

ESCAPED_BIN="$(json_escape "$BIN")"
MANIFEST="{
  \"name\": \"com.fenbi.study.lite\",
  \"description\": \"Fenbi Study\",
  \"path\": \"$ESCAPED_BIN\",
  \"type\": \"stdio\",
  \"allowed_origins\": [\"chrome-extension://ckhjnnlonaknkiopjfdpjegiihojlbcp/\"]
}
"

# Keep a copy in the project directory, matching Setup.cmd on Windows.
printf '%s\n' "$MANIFEST" > "$ROOT/host.json"

REGISTERED=0
register_host() {
  local label="$1"
  local app_name="$2"
  local support_dir="$3"
  local manifest_dir="$support_dir/NativeMessagingHosts"

  if [[ -d "/Applications/$app_name" || -d "$HOME/Applications/$app_name" || -d "$support_dir" ]]; then
    mkdir -p "$manifest_dir"
    printf '%s\n' "$MANIFEST" > "$manifest_dir/com.fenbi.study.lite.json"
    echo "已注册 ${label}：${manifest_dir}/com.fenbi.study.lite.json"
    REGISTERED=$((REGISTERED + 1))
  fi
}

register_host "Google Chrome" "Google Chrome.app" "$HOME/Library/Application Support/Google/Chrome"
register_host "Google Chrome Canary" "Google Chrome Canary.app" "$HOME/Library/Application Support/Google/Chrome Canary"
register_host "Chromium" "Chromium.app" "$HOME/Library/Application Support/Chromium"
register_host "Microsoft Edge" "Microsoft Edge.app" "$HOME/Library/Application Support/Microsoft Edge"
register_host "Brave" "Brave Browser.app" "$HOME/Library/Application Support/BraveSoftware/Brave-Browser"

if [[ "$REGISTERED" -eq 0 ]]; then
  echo "未检测到已安装的 Chrome / Edge / Chromium / Brave。请安装浏览器后重新运行本脚本。" >&2
fi

echo
echo "Ready."
echo "1. 在 Chrome 打开 chrome://extensions/（Edge 打开 edge://extensions/）"
echo "2. 开启“开发人员模式”，加载已解压的扩展程序，选择：${ROOT}/extension"
echo "   如果扩展已经加载过，请点击扩展卡片上的“重新加载”。"
echo "3. 移动本文件夹后需要重新运行 Setup-macos.command。"
if [[ -t 0 ]]; then
  read -n 1 -s -r -p "按任意键关闭…"
  echo
fi
