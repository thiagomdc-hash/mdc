#!/bin/sh
# Todos os testes: Python e telas, ao mesmo tempo.
cd "$(dirname "$0")/../.." || exit 1
log=$(mktemp)
python3 -m pytest -q tests >"$log" 2>&1 & py=$!
node --test --test-reporter=dot tests/planner/*.test.mjs; js=$?
wait $py; code=$?
tail -1 "$log"; [ $code -ne 0 ] && cat "$log"; rm -f "$log"
echo "python: $code, telas: $js"
[ $code -eq 0 ] && [ $js -eq 0 ]
