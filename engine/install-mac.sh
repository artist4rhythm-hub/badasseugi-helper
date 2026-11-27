#!/bin/bash
# 받아쓰기 도우미 엔진 — 맥 설치·업데이트 (애플 실리콘 / 인텔 공용)
# 사용법: 터미널에 붙여 넣기  curl -fsSL <사이트>/engine/install-mac.sh | bash
set -e
SITE="${BD_SITE:-https://artist4rhythm-hub.github.io/badasseugi-helper}"
HOME_DIR="$HOME/.badasseugi"
BIN="$HOME_DIR/bin"
NODE_VER="v22.12.0"
mkdir -p "$BIN" "$HOME_DIR/models" "$HOME/Downloads/받아쓰기도우미"
ARCH="$(uname -m)"
if [ "$ARCH" = "arm64" ]; then NARCH="arm64"; DARCH="aarch64"; FARCH="arm64"; else NARCH="x64"; DARCH="x86_64"; FARCH="amd64"; fi
say() { printf "\n\033[1m▶ %s\033[0m\n" "$1"; }
get() { curl -fL --retry 3 --progress-bar -o "$2" "$1"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

say "1/6 Node 런타임 ($ARCH)"
if [ ! -x "$HOME_DIR/node/bin/node" ] || [ "$("$HOME_DIR/node/bin/node" -v)" != "$NODE_VER" ]; then
  get "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-darwin-$NARCH.tar.gz" "$TMP/node.tgz"
  rm -rf "$HOME_DIR/node"; mkdir -p "$HOME_DIR/node"; tar -xzf "$TMP/node.tgz" -C "$HOME_DIR/node" --strip-components 1
else echo "이미 최신"; fi

say "2/6 yt-dlp (유튜브 받기)"
get "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos" "$BIN/yt-dlp_macos"; chmod +x "$BIN/yt-dlp_macos"

say "3/6 Deno (유튜브 보안 확인 처리)"
get "https://github.com/denoland/deno/releases/latest/download/deno-$DARCH-apple-darwin.zip" "$TMP/deno.zip"
unzip -oq "$TMP/deno.zip" -d "$BIN"; chmod +x "$BIN/deno"

say "4/6 ffmpeg (음원 변환)"
if [ ! -x "$BIN/ffmpeg" ] || [ ! -x "$BIN/ffprobe" ]; then
  get "https://ffmpeg.martin-riedl.de/redirect/latest/macos/$FARCH/release/ffmpeg.zip" "$TMP/ffmpeg.zip"
  get "https://ffmpeg.martin-riedl.de/redirect/latest/macos/$FARCH/release/ffprobe.zip" "$TMP/ffprobe.zip"
  unzip -oq "$TMP/ffmpeg.zip" -d "$BIN"; unzip -oq "$TMP/ffprobe.zip" -d "$BIN"; chmod +x "$BIN/ffmpeg" "$BIN/ffprobe"
else echo "이미 설치됨"; fi
xattr -dr com.apple.quarantine "$BIN" 2>/dev/null || true

say "5/6 엔진 본체"
get "$SITE/engine/engine.js" "$HOME_DIR/engine.js"
get "$SITE/engine/site.json" "$HOME_DIR/site.json"

# 내 컴퓨터 변환(whisper.cpp): Homebrew가 있으면 자동 설치, 없으면 건너뜀 (Groq 무료로 대신 사용)
if command -v brew >/dev/null 2>&1; then
  if ! command -v whisper-cli >/dev/null 2>&1; then say "추가: 내 컴퓨터 변환 도구 (whisper.cpp)"; brew install whisper-cpp || echo "whisper.cpp 설치 실패 — Groq로 사용하세요"; fi
else
  echo "(Homebrew가 없어 '내 컴퓨터 변환'은 건너뜁니다. Groq 무료 변환을 쓰시면 됩니다.)"
fi

say "6/6 자동 실행 등록 (컴퓨터 켤 때마다 엔진 켜짐)"
PL="$HOME/Library/LaunchAgents/com.badasseugi.engine.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PL" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.badasseugi.engine</string>
<key>ProgramArguments</key><array><string>$HOME_DIR/node/bin/node</string><string>$HOME_DIR/engine.js</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>$BIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>$HOME_DIR/engine.out.log</string><key>StandardErrorPath</key><string>$HOME_DIR/engine.out.log</string>
</dict></plist>
PLIST
launchctl unload "$PL" 2>/dev/null || true
launchctl load -w "$PL"
sleep 2
if curl -fs http://127.0.0.1:41730/status >/dev/null; then
  printf "\n\033[1;32m✓ 완료! 엔진이 켜졌습니다.\033[0m 브라우저의 받아쓰기 도우미 화면으로 돌아가세요.\n받은 파일은 다운로드 > 받아쓰기도우미 폴더에 저장됩니다.\n"
else
  printf "\n⚠ 설치는 끝났지만 엔진이 아직 응답하지 않아요. 10초 뒤 화면을 새로고침해 보세요.\n기록: %s\n" "$HOME_DIR/engine.out.log"
fi
