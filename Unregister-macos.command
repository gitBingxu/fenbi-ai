#!/bin/bash
set -u
cd "$(dirname "$0")"

REMOVED=0
for support_dir in \
  "$HOME/Library/Application Support/Google/Chrome" \
  "$HOME/Library/Application Support/Google/Chrome Canary" \
  "$HOME/Library/Application Support/Chromium" \
  "$HOME/Library/Application Support/Microsoft Edge" \
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser"
do
  manifest="$support_dir/NativeMessagingHosts/com.fenbi.study.lite.json"
  if [[ -f "$manifest" ]]; then
    rm -f "$manifest"
    echo "已移除注册：$manifest"
    REMOVED=$((REMOVED + 1))
  fi
done

rm -f "$PWD/host.json"

echo "已移除本机助手注册文件（共 $REMOVED 个）。"
echo "扩展、notes/、cache/ 以及模型接口配置不会自动删除："
echo "  - 扩展请在浏览器扩展页手动移除"
echo "  - 模型设置保存于 ~/.local/share/FenbiStudyLite"
if [[ -t 0 ]]; then
  read -n 1 -s -r -p "按任意键关闭…"
  echo
fi
