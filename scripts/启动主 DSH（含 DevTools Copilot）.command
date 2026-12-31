#!/bin/bash
set -eu
# Leave the default HOME, DSH_HOME and Electron userData unchanged.
app="/Applications/DeepSeek Harness.app"
profile="$HOME/Library/Application Support/@deepseek-ai/dsh-desktop"
lock=$(readlink "$profile/SingletonLock" 2>/dev/null || true)
pid=${lock##*-}
if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
  echo "主 DSH 正在运行。请先保存工作，在主 DSH 按 ⌘Q 完全退出，再双击本文件。"
  exit 1
fi
echo "主 DSH 将在本次运行期间启用本机调试，其他本机进程可能访问整个窗口。退出 DSH 即关闭。"
/usr/bin/open -n -a "$app" --env "DSH_WEB_DEVTOOL_PROFILE=$profile" --args --remote-debugging-address=127.0.0.1 --remote-debugging-port=0
