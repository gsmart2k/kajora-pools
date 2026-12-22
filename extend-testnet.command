#!/bin/zsh
# Double-click to keep the contract awake on testnet for 21 more days.
cd "${0:A:h}" || exit 1
[ -f ~/.zprofile ] && source ~/.zprofile >/dev/null 2>&1
[ -f ~/.zshrc ] && source ~/.zshrc >/dev/null 2>&1
cd "${0:A:h}" || exit 1

{
  if ! command -v npm >/dev/null; then
    echo "Node is not installed. Get it from https://nodejs.org, then run this again."
  else
    npm install --no-fund --no-audit
    npm run extend
  fi
} 2>&1 | tee extend-log.txt
echo
echo "You can close this window."
