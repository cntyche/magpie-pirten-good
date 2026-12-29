#!/bin/sh
set -eu

here=$(CDPATH='' cd -P "$(dirname "$0")" && pwd)
files='package.json pirten-good.middleware.mjs pirten-good.hooks.mjs turns.mjs settings/index.html settings/settings.css settings/settings.js'
for file in $files; do
  if [ ! -f "$here/$file" ]; then
    echo '请先完整解压 ZIP，再运行 sh install.sh。' >&2
    exit 1
  fi
done

bin=${MAGPIE_BIN:-$(command -v magpie || :)}
if [ -z "$bin" ]; then
  for candidate in "$HOME/.local/bin/magpie" /Applications/magpie.app/Contents/MacOS/magpie "$HOME/Applications/magpie.app/Contents/MacOS/magpie"; do
    if [ -x "$candidate" ]; then
      bin=$candidate
      break
    fi
  done
fi
if [ -z "$bin" ]; then
  echo '找不到 Magpie。请先安装，或用 MAGPIE_BIN 指定可执行文件的完整路径。' >&2
  exit 1
fi

info=$("$bin" data)
config=$(printf '%s\n' "$info" | tr -d '\r' | sed -n 's/^files: //p')
if command -v cygpath >/dev/null 2>&1; then
  config=$(cygpath -u "$config")
fi
case "$config" in
  /*) ;;
  *) echo '无法获取 Magpie 数据目录，请检查 magpie data。' >&2; exit 1 ;;
esac
dir=$config/local-plugins/pirten-good
mkdir -p "$dir/settings"
if [ "$here" != "$dir" ]; then
  for file in $files; do
    cp "$here/$file" "$dir/$file"
  done
fi
"$bin" plugin add "$dir"
legacy=$config/local-plugins/pirten-no-images.middleware.mjs
if [ -f "$legacy" ]; then
  # Native Magpie on Windows matches the registered path including backslashes.
  if command -v cygpath >/dev/null 2>&1; then
    legacy=$(cygpath -w "$legacy")
  fi
  if "$bin" plugin list | grep -Fq "$legacy"; then
    "$bin" plugin off "$legacy"
  fi
fi
echo 'pirten good 安装完成。请确认请求钩子和中间件 onRequest、onProvider 均已加载。'
