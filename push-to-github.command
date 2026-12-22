#!/bin/zsh
# Double-click to send the latest code to github.com/gsmart2k/kajora-pools.
cd "${0:A:h}" || exit 1
REPO=https://github.com/gsmart2k/kajora-pools.git

{
  [ -d .git ] || git init -b main
  git remote get-url origin >/dev/null 2>&1 || git remote add origin "$REPO"
  git add -A
  # Stop if a secret file is ever about to be uploaded, or a Stellar secret key is in the code.
  if git diff --cached --name-only | grep -qE 'testnet-keys|(^|/)\.env' ||
     git grep --cached -qE '\bS[A-Z2-7]{55}\b'; then
    echo "STOPPED: a secret key was about to be uploaded. Nothing was sent."
    git reset -q
  else
    git diff --cached --quiet || git commit -m "${1:-Update Kajora Pools}"
    if git push -u origin main; then
      echo "DONE: https://github.com/gsmart2k/kajora-pools"
    else
      echo "NOT SENT: see the message above."
    fi
  fi
} 2>&1 | tee push-log.txt
echo
echo "You can close this window."
