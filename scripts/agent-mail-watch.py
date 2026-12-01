#!/usr/bin/env python3
"""Watch the SilverKite inbox until a message ID needs triage."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
import time


PROJECT = Path(__file__).resolve().parents[1]
AGENT = "SilverKite"
STARTUP = Path("/Users/d/infra/agent-mail/scripts/start-pilot-session.py")
POLL_SECONDS = 75
POLL_TIMEOUT = 90
INBOX_LIMIT = 20


def message_ids(values):
    if not isinstance(values, list) or any(type(value) is not int or value < 1 for value in values):
        raise ValueError("Expected a list of positive message IDs")
    return set(values)


def poll():
    result = subprocess.run(
        [sys.executable, "-B", STARTUP, "--limit", str(INBOX_LIMIT)],
        cwd=PROJECT, capture_output=True, text=True, check=True, timeout=POLL_TIMEOUT,
    )
    report = json.loads(result.stdout)
    if report["project_key"] != str(PROJECT) or report["agent_name"] != AGENT:
        raise ValueError("Unexpected Agent Mail identity")
    inbox = report["inbox"]
    if not isinstance(inbox, list) or len(inbox) > INBOX_LIMIT:
        raise ValueError("Expected a bounded inbox list")
    return message_ids([message["id"] for message in inbox])


def watch(seen):
    poll_failed = False
    while True:
        time.sleep(POLL_SECONDS)
        try:
            new_ids = poll() - seen
        except (OSError, subprocess.SubprocessError, KeyError, TypeError, ValueError):
            if not poll_failed:
                print("MAIL poll failed. Retrying", flush=True)
            poll_failed = True
            continue
        if poll_failed:
            print("MAIL polling resumed", flush=True)
            poll_failed = False
        if new_ids:
            print("MAIL new IDs:", *sorted(new_ids), flush=True)
            return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path, help="JSON list of IDs already triaged")
    args = parser.parse_args()
    try:
        seen = message_ids(json.loads(args.baseline.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        sys.exit("Cannot read the Agent Mail baseline")
    watch(seen)


if __name__ == "__main__":
    main()
