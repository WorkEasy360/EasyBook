#!/usr/bin/env bash
# Wait for one SSM Run Command invocation to finish and print its output.
# Usage: ssm-wait.sh <command-id> <instance-id> <timeout-seconds>
# Exits 0 only when the invocation's status is Success.
set -euo pipefail

COMMAND_ID="$1"
INSTANCE="$2"
TIMEOUT="$3"
deadline=$(( $(date +%s) + TIMEOUT ))

while :; do
  # The invocation is not visible for a moment after send-command.
  status="$(aws ssm get-command-invocation --command-id "$COMMAND_ID" --instance-id "$INSTANCE" \
    --query Status --output text 2>/dev/null || echo Pending)"
  case "$status" in
    Pending|InProgress|Delayed) ;;
    *) break ;;
  esac
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "::error::SSM command $COMMAND_ID still $status after ${TIMEOUT}s"
    exit 1
  fi
  sleep 10
done

echo "SSM command $COMMAND_ID: $status"
aws ssm get-command-invocation --command-id "$COMMAND_ID" --instance-id "$INSTANCE" \
  --query '[StandardOutputContent, StandardErrorContent]' --output text | tail -n 80

[ "$status" = "Success" ]
