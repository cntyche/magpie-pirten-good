#!/bin/sh
set -eu

here=$(CDPATH='' cd -P "$(dirname "$0")" && pwd)
name=pirten-no-images.middleware.mjs
if [ ! -f "$here/$name" ]; then
  echo '请先完整解压 ZIP，再运行 sh install.sh。' >&2
  exit 1
fi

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
config=$(printf '%s\n' "$info" | sed -n 's/^files: //p')
case "$config" in
  /*) ;;
  *) echo '无法获取 Magpie 数据目录，请检查 magpie data。' >&2; exit 1 ;;
esac
dir=$config/local-plugins
mkdir -p "$dir"
if [ "$here" != "$dir" ]; then
  cp "$here/$name" "$dir/$name"
fi
"$bin" plugin add "$dir/$name"
echo '安装完成。请确认上方显示 onRequest 和 onProvider。'
