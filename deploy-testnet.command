#!/bin/zsh
# Double-click to deploy Kajora Pools to Stellar testnet and run the demo.
cd "${0:A:h}" || exit 1
[ -f ~/.zprofile ] && source ~/.zprofile >/dev/null 2>&1
[ -f ~/.zshrc ] && source ~/.zshrc >/dev/null 2>&1
cd "${0:A:h}" || exit 1

{
  echo "Kajora Pools: testnet deployment, $(date)"
  if ! command -v npm >/dev/null; then
    echo "Node is not installed. Get it from https://nodejs.org, then run this again."
  else
    echo "Node $(node -v)"
    npm install --no-fund --no-audit
    if node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)'; then
      node scripts/testnet.mjs "$@"
    else
      echo "This Node is too old, so a newer one is being fetched for this run only."
      npx -y node@22 scripts/testnet.mjs "$@"
    fi
  fi
  echo "Finished $(date)"
} 2>&1 | tee deploy-log.txt
echo
echo "You can close this window."
