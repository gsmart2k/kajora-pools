#!/bin/zsh
# Double-click to run the Kajora Pools app and open it in your browser.
cd "${0:A:h}" || exit 1
[ -f ~/.zprofile ] && source ~/.zprofile >/dev/null 2>&1
[ -f ~/.zshrc ] && source ~/.zshrc >/dev/null 2>&1
cd "${0:A:h}" || exit 1

{
  if ! command -v npm >/dev/null; then
    echo "Node is not installed. Get it from https://nodejs.org, then run this again."
  else
    npm install --no-fund --no-audit
    (for i in {1..180}; do curl -s -o /dev/null http://localhost:4173 && open http://localhost:4173 && break; sleep 1; done) &
    npm start
  fi
} 2>&1 | tee app-log.txt
echo
echo "You can close this window."
